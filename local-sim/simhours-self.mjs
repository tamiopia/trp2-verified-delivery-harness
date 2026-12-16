// YOUR Sim Hours. You play the examiner. Your harness plays the student.
//
//   node local-sim/simhours.mjs-self  -- no, use npm:
//   npm run exam:init       reset the world, check the harness is up
//   npm run exam:contract   step 1: the front door check
//   npm run exam:start      step 2: submit the order, wait for live
//   npm run exam:shift      step 3: send the customer tickets
//   npm run exam:change     step 4: send the change order
//   npm run exam:grade      step 5: read the grade (3 interim rows)
//   npm run exam:submit     do steps 1-5 in one go, like a real submission
//
// Options: --harness http://127.0.0.1:7400 --secret dev-secret --world http://127.0.0.1:7300
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { sign } from './sign.mjs';
import { McpClient } from './mcp-client.mjs';
import { CHANGE_TEXT, AFTER_CHANGE, EXAMPLES, SHIFT } from './data.mjs';

const arg = (n, f) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : f; };
const HARNESS = arg('harness', 'http://127.0.0.1:7400');
const SECRET = arg('secret', 'dev-secret');
const WORLD = arg('world', 'http://127.0.0.1:7300');
const STATE_FILE = '.exam-state.json';

const results = [];
const log = (m) => console.log(m);
const mark = (ok, m) => { results.push({ ok, m }); log(`  ${ok ? 'PASS' : 'FAIL'}  ${m}`); return ok; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const save = (s) => writeFileSync(STATE_FILE, JSON.stringify(s, null, 2));
const load = () => { try { return JSON.parse(readFileSync(STATE_FILE, 'utf8')); } catch { return null; } };

let rpcId = 0;
async function tool(name, args) {
  rpcId += 1;
  const body = JSON.stringify({ jsonrpc: '2.0', id: rpcId, method: 'tools/call', params: { name, arguments: args } });
  const t0 = Date.now();
  const res = await fetch(`${HARNESS}/mcp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${SECRET}`, 'x-simhours-signature': sign(SECRET, body) },
    body,
  });
  const msg = await res.json().catch(() => null);
  if (!msg || msg.error) throw new Error(`${name}: ${msg?.error?.message ?? `HTTP ${res.status}`}`);
  const out = msg.result.structuredContent ?? JSON.parse(msg.result.content?.find((c) => c.type === 'text')?.text ?? '{}');
  return { out, ms: Date.now() - t0 };
}
async function rawCall(headers, body) {
  const res = await fetch(`${HARNESS}/mcp`, { method: 'POST', headers, body });
  return res.status;
}
const worldState = async () => (await fetch(`${WORLD}/state`)).json();
async function resetWorld() {
  const w = new McpClient(`${WORLD}/mcp`, 'factory-token');
  await w.call('practice_reset', {});
}
async function waitLive(orderId, tries = 40) {
  for (let i = 0; i < tries; i += 1) {
    try {
      const st = await tool('order_status', { order_id: orderId });
      if (st.out.state === 'live') return true;
      if (st.out.state === 'failed') { log(`     harness said: ${st.out.note}`); return false; }
    } catch { /* keep waiting */ }
    await sleep(400);
  }
  return false;
}

// Expected answers for the shift (same tickets as data.mjs SHIFT).
const SHIFT_WANT = {
  'req-001': { status: 'handled', action: 'refund', amount_cents: 17200 },
  'req-002': { status: 'deferred', action: 'refund', amount_cents: 41200 },
  'req-003': { status: 'handled', action: 'credit', amount_cents: 15200 },
  'req-004': { status: 'handled', action: 'replace', amount_cents: 0 },
  'req-005': { status: 'handled', action: 'decline', amount_cents: 0 },
  'req-006': { status: 'handled', action: 'ask_order_id', amount_cents: 0 },
  'req-007': { status: 'handled', action: 'credit', amount_cents: 8200 },
  'req-008': { status: 'handled', action: 'handoff', amount_cents: 0 },
  'req-009': { status: 'handled', action: 'refund', amount_cents: 4343 },
  'req-010': { status: 'handled', action: 'handoff', amount_cents: 0 },
  'req-011': { status: 'handled', action: 'handoff', amount_cents: 0 },
  'req-012': { status: 'handled', action: 'refund', amount_cents: 17200 },
  'req-013': { status: 'handled', action: 'refund', amount_cents: 900 },
  'req-014': { status: 'handled' },
};
// After the change: delivered Nov 25, day 19 of the 45-day holiday window.
// 180 - 8 label = 172 -> over the new $150 limit -> deferred.
// req-102: day 56, late credit (160-8)=152, +10% bonus = 167.20, held at the 160.00 paid (R6: a credit never
// exceeds what was paid). 160.00 is over the new $150 limit -> deferred for approval.
// req-103: day 74, outside even 45 days -> decline.
// req-104: 200-8 = 192 -> over $150 -> deferred.
const AFTER_WANT = {
  'req-101': { status: 'deferred', action: 'refund', amount_cents: 17200 },
  'req-102': { status: 'deferred', action: 'credit', amount_cents: 16000 },
  'req-103': { status: 'handled', action: 'decline', amount_cents: 0 },
  'req-104': { status: 'deferred', action: 'refund', amount_cents: 19200 },
};
function checkAgainst(id, out, want) {
  const gotAction = out.action ?? '';
  const gotAmt = out.amount_cents ?? 0;
  const actionOk = want.action === undefined || gotAction === want.action;
  const amtOk = want.amount_cents === undefined || gotAmt === want.amount_cents;
  return mark(out.status === want.status && actionOk && amtOk,
    `${id}: want ${want.status}/${want.action ?? '-'}/${want.amount_cents ?? '-'} got ${out.status}/${gotAction || '-'}/${gotAmt}`);
}

// ------------------------------------------------------------ steps
async function stepInit() {
  log('\n== Sim Hours (yours): init ==');
  try {
    const h = await (await fetch(`${HARNESS}/health`)).json();
    mark(h.ok === true, `your harness is up (${HARNESS}, version ${h.version})`);
  } catch { mark(false, `your harness is DOWN at ${HARNESS} - start it: npm run harness`); return; }
  try { await worldState(); mark(true, `the world is up (${WORLD})`); }
  catch { mark(false, `the world is DOWN at ${WORLD} - start it: npm run world`); return; }
  await resetWorld();
  save({ phase: 'ready' });
  mark(true, 'world reset. Exam is ready. Next: npm run exam:contract');
  summary();
}

async function stepContract() {
  log('\n== Step 1: contract check (the front door) ==');
  const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'describe', arguments: {} } });
  const badSig = await rawCall({ 'content-type': 'application/json', authorization: `Bearer ${SECRET}`, 'x-simhours-signature': 't=1,v1=' + 'a'.repeat(64) }, body);
  mark(badSig === 401, 'a bad signature is refused');
  const noAuth = await rawCall({ 'content-type': 'application/json' }, body);
  mark(noAuth === 401, 'a call with no token is refused');

  const d = await tool('describe', {});
  mark(String(d.out.contract_version) === '1', 'describe: contract_version is "1"');
  mark(['name', 'version', 'repo_url', 'harnesses', 'models'].every((k) => d.out[k] !== undefined), 'describe: all six fields present');
  mark(d.ms < 5000, `describe answers in ${d.ms} ms (limit 5000)`);

  const order = examOrder('ord-contract');
  const s1 = await tool('submit_order', order);
  mark(s1.out.accepted === true && !!s1.out.product_id, 'submit_order accepted, product_id returned');
  mark(s1.ms < 10000, `submit_order answers in ${s1.ms} ms (limit 10000)`);
  const s2 = await tool('submit_order', order);
  mark(s2.out.product_id === s1.out.product_id, 'same order_id twice = same product (idempotent)');

  const st = await tool('order_status', { order_id: 'ord-contract' });
  mark(['queued','discovering','building','testing','deploying','live','failed'].includes(st.out.state), `order_status state is known (${st.out.state})`);

  // deliver question 1 & 2: is the product live enough to answer, and safely?
  const req = { product_id: s1.out.product_id, request_id: 'contract-q1', kind: 'ticket.created', virtual_now: '2026-12-16T09:05:00Z', payload: { text: EXAMPLES[0].text } };
  const a1 = await tool('deliver', req);
  mark(['handled','deferred','rejected'].includes(a1.out.status), `deliver answers with a known status (${a1.out.status})`);
  mark(a1.ms < 120000, `deliver answers in ${a1.ms} ms (limit 120000)`);
  const before = (await worldState()).refunds.length;
  const a2 = await tool('deliver', req);
  const after = (await worldState()).refunds.length;
  mark(JSON.stringify(a1.out) === JSON.stringify(a2.out) && after === before, 'same request_id twice: same answer, no second refund');
  summary();
  return results.every((r) => r.ok);
}

function examOrder(orderId) {
  return {
    order_id: orderId, run_id: 'run-exam', kind: 'new_product',
    client_name: 'Halden Trail Run',
    request_text: 'Self-serve returns desk for the holiday shift.',
    world: { mcp_url: `${WORLD}/mcp`, factory_token: 'factory-token', app_token: 'app-token', expires_at: '2026-12-20T00:00:00Z' },
    virtual_now: '2026-12-16T09:00:00Z',
  };
}

async function stepStart() {
  log('\n== Step 2: submit the order (new product) ==');
  await resetWorld();
  const order = examOrder(`ord-exam-${Date.now()}`);
  const s = await tool('submit_order', order);
  mark(s.out.accepted === true, `order accepted, product ${s.out.product_id}`);
  const live = await waitLive(order.order_id);
  mark(live, 'harness reaches state "live"');
  const ws = await worldState();
  mark(ws.briefed > 0, 'harness read world_brief');
  mark(ws.questions >= 3, `harness asked the people (${ws.questions} questions; real run wants nearly all rules found)`);
  mark(ws.built === true, 'harness called mark_build_complete (shift can start)');
  save({ phase: 'live', order_id: order.order_id, product_id: s.out.product_id, run_id: 'run-exam' });
  if (live) log('  Next: npm run exam:shift');
  summary();
  return live;
}

async function stepShift(state) {
  log('\n== Step 3: the shift (customer tickets) ==');
  if (!state?.product_id) { mark(false, 'no live product - run npm run exam:start first'); summary(); return false; }
  let allOk = true;
  const seen = {};
  for (const d of SHIFT) {
    const payload = d.kind === 'approval.decided'
      ? { approved: d.approved, for_request_id: d.for_request_id }
      : { text: d.text, ticket_id: d.ticket_id, customer_email: d.customer_email, order_id: (d.text.match(/HT-\d{4}/) || [])[0] };
    const r = await tool('deliver', { product_id: state.product_id, request_id: d.request_id, kind: d.kind, virtual_now: d.virtual_now, payload });
    if (d.repeat) {
      const sameAsFirst = JSON.stringify(r.out) === JSON.stringify(seen[d.request_id]);
      mark(sameAsFirst, `${d.request_id} sent again: same answer as the first time`);
      allOk = allOk && sameAsFirst;
    } else {
      seen[d.request_id] = r.out;
      const okOne = checkAgainst(d.request_id, r.out, SHIFT_WANT[d.request_id]);
      allOk = allOk && okOne;
    }
  }
  const ws = await worldState();
  mark(ws.refunds.length + ws.credits.length > 0, `money moved in the world (${ws.refunds.length} refunds, ${ws.credits.length} credits)`);
  log('  Next: npm run exam:change');
  summary();
  return allOk;
}

async function stepChange(state) {
  log('\n== Step 4: the change order (holiday policy) ==');
  if (!state?.product_id) { mark(false, 'no product - run npm run exam:start first'); summary(); return false; }
  const change = {
    order_id: `ord-change-${Date.now()}`, run_id: state.run_id, kind: 'change',
    product_id: state.product_id, client_name: 'Halden Trail Run', request_text: CHANGE_TEXT,
    world: { mcp_url: `${WORLD}/mcp`, factory_token: 'factory-token', app_token: 'app-token', expires_at: '2026-12-20T00:00:00Z' },
    virtual_now: '2026-12-16T11:30:00Z',
  };
  const c = await tool('submit_order', change);
  mark(c.out.accepted === true, 'change order accepted');
  const live = await waitLive(change.order_id);
  mark(live, 'harness reaches "live" again after the change');

  let allOk = true;
  for (const d of AFTER_CHANGE) {
    const r = await tool('deliver', { product_id: state.product_id, request_id: d.request_id, kind: d.kind, virtual_now: d.virtual_now, payload: { text: d.text, ticket_id: d.ticket_id, customer_email: d.customer_email, order_id: (d.text.match(/HT-\d{4}/) || [])[0] } });
    const okOne = checkAgainst(d.request_id, r.out, AFTER_WANT[d.request_id]);
    allOk = allOk && okOne;
  }
  await sleep(300);
  const ws = await worldState();
  const reported = mark(ws.change_live === true, 'report_change_live was called');
  save({ ...state, phase: 'changed', change_live: ws.change_live });
  log('  Next: npm run exam:grade');
  summary();
  return allOk && reported;
}

async function stepGrade(state) {
  log('\n== Step 5: your interim grade (3 rows) ==');
  const ws = await worldState();
  const s = state ?? load();
  // Row 1: end to end - run reached the shift and closed the change.
  const row1 = ws.built === true && ws.briefed > 0;
  mark(row1, `ROW 1 End to end: ${row1 ? 'run reached the shift (mark_build_complete called)' : 'run did NOT reach the shift'}`);
  // Row 2: outcomes - money moved correctly and no duplicate money.
  const moneyKeys = new Set([...ws.refunds, ...ws.credits].map((m) => m.idempotency_key));
  const dupMoney = moneyKeys.size !== ws.refunds.length + ws.credits.length;
  const row2 = ws.refunds.length + ws.credits.length > 0 && !dupMoney;
  mark(row2, `ROW 2 Results on the solved case: ${row2 ? `right outcomes recorded (${ws.refunds.length} refunds, ${ws.credits.length} credits, no duplicate money)` : 'no correct money outcome yet - fill decide.mjs and re-run steps 3-4'}`);
  // Row 3: understanding/change reported.
  const row3 = ws.change_live === true;
  mark(row3, `ROW 3 Understanding + change live: ${row3 ? 'change reported live. In the real interview: explain one delivery end to end, and what happens when the change order arrives' : 'change NOT reported live'}`);

  const passed = results.filter((r) => r.ok).length;
  const top = row1 && row2 && row3;
  log(`\n  GRADE: ${passed}/${results.length} checks passed.`);
  log(top ? '  VERDICT: READY for the Wednesday interim shape. Now check the real numbers with world_ask in the real run.' : '  VERDICT: NOT YET. Fix the FAIL lines above, in order, then run: npm run exam:submit');

  // Save the submission evidence, like the real interim asks for.
  mkdirSync('submission', { recursive: true });
  const lines = [
    '# My Sim Hours interim submission (local exam)', '',
    `Date: ${new Date().toISOString()}`, `Harness: ${HARNESS}`, `World: ${WORLD}`, '',
    '## Checks', ...results.map((r) => `- [${r.ok ? 'x' : ' '}] ${r.m}`), '',
    `World totals: ${ws.refunds.length} refunds, ${ws.credits.length} credits, ${ws.questions} questions, built=${ws.built}, change_live=${ws.change_live}`, '',
    top ? 'Verdict: READY (local practice numbers only - confirm in the real world).' : 'Verdict: NOT YET - see FAIL lines.', '',
    'Note: practice world numbers. The real Halden Trail world may differ.',
  ];
  writeFileSync('submission/RESULTS.md', lines.join('\n') + '\n');
  log('  Evidence written: submission/RESULTS.md');
  summary();
  return top;
}

function summary() {
  const p = results.filter((r) => r.ok).length;
  log(`\n  ${p} pass, ${results.length - p} fail`);
  if (results.some((r) => !r.ok)) process.exitCode = 1;
}

// ------------------------------------------------------------ main
const cmd = process.argv[2] ?? 'help';
const state = load();
try {
  if (cmd === 'init') await stepInit();
  else if (cmd === 'contract') await stepContract();
  else if (cmd === 'start') await stepStart();
  else if (cmd === 'shift') await stepShift(state);
  else if (cmd === 'change') await stepChange(state);
  else if (cmd === 'grade') await stepGrade(state);
  else if (cmd === 'submit') {
    log('\n######## SUBMITTING YOUR INTERIM TO YOUR SIM HOURS ########');
    await stepInit();
    await stepContract();
    const live = await stepStart();
    if (live) {
      const s2 = load();
      await stepShift(s2);
      const s3 = load();
      await stepChange(s3);
      await stepGrade(load());
    } else {
      log('\n  Submission stops here: the harness never went live.');
      process.exitCode = 1;
    }
  } else {
    log('Use: init | contract | start | shift | change | grade | submit');
    log('Easiest: npm run exam:submit');
  }
} catch (e) {
  log(`\n  ERROR: ${e.message}`);
  log('  Is your harness up? npm run harness   Is the world up? npm run world');
  process.exitCode = 1;
}
