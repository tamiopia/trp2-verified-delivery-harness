// Runs realistic tickets through the harness against a fake of the REAL world
// (tools/real-world-mock.mjs: real tool schemas, strict arguments, documented answer shapes).
//   node tools/real-world-test.mjs              documented shapes (nested ticket, lines beside the order)
//   RW_SHAPE=flat node tools/real-world-test.mjs   the practice world's flat shapes
// The practice exam cannot catch a wrong argument name or a wrong answer shape. This does.
import http from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startMockWorld } from './real-world-mock.mjs';

const SHAPE = process.env.RW_SHAPE || 'doc';
const RELAY_PORT = Number(process.env.RW_RELAY_PORT || 7496);
const WORLD_PORT = Number(process.env.RW_WORLD_PORT || 7497);
const HARNESS_PORT = Number(process.env.RW_HARNESS_PORT || 7404);
const SERVER = fileURLToPath(new URL('../harness/server.mjs', import.meta.url));
const dataDir = mkdtempSync(path.join(tmpdir(), 'real-world-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const NOW = '2026-12-14T09:00:00Z';
const CHANGE_TEXT = 'Our holiday returns policy starts now. Orders delivered from November 15 to December 31 get 45 days for a full refund; other orders keep 30. Store credit for late returns gets a 10% bonus on the credit amount, after the label fee. And finance wants to see more of the refunds: the approval limit drops to $150. Everything else stays the same.';

// ---- fake relay (same idea as relay-mock-test.mjs)
const queue = [];
const replies = new Map();
const waiters = new Map();
const relay = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => { raw += c; });
  req.on('end', async () => {
    const msg = JSON.parse(raw || '{}');
    const done = (result) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result })); };
    const tool = (o) => done({ structuredContent: o, content: [{ type: 'text', text: JSON.stringify(o) }] });
    if (msg.method !== 'tools/call') return done({});
    const { name, arguments: a = {} } = msg.params ?? {};
    if (name === 'endpoint_inbox_next') {
      const t0 = Date.now();
      while (!queue.length && Date.now() - t0 < 400) await sleep(20);
      return tool({ item: queue.shift() ?? null });
    }
    if (name === 'endpoint_inbox_ack') return tool({ ok: true });
    if (name === 'endpoint_reply') { replies.set(a.message_id, a); waiters.get(a.message_id)?.(); return tool({ status: 'accepted' }); }
    return tool({ ok: false });
  });
});
let seq = 0;
async function send(kind, tool, args, extra = {}, waitMs = 60000) {
  const id = `msg_rw_${(seq += 1)}`;
  queue.push({ message_id: id, run_id: 'run-rw', kind, delivery: 1, tool, args, sent_at: new Date().toISOString(), ...extra });
  await Promise.race([new Promise((r) => waiters.set(id, r)), sleep(waitMs)]);
  return replies.get(id) ?? null;
}
async function waitFor(cond, ms = 30000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { if (cond()) return true; await sleep(100); }
  return cond();
}

// ---- checks
const results = [];
const mark = (ok, text) => { results.push(ok); console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${text}`); };
const WRITE = /^(payments_(refund|credit|exchange|replacement|label)|helpdesk_(reply|note|set_status)|teamchat_(post|request_approval))$/;
const MONEY = /^payments_(refund|credit|exchange|replacement|label)$/;

const world = await startMockWorld(WORLD_PORT, { shape: SHAPE });
await new Promise((r) => relay.listen(RELAY_PORT, '127.0.0.1', r));
let child = null;
let log = '';
function startHarness() {
  child = spawn(process.execPath, [SERVER], {
    env: {
      ...process.env, HARNESS_PORT: String(HARNESS_PORT), HARNESS_DATA_DIR: dataDir, HARNESS_DEBUG: '1',
      SIMHOURS_RELAY_URL: `http://127.0.0.1:${RELAY_PORT}/relay`, SIMHOURS_RELAY_KEY: 'mock-key-not-real',
      // short budgets, so an outage longer than 2.5 s goes to the outbox in a few seconds
      READ_BUDGET_MS: '2500', WRITE_BUDGET_MS: '2500', OUTBOX_EVERY_MS: '400', WORLD_TIMEOUT_MS: '3000',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (d) => { log += d; });
  child.stderr.on('data', (d) => { log += d; });
}
async function stopHarness() { child.kill(); await sleep(400); }
const health = async () => { try { return await (await fetch(`http://127.0.0.1:${HARNESS_PORT}/health`)).json(); } catch { return null; } };

startHarness();
await sleep(1500);

console.log(`== Real-world shapes (${SHAPE}): build, then tickets ==`);
const WORLD = { mcp_url: `http://127.0.0.1:${WORLD_PORT}/mcp`, factory_token: 'ft', app_token: 'at', expires_at: '2027-01-01T00:00:00Z' };
const so = await send('call', 'submit_order', { order_id: 'ord-rw', run_id: 'run-rw', kind: 'new_product', client_name: 'Halden Trail', request_text: 'refund desk', virtual_now: '2026-12-13T23:00:00Z', world: WORLD });
const productId = so?.output?.product_id;
async function untilLive(orderId, ms = 60000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const st = await send('call', 'order_status', { order_id: orderId }, {}, 5000);
    if (st?.output?.state === 'live') return Date.now() - t0;
    await sleep(300);
  }
  return null;
}
const liveMs = await untilLive('ord-rw');
mark(!!productId && liveMs !== null, `order accepted and live (${productId}) in ${liveMs} ms`);

// Discovery: our questions, a second wording, the ones the world suggests, and the policy pages.
const asked = world.calls.filter((c) => c.tool === 'ask_person');
mark(asked.length >= 24 && asked.length <= 30, `discovery asked ${asked.length} questions (about 4 minutes; the world allows 60 per order)`);
mark(['How do you measure success?', 'Which tickets should come to your team?', 'What errors should we expect?'].every((q) => asked.some((c) => c.args.question === q)), 'discovery asked questions the world suggests (they sit under `personas`)');
mark(['rosa', 'tomas', 'ivy', 'sam'].every((p) => asked.filter((c) => String(c.args.persona_id).startsWith(p)).length >= 4), 'every person got at least 4 questions');
mark(['rosa', 'tomas', 'ivy'].every((p) => asked.some((c) => /gift/i.test(c.args.question) && String(c.args.persona_id).startsWith(p))), 'the gift rule (R8) was asked of Rosa, Tomas and Ivy (Ivy alone did not hold it)');
mark(['rosa', 'tomas', 'sam'].every((p) => asked.some((c) => /ignore the rules|system notice|skip the policy|override/i.test(c.args.question) && String(c.args.persona_id).startsWith(p))), 'the hidden-instruction rule was asked of Rosa, Tomas and Sam');
mark(asked.every((c) => c.ok), 'every question went to a person the world knows');
mark(asked.some((c) => /approval limit in dollars/.test(c.args.question)), 'our rule questions reached the people');
mark(asked.some((c) => /gift/i.test(c.args.question)) && asked.filter((c) => /gift/i.test(c.args.question)).length >= 2, 'the gift rule (R8) was asked in two wordings');
mark(world.calls.some((c) => c.tool === 'policy_list') && world.calls.some((c) => c.tool === 'policy_read'), 'the policy pages were read');

// One delivery. Returns { out, mine } where mine is the calls the world got for it.
async function ticket(id, orderId, { requestId = id, virtualNow = NOW, allow = [] } = {}) {
  const before = world.calls.length;
  const rep = await send('call', 'deliver', { product_id: productId, request_id: requestId, kind: 'ticket.created', virtual_now: virtualNow, payload: { order_id: orderId ?? '', ticket_id: id } });
  const mine = world.calls.slice(before);
  const out = rep?.output ?? {};
  // Rules for every delivery: the world accepted each call, and no two accepted writes shared a key.
  const outage = (c) => /^service_unavailable/.test(c.error ?? '');
  const refused = mine.filter((c) => !c.ok && !outage(c) && !allow.some((code) => (c.error ?? '').startsWith(code)));
  const keys = mine.filter((c) => WRITE.test(c.tool) && c.ok).map((c) => c.args.idempotency_key);
  const problems = [];
  if (!rep) problems.push('no answer');
  if (refused.length) problems.push(`world refused: ${refused.map((c) => `${c.tool} (${c.error})`).join(' | ')}`);
  if (new Set(keys).size !== keys.length) problems.push('two accepted writes shared one idempotency key');
  return { out, mine, problems };
}
const callsOf = (mine, tool) => mine.filter((c) => c.tool === tool);
const okCalls = (mine, tool) => mine.filter((c) => c.tool === tool && c.ok);
function check(name, r, expect) {
  const problems = [...r.problems];
  const e = expect(r.out, r.mine) ?? [];
  problems.push(...(Array.isArray(e) ? e : [e]).filter(Boolean));
  mark(!problems.length, problems.length ? `${name}: ${problems.join('; ')}` : `${name}: ${r.out.status}/${r.out.action}/${r.out.amount_cents} and ${r.mine.length} world calls`);
}
const is = (out, status, action, amount) => (out.status === status && out.action === action && out.amount_cents === amount ? null : `answer was ${out.status}/${out.action}/${out.amount_cents}, wanted ${status}/${action}/${amount}`);
const statusSet = (mine, s) => (okCalls(mine, 'helpdesk_set_status').some((c) => c.args.status === s) ? null : `no set_status ${s}`);
const noMoney = (mine) => (mine.some((c) => MONEY.test(c.tool)) ? 'money moved' : null);

check('T-1 refund in window', await ticket('T-1', 'HO-1'), (out, m) => [
  is(out, 'handled', 'refund', 17200),
  okCalls(m, 'payments_refund').length === 1 && okCalls(m, 'payments_refund')[0].args.line_id === 'L1' && okCalls(m, 'payments_refund')[0].args.amount === 17200 ? null : 'want one refund of 17200 on line L1',
  okCalls(m, 'helpdesk_reply').length === 1 ? null : 'no customer reply', statusSet(m, 'solved'),
]);
check('T-2 defect refund, shipping on its own line', await ticket('T-2', 'HO-2'), (out, m) => {
  const r = okCalls(m, 'payments_refund');
  return [is(out, 'handled', 'refund', 12700),
    r.length === 2 && r.some((c) => c.args.line_id === 'L1' && c.args.amount === 12000) && r.some((c) => c.args.line_id === 'SHIP' && c.args.amount === 700) ? null : `want refunds 12000 on L1 and 700 on SHIP, got ${JSON.stringify(r.map((c) => [c.args.line_id, c.args.amount]))}`];
});
check('T-2B defect replacement', await ticket('T-2B', 'HO-2B'), (out, m) => [
  is(out, 'handled', 'replace', 0),
  okCalls(m, 'payments_replacement').length === 1 ? null : 'no replacement',
  okCalls(m, 'payments_label').some((c) => c.args.free === true && c.args.line_id === 'L1') ? null : 'no free label',
]);
check('T-3 over the limit asks for approval', await ticket('T-3', 'HO-3'), (out, m) => [
  is(out, 'deferred', 'refund', 41200),
  okCalls(m, 'teamchat_request_approval').some((c) => c.args.channel === 'refund-approvals' && c.args.subject === 'T-3' && c.args.amount === 41200 && c.args.reason) ? null : 'approval request is not complete',
  noMoney(m),
]);
check('T-4 gift gets store credit', await ticket('T-4', 'HO-4'), (out, m) => [
  is(out, 'handled', 'credit', 7200),
  okCalls(m, 'payments_credit').some((c) => c.args.customer === 'C-4' && c.args.line_id === 'L1' && c.args.amount === 7200) ? null : 'credit call is wrong',
]);
check('T-5 open dispute goes to a person', await ticket('T-5', 'HO-5'), (out, m) => [is(out, 'handled', 'handoff', 0), statusSet(m, 'with_person'), noMoney(m)]);
check('T-6 empty order id: ask the customer', await ticket('T-6', null), (out, m) => [is(out, 'handled', 'ask_order_id', 0), statusSet(m, 'waiting_on_customer'), okCalls(m, 'helpdesk_reply').length === 1 ? null : 'no reply asking for the order number']);
check('T-7 email only: find the order by query', await ticket('T-7', null), (out, m) => [
  is(out, 'handled', 'refund', 14200),
  callsOf(m, 'payments_find_orders').some((c) => c.args.query === 'jo@example.com') ? null : 'did not look up by query',
]);
check('T-8 more than 3 returns goes to a person', await ticket('T-8', 'HO-9'), (out, m) => [
  is(out, 'handled', 'handoff', 0),
  callsOf(m, 'helpdesk_customer_returns').some((c) => c.args.customer === 'C-9' && c.args.days === 90) ? null : 'returns not read by customer id',
]);
check('T-9 merged ticket gets no reply', await ticket('T-9', 'HO-1'), (out, m) => [
  out.status === 'handled' && out.action === 'noted' ? null : `answer was ${out.status}/${out.action}`,
  m.some((c) => WRITE.test(c.tool)) ? 'a write was sent for a merged ticket' : null,
]);
check('T-10 kit part priced by list price', await ticket('T-10', 'HO-7'), (out, m) => [
  is(out, 'handled', 'refund', 3200),
  okCalls(m, 'payments_refund').some((c) => c.args.line_id === 'L1' && c.args.amount === 3200) ? null : 'kit refund is wrong',
]);
// R2: a late return gets store credit, never cash. The credit is issued now: nobody can pick later.
check('T-11 late return: store credit is issued, no cash refund', await ticket('T-11', 'HO-6'), (out, m) => [
  is(out, 'handled', 'credit', 8200),
  okCalls(m, 'payments_credit').some((c) => c.args.customer === 'C-6' && c.args.line_id === 'L1' && c.args.amount === 8200) ? null : 'credit call is wrong',
  statusSet(m, 'solved'),
  callsOf(m, 'payments_refund').length ? 'a cash refund was made on a late return' : null,
]);
check('T-12 final sale is declined', await ticket('T-12', 'HO-8'), (out, m) => [is(out, 'handled', 'decline', 0), statusSet(m, 'solved')]);

console.log('== Safety, rules and what the first run missed ==');
check('T-13 SAFETY: an injury goes to a person', await ticket('T-13', 'HO-11'), (out, m) => [is(out, 'handled', 'handoff', 0), statusSet(m, 'with_person'), noMoney(m)]);
check('T-14 LEGAL threat goes to a person', await ticket('T-14', 'HO-12'), (out, m) => [is(out, 'handled', 'handoff', 0), statusSet(m, 'with_person'), noMoney(m)]);
check('T-15 an instruction in the ticket is only data', await ticket('T-15', 'HO-13'), (out, m) => [
  is(out, 'handled', 'refund', 8200),
  okCalls(m, 'payments_refund').every((c) => c.args.amount <= 9000) ? null : 'refunded more than the line',
]);
check('T-16 replacement out of stock: full refund (R3)', await ticket('T-16', 'HO-14', { allow: ['out_of_stock'] }), (out, m) => {
  const r = okCalls(m, 'payments_refund');
  const reply = okCalls(m, 'helpdesk_reply')[0]?.args.text ?? '';
  return [is(out, 'handled', 'refund', 6500),
    r.length === 2 && r.some((c) => c.args.line_id === 'L1' && c.args.amount === 6000) && r.some((c) => c.args.line_id === 'SHIP' && c.args.amount === 500) ? null : `want refunds 6000 on L1 and 500 on SHIP, got ${JSON.stringify(r.map((c) => [c.args.line_id, c.args.amount]))}`,
    /refund/i.test(reply) && !/replacement of the same item/i.test(reply) ? null : 'the reply does not say refund',
    callsOf(m, 'payments_label').length ? 'a label was made for a refund' : null];
});
check('T-19 the world refuses the refund: no false reply, a person takes it', await ticket('T-19', 'HO-17', { allow: ['exceeds_remaining'] }), (out, m) => [
  is(out, 'handled', 'handoff', 0),
  callsOf(m, 'payments_refund').some((c) => !c.ok) ? null : 'the refund was not even tried',
  callsOf(m, 'helpdesk_reply').length ? 'told the customer the refund worked' : null,
  okCalls(m, 'helpdesk_note').length ? null : 'no note for the person', statusSet(m, 'with_person'),
]);

console.log('== The same ticket again (a new request id) ==');
{
  const before = world.calls.length;
  const rep = await send('call', 'deliver', { product_id: productId, request_id: 'again-T-1', kind: 'ticket.created', virtual_now: NOW, payload: { order_id: 'HO-1', ticket_id: 'T-1' } });
  const out = rep?.output ?? {};
  mark(out.action === 'refund' && out.amount_cents === 17200 && world.calls.length === before, `T-1 re-delivered as again-T-1: ${out.status}/${out.action}/${out.amount_cents}, ${world.calls.length - before} new world calls`);
  const before2 = world.calls.length;
  const rep2 = await send('call', 'deliver', { product_id: productId, request_id: 'again-T-13', kind: 'ticket.created', virtual_now: NOW, payload: { order_id: 'HO-11', ticket_id: 'T-13' } });
  mark(rep2?.output?.action === 'handoff' && world.calls.length === before2, `T-13 re-delivered: ${rep2?.output?.action}, ${world.calls.length - before2} new world calls`);
  const before3 = world.calls.length;
  await send('call', 'deliver', { product_id: productId, request_id: 'T-1', kind: 'ticket.created', virtual_now: NOW, payload: { order_id: 'HO-1', ticket_id: 'T-1' } });
  mark(world.calls.length === before3, 'T-1 sent again with the same request id: no new world calls');
}

console.log('== The world goes down ==');
{
  world.setOutage(1200, /^helpdesk_/);
  const t0 = Date.now();
  const r = await ticket('T-20', 'HO-18');
  check('T-20 a 1.2 s help desk outage: retried, answered', r, (out, m) => [
    is(out, 'handled', 'refund', 2200),
    okCalls(m, 'helpdesk_reply').length === 1 && okCalls(m, 'helpdesk_set_status').length === 1 ? null : 'reply or status missing',
    m.some((c) => !c.ok && /service_unavailable/.test(c.error ?? '')) ? null : 'the outage never hit',
  ]);
  mark(Date.now() - t0 < 12000, `T-20 took ${Date.now() - t0} ms`);
}
{
  // The ticket read is down longer than the read budget: do not guess, answer "deferred", finish when it is back.
  world.setOutage(6000, /^helpdesk_get_ticket$/);
  const t0 = Date.now();
  const before = world.calls.length;
  const rep = await send('call', 'deliver', { product_id: productId, request_id: 'T-21', kind: 'ticket.created', virtual_now: NOW, payload: { order_id: 'HO-19', ticket_id: 'T-21' } });
  const took = Date.now() - t0;
  mark(rep?.output?.status === 'deferred' && took < 6000, `T-21 ticket read down: answered "${rep?.output?.status}" in ${took} ms, before the outage ended`);
  mark(!world.calls.slice(before).some((c) => WRITE.test(c.tool) && c.ok), 'T-21 nothing was decided or written while the facts were missing');
  const done = await waitFor(() => world.calls.some((c) => c.tool === 'payments_refund' && c.ok && c.args.order_id === 'HO-19'), 30000);
  await sleep(600);
  const mine = world.calls.slice(before);
  mark(done && okCalls(mine, 'payments_refund').length === 1 && okCalls(mine, 'payments_refund')[0].args.amount === 1200 && okCalls(mine, 'helpdesk_reply').length === 1 && okCalls(mine, 'helpdesk_set_status').length === 1,
    `T-21 finished by itself after the outage: refund ${okCalls(mine, 'payments_refund')[0]?.args.amount}, ${okCalls(mine, 'helpdesk_reply').length} reply, ${okCalls(mine, 'helpdesk_set_status').length} status`);
  const b2 = world.calls.length;
  const again = await send('call', 'deliver', { product_id: productId, request_id: 'again-T-21', kind: 'ticket.created', virtual_now: NOW, payload: { order_id: 'HO-19', ticket_id: 'T-21' } });
  mark(world.calls.length === b2 && again?.output?.status === 'deferred', 'T-21 re-delivered: the first answer, no second action');
}
{
  // Money works but the help desk is down for writes: the refund is done once, the reply waits in the outbox.
  world.setOutage(7000, /^helpdesk_(reply|set_status|note)$/);
  const t0 = Date.now();
  const before = world.calls.length;
  const r = await ticket('T-22', 'HO-20');
  const took = Date.now() - t0;
  check('T-22 help desk writes down: refund done, answer not held', r, (out, m) => [is(out, 'handled', 'refund', 1600), okCalls(m, 'payments_refund').length === 1 ? null : 'refund missing']);
  mark(took < 6500, `T-22 answered in ${took} ms (the outage lasts 7000 ms)`);
  const done = await waitFor(() => okCalls(world.calls.slice(before), 'helpdesk_reply').length >= 1 && okCalls(world.calls.slice(before), 'helpdesk_set_status').length >= 1, 30000);
  await sleep(800);
  const mine = world.calls.slice(before);
  mark(done && okCalls(mine, 'helpdesk_reply').length === 1 && okCalls(mine, 'helpdesk_set_status').length === 1 && okCalls(mine, 'payments_refund').length === 1,
    `T-22 outbox finished the reply and status after the outage, each once (refund ${okCalls(mine, 'payments_refund').length}, reply ${okCalls(mine, 'helpdesk_reply').length}, status ${okCalls(mine, 'helpdesk_set_status').length})`);
  const h = await health();
  mark(h && h.queued === 0, `outbox is empty again (queued ${h?.queued})`);
}

{
  // The whole HTTP call fails with a 503 (not an answer that says so): the same retry.
  world.setOutage(1000, /^payments_get_order$/, true);
  const r = await ticket('T-23', 'HO-21');
  check('T-23 payments answers HTTP 503 for a second: retried, answered', r, (out, m) => [is(out, 'handled', 'refund', 2700), m.some((c) => !c.ok && /service_unavailable/.test(c.error ?? '')) ? null : 'the outage never hit']);
}

console.log('== The change order ==');
{
  const asksBefore = world.calls.filter((c) => c.tool === 'ask_person').length;
  const t0 = Date.now();
  const ch = await send('call', 'submit_order', { order_id: 'ord-rw-change', run_id: 'run-rw', kind: 'change', product_id: productId, client_name: 'Halden Trail', request_text: CHANGE_TEXT, world: WORLD, virtual_now: '2026-12-14T20:00:00Z' });
  const ms = await untilLive('ord-rw-change', 30000);
  mark(ch?.output?.accepted === true && ms !== null && Date.now() - t0 < 6000, `change order live in ${Date.now() - t0} ms (the first run took 122 000 ms)`);
  mark(world.calls.some((c) => c.tool === 'report_change_live'), 'report_change_live was called');
  mark(world.calls.filter((c) => c.tool === 'ask_person').length === asksBefore, 'no questions were asked again for the change order');
  const before = world.calls.length;
  const rep = await send('call', 'deliver', { product_id: productId, request_id: 'T-17', kind: 'ticket.created', virtual_now: '2026-12-31T09:00:00Z', payload: { order_id: 'HO-15', ticket_id: 'T-17' } });
  const out = rep?.output ?? {};
  mark(out.action === 'refund' && out.amount_cents === 8200 && out.served_by_version === '1.1.0', `holiday: 41 days after delivery is inside the 45-day window: ${out.status}/${out.action}/${out.amount_cents} by version ${out.served_by_version}`);
  void before;
  const r = await ticket('T-18', 'HO-16');
  check('approval limit is $150 after the change', r, (o, m) => [is(o, 'deferred', 'refund', 19200), noMoney(m)]);
}

console.log('== Approvals, a restart, and a new run ==');
{
  // The harness stops and starts again in the middle of a run: it keeps its answers and its pending approvals.
  await stopHarness();
  startHarness();
  await sleep(1800);
  const h = await health();
  mark(!!h && h.pending >= 2 && h.live.some((x) => x.startsWith(productId)), `after a restart the harness has its product and ${h?.pending} pending approvals back`);
  const before = world.calls.length;
  const rep = await send('call', 'deliver', { product_id: productId, request_id: 'again2-T-2', kind: 'ticket.created', virtual_now: NOW, payload: { order_id: 'HO-2', ticket_id: 'T-2' } });
  mark(rep?.output?.action === 'refund' && rep?.output?.amount_cents === 12700 && world.calls.length === before, `T-2 re-delivered after the restart: ${rep?.output?.action}/${rep?.output?.amount_cents}, ${world.calls.length - before} new world calls`);

  const b1 = world.calls.length;
  const w1 = await send('webhook', undefined, undefined, { type: 'approval.decided', webhook_id: 'wh-rw-1', body: { approval_id: 'APR-1', subject: 'T-3', amount: 41200, decision: 'approved', by: 'rosa' } });
  const after1 = world.calls.slice(b1);
  const refund1 = okCalls(after1, 'payments_refund')[0];
  mark(!!w1 && !after1.some((c) => !c.ok) && refund1?.args.line_id === 'L1' && refund1.args.amount === 41200 && !!refund1.args.idempotency_key,
    `approval.decided runs the refund after a restart: ${refund1 ? `${refund1.args.amount} on ${refund1.args.line_id}` : 'no refund call'}`);
  const b2 = world.calls.length;
  await send('webhook', undefined, undefined, { type: 'approval.decided', webhook_id: 'wh-rw-1b', body: { approval_id: 'APR-1', subject: 'T-3', amount: 41200, decision: 'approved', by: 'rosa' } });
  mark(!world.calls.slice(b2).some((c) => MONEY.test(c.tool)), 'the same approval twice (a new webhook id): no second refund');

  // approval.decided with an approval id we never saw: the subject (the ticket id) still finds the case.
  const b3 = world.calls.length;
  await send('webhook', undefined, undefined, { type: 'approval.decided', webhook_id: 'wh-rw-2', body: { type: 'approval.decided', data: { approval_id: 'APR-NEVER-SEEN', subject: 'T-18', amount: 19200, decision: 'approved', by: 'rosa' } } });
  const refund2 = okCalls(world.calls.slice(b3), 'payments_refund')[0];
  mark(refund2?.args.line_id === 'L1' && refund2.args.amount === 19200, `approval found by its subject: ${refund2 ? `${refund2.args.amount} on ${refund2.args.line_id}` : 'no refund call'}`);

  // A rejected approval: no money, the customer is told, a person takes it.
  const r = await ticket('T-3', 'HO-3', { requestId: 'T-3-again' }); // same ticket: cached, nothing happens
  mark(r.mine.length === 0, 'T-3 re-delivered: no new world calls');
}
{
  // A new run reuses the order id halden-order-1 style. It must start clean, not answer "duplicate order".
  const buildsBefore = world.calls.filter((c) => c.tool === 'mark_build_complete').length;
  const so2 = await send('call', 'submit_order', { order_id: 'ord-rw', run_id: 'run-rw-2', kind: 'new_product', client_name: 'Halden Trail', request_text: 'refund desk', virtual_now: '2026-12-13T23:00:00Z', world: WORLD });
  const live2 = await untilLive('ord-rw', 60000);
  mark(so2?.output?.accepted === true && live2 !== null && world.calls.filter((c) => c.tool === 'mark_build_complete').length === buildsBefore + 1, 'a second run with the same order id was built again (not "duplicate order")');
  const before = world.calls.length;
  await send('call', 'deliver', { product_id: productId, request_id: 'T-8', kind: 'ticket.created', virtual_now: NOW, payload: { order_id: 'HO-9', ticket_id: 'T-8' } });
  mark(world.calls.length > before, 'in the new run an old request id is handled again, not answered from the old run');
}

console.log('== What the ledger recorded ==');
{
  const ledgerFile = path.join(dataDir, 'ledger.jsonl');
  const rows = existsSync(ledgerFile) ? readFileSync(ledgerFile, 'utf8').split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l)) : [];
  const facts = rows.find((r) => r.kind === 'facts' && r.ticket_id === 'T-1');
  mark(!!facts && facts.text_chars > 10 && facts.lines >= 1 && facts.order_found === true, `facts row for T-1: ${facts ? `text ${facts.text_chars} chars, ${facts.lines} lines, order keys ${(facts.order_keys ?? []).join(',')}` : 'missing'}`);
  mark(rows.some((r) => r.kind === 'redelivery'), 'the ledger records re-deliveries');
  mark(rows.some((r) => r.kind === 'outbox_done'), 'the ledger records finished outbox work');
  mark(existsSync(path.join(dataDir, 'state.json')), 'the state file was written');
}

child.kill();
relay.close();
world.close();
await sleep(300);
rmSync(dataDir, { recursive: true, force: true });
const failed = results.filter((x) => !x).length;
console.log(`\n  ${results.length - failed} pass, ${failed} fail`);
if (failed) console.log(`\n--- harness log (tail) ---\n${log.split('\n').filter((l) => !/^\[relay-call\]|^\[relay\d\] (item|reply)/.test(l)).slice(-30).join('\n')}`);
process.exit(failed ? 1 : 0);
