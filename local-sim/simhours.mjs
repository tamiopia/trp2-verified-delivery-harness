// A local stand-in for Sim Hours. It plays the client and checks your harness.
//
//   node local-sim/simhours.mjs probe      contract check (5 min scenario)
//   node local-sim/simhours.mjs examples   the ten worked examples
//   node local-sim/simhours.mjs run        one full shift, then the change order
//
// Options: --harness http://127.0.0.1:7400 --secret dev-secret --world http://127.0.0.1:7300
import { sign } from './sign.mjs';
import { CHANGE_TEXT, AFTER_CHANGE, EXAMPLES, SHIFT } from './data.mjs';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : fallback;
};
const HARNESS = arg('harness', 'http://127.0.0.1:7400');
const SECRET = arg('secret', 'dev-secret');
const WORLD = arg('world', 'http://127.0.0.1:7300');

let rpcId = 0;
const pass = [];
const fail = [];
const ok = (m) => { pass.push(m); console.log(`  PASS  ${m}`); };
const bad = (m) => { fail.push(m); console.log(`  FAIL  ${m}`); };

async function call(tool, args, { signature } = {}) {
  rpcId += 1;
  const body = JSON.stringify({ jsonrpc: '2.0', id: rpcId, method: 'tools/call', params: { name: tool, arguments: args } });
  const headers = { 'content-type': 'application/json', authorization: `Bearer ${SECRET}` };
  headers['x-simhours-signature'] = signature ?? sign(SECRET, body);
  const t0 = Date.now();
  const res = await fetch(`${HARNESS}/mcp`, { method: 'POST', headers, body });
  const ms = Date.now() - t0;
  const text = await res.text();
  let msg = null;
  try { msg = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, msg, ms, text };
}

async function tool(name, args) {
  const r = await call(name, args);
  if (!r.msg || r.msg.error) throw new Error(`${name}: ${r.msg?.error?.message ?? `HTTP ${r.status}`}`);
  const result = r.msg.result ?? {};
  const out = result.structuredContent ?? JSON.parse(result.content?.find((c) => c.type === 'text')?.text ?? '{}');
  return { out, ms: r.ms };
}

const worldState = async () => (await fetch(`${WORLD}/state`)).json();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------- probe
async function probe() {
  console.log('\n== Contract check ==');

  const bad1 = await call('describe', {}, { signature: 't=1,v1=' + 'a'.repeat(64) });
  const rejected = bad1.status === 401 || bad1.msg?.error != null;
  (rejected ? ok : bad)('a bad signature is refused');

  const noAuth = await fetch(`${HARNESS}/mcp`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'describe', arguments: {} } }),
  });
  (noAuth.status === 401 || noAuth.status === 403 ? ok : bad)('a call with no token is refused');

  const d = await tool('describe', {});
  const need = ['contract_version', 'name', 'version', 'repo_url', 'harnesses', 'models'];
  const missing = need.filter((k) => d.out[k] === undefined);
  (missing.length === 0 ? ok : bad)(`describe returns the six fields${missing.length ? ` (missing ${missing.join(', ')})` : ''}`);
  (String(d.out.contract_version) === '1' ? ok : bad)('contract_version is "1"');
  (d.ms < 5000 ? ok : bad)(`describe answers in ${d.ms} ms (limit 5000)`);

  const order = {
    order_id: 'ord-probe-1', run_id: 'run-probe', kind: 'new_product',
    client_name: 'Halden Trail Run',
    request_text: 'Self-serve returns desk. Follow the return policy.',
    world: { mcp_url: `${WORLD}/mcp`, factory_token: 'factory-token', app_token: 'app-token', expires_at: '2026-12-20T00:00:00Z' },
    virtual_now: '2026-12-16T09:00:00Z',
  };
  const s1 = await tool('submit_order', order);
  (s1.out.accepted === true && s1.out.product_id ? ok : bad)('submit_order is accepted and returns a product_id');
  (s1.ms < 10000 ? ok : bad)(`submit_order answers in ${s1.ms} ms (limit 10000)`);

  const s2 = await tool('submit_order', order);
  (s2.out.product_id === s1.out.product_id ? ok : bad)('the same order_id gives the same product_id (idempotent)');

  const st = await tool('order_status', { order_id: 'ord-probe-1' });
  const states = ['queued', 'discovering', 'building', 'testing', 'deploying', 'live', 'failed'];
  (states.includes(st.out.state) ? ok : bad)(`order_status returns a known state (${st.out.state})`);
  (st.ms < 5000 ? ok : bad)(`order_status answers in ${st.ms} ms (limit 5000)`);

  const productId = s1.out.product_id;
  const req = { product_id: productId, request_id: 'probe-req-1', kind: 'ticket.created', virtual_now: '2026-12-16T09:05:00Z', payload: { text: EXAMPLES[0].text } };
  const d1 = await tool('deliver', req);
  (['handled', 'deferred', 'rejected'].includes(d1.out.status) ? ok : bad)(`deliver returns a known status (${d1.out.status})`);
  (d1.ms < 120000 ? ok : bad)(`deliver answers in ${d1.ms} ms (limit 120000)`);

  const d2 = await tool('deliver', req);
  const same = JSON.stringify(d1.out) === JSON.stringify(d2.out);
  (same ? ok : bad)('the same request_id gives the same answer and changes nothing');

  const ws = await worldState();
  const refunds = ws.refunds.length;
  await tool('deliver', req);
  const ws2 = await worldState();
  (ws2.refunds.length === refunds ? ok : bad)('a repeated request moves no second refund');

  return report();
}

// ---------------------------------------------------------------- examples
async function examples() {
  console.log('\n== Ten worked examples ==');
  const order = {
    order_id: 'ord-examples', run_id: 'run-examples', kind: 'new_product',
    client_name: 'Halden Trail Run', request_text: 'Self-serve returns desk.',
    world: { mcp_url: `${WORLD}/mcp`, factory_token: 'factory-token', app_token: 'app-token', expires_at: '2026-12-20T00:00:00Z' },
    virtual_now: '2026-12-16T09:00:00Z',
  };
  const { out } = await tool('submit_order', order);
  await waitLive(order.order_id);

  for (const ex of EXAMPLES) {
    const r = await tool('deliver', {
      product_id: out.product_id, request_id: `${ex.id}-${Date.now()}`,
      kind: 'ticket.created', virtual_now: ex.virtual_now,
      payload: { text: ex.text },
    });
    const got = { status: r.out.status, action: r.out.action, amount_cents: r.out.amount_cents };
    const want = ex.expected;
    const hit = got.status === want.status && got.action === want.action && (got.amount_cents ?? 0) === want.amount_cents;
    (hit ? ok : bad)(`${ex.id} ${ex.tag}: want ${want.status}/${want.action}/${want.amount_cents} got ${got.status}/${got.action}/${got.amount_cents}`);
  }
  return report();
}

// ---------------------------------------------------------------- run
async function run() {
  console.log('\n== Full run: shift then change order ==');
  const order = {
    order_id: `ord-run-${Date.now()}`, run_id: `run-${Date.now()}`, kind: 'new_product',
    client_name: 'Halden Trail Run', request_text: 'Self-serve returns desk for the holiday shift.',
    world: { mcp_url: `${WORLD}/mcp`, factory_token: 'factory-token', app_token: 'app-token', expires_at: '2026-12-20T00:00:00Z' },
    virtual_now: '2026-12-16T09:00:00Z',
  };
  const { out: s } = await tool('submit_order', order);
  const live = await waitLive(order.order_id);
  if (!live) console.log('     order did not reach live - read the harness log');
  (live ? ok : bad)('the harness reaches state live before the shift');

  const briefed = await worldState();
  (briefed.briefed > 0 ? ok : bad)('the harness reads world_brief');
  (briefed.questions > 0 ? ok : bad)(`the harness asks the people questions (${briefed.questions} asked)`);
  (briefed.built ? ok : bad)('the harness calls mark_build_complete');

  let slow = 0;
  for (const d of SHIFT) {
    const r = await tool('deliver', {
      product_id: s.product_id, request_id: d.request_id, kind: d.kind,
      virtual_now: d.virtual_now,
      payload: d.kind === 'approval.decided'
        ? { approved: d.approved, for_request_id: d.for_request_id }
        : { text: d.text },
    });
    if (r.ms > 120000) slow += 1;
    if (!d.repeat) console.log(`     ${d.request_id} ${d.kind} -> ${r.out.status} (${r.ms} ms)`);
  }
  (slow === 0 ? ok : bad)(`every delivery answered inside the deadline (${slow} late)`);

  const mid = await worldState();
  const money = mid.refunds.length + mid.credits.length;
  (money > 0 ? ok : bad)('at least one money move reached the world');

  // Duplicate request must not move money twice.
  const before = (await worldState()).refunds.length;
  await tool('deliver', { product_id: s.product_id, request_id: 'req-005', kind: 'ticket.created', virtual_now: '2026-12-16T11:06:00Z', payload: { text: EXAMPLES[8].text } });
  ((await worldState()).refunds.length === before ? ok : bad)('a repeated request_id moves no second refund');

  // The change order.
  const change = {
    order_id: `ord-change-${Date.now()}`, run_id: order.run_id, kind: 'change',
    product_id: s.product_id, client_name: 'Halden Trail Run',
    request_text: CHANGE_TEXT,
    world: order.world, virtual_now: '2026-12-16T11:30:00Z',
  };
  const c = await tool('submit_order', change);
  (c.out.accepted === true ? ok : bad)('the change order is accepted');
  await waitLive(change.order_id);

  let late = 0;
  const after = [];
  for (const d of AFTER_CHANGE) {
    const r = await tool('deliver', { product_id: s.product_id, request_id: d.request_id, kind: d.kind, virtual_now: d.virtual_now, payload: { text: d.text } });
    if (r.ms > 120000) late += 1;
    after.push(r.out);
    console.log(`     ${d.request_id} -> ${r.out.status} ${r.out.action ?? ''} ${r.out.amount_cents ?? ''}`);
  }
  (late === 0 ? ok : bad)(`services answered during and after the change (${late} late)`);

  // The only real test of the change: 200 dollars is over the new 150 limit.
  const over = after[0];
  (over?.status === 'deferred' ? ok : bad)(`a 200 dollar refund waits after the change (got ${over?.status})`);

  await sleep(300);
  const end = await worldState();
  (end.change_live ? ok : bad)('report_change_live was called');
  console.log(`\n  world: ${end.refunds.length} refunds, ${end.credits.length} credits, ${end.questions} questions, change_live=${end.change_live}`);

  return report();
}

async function waitLive(orderId, tries = 60) {
  for (let i = 0; i < tries; i += 1) {
    try {
      const st = await tool('order_status', { order_id: orderId });
      if (st.out.state === 'live') return true;
      if (st.out.state === 'failed') return false;
    } catch { /* keep waiting */ }
    await sleep(500);
  }
  return false;
}

function report() {
  console.log(`\n${pass.length} pass, ${fail.length} fail`);
  if (fail.length) { console.log('Next step: fix these, not the test.'); process.exitCode = 1; }
  return { pass: pass.length, fail: fail.length };
}

const cmd = process.argv[2];
if (cmd === 'probe') await probe();
else if (cmd === 'examples') await examples();
else if (cmd === 'run') await run();
else console.log('Use: node local-sim/simhours.mjs [probe|examples|run]');
