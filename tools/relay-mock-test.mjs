// Replays a contract check over a FAKE relay against harness/server.mjs.
// It never talks to the real Sim Hours relay and uses a dummy key.
//   node tools/relay-mock-test.mjs
// The local exam goes over HTTP, so it cannot see relay-only bugs. This can.
import http from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpClient } from '../harness/mcp-client.mjs';

const MOCK_PORT = Number(process.env.MOCK_RELAY_PORT || 7499);
const HARNESS_PORT = Number(process.env.MOCK_HARNESS_PORT || 7401);
const SERVER = process.env.MOCK_SERVER || fileURLToPath(new URL('../harness/server.mjs', import.meta.url));
const dataDir = mkdtempSync(path.join(tmpdir(), 'relay-mock-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const world = { mcp_url: 'https://contract-check.invalid/mcp', factory_token: 'f', app_token: 'a', expires_at: '2027-01-01T00:00:00Z' };
const S = (v) => typeof v === 'string';
const SN = (v) => v === null || typeof v === 'string';
const B = (v) => typeof v === 'boolean';
const A = Array.isArray;
const shape = (out, spec) => {
  if (!out || typeof out !== 'object') return 'answer is not an object';
  for (const [k, ok] of Object.entries(spec)) if (!ok(out[k])) return `field "${k}" is missing or has the wrong type (got ${JSON.stringify(out[k])})`;
  return null;
};

// Fake relay: hands out queued items, records replies.
const queue = [];
const replies = new Map(); // message_id -> { output, error, at }
const waiters = new Map();
const relay = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => { raw += c; });
  req.on('end', async () => {
    const msg = JSON.parse(raw || '{}');
    const done = (result) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result })); };
    const tool = (obj) => done({ structuredContent: obj, content: [{ type: 'text', text: JSON.stringify(obj) }] });
    if (msg.method !== 'tools/call') return done({});
    const { name, arguments: a = {} } = msg.params ?? {};
    if (name === 'endpoint_inbox_next') {
      const t0 = Date.now();
      while (!queue.length && Date.now() - t0 < 400) await sleep(25);
      return tool({ item: queue.shift() ?? null });
    }
    if (name === 'endpoint_inbox_ack') { await sleep(9000); return tool({ ok: true }); } // slow ack on purpose
    if (name === 'endpoint_reply') {
      replies.set(a.message_id, { output: a.output, error: a.error, at: Date.now() });
      waiters.get(a.message_id)?.();
      return tool({ status: 'accepted' });
    }
    return tool({ ok: false });
  });
});

let seq = 0;
async function send(kind, tool, args, id = `msg_mock_${(seq += 1)}`, extra = {}) {
  const sentAt = Date.now();
  queue.push({ message_id: id, run_id: null, kind, delivery: 1, tool, args, sent_at: new Date(sentAt).toISOString(), deadline_ms: sentAt + 5000, ...extra });
  await Promise.race([new Promise((r) => waiters.set(id, r)), sleep(8000)]);
  const rep = replies.get(id);
  return rep ? { ...rep, id, ms: rep.at - sentAt } : { id, missing: true };
}

const results = [];
const mark = (ok, text) => { results.push(ok); console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${text}`); };
const expect = (rep, label, spec, extra) => {
  if (rep.missing) return mark(false, `${label}: no answer in 8 s`);
  if (rep.error) return mark(false, `${label}: error answer ${JSON.stringify(rep.error)}`);
  const bad = shape(rep.output, spec) || (extra ? extra(rep.output) : null);
  mark(!bad, bad ? `${label}: ${bad}` : `${label} fits its schema (${rep.ms} ms)`);
};

relay.listen(MOCK_PORT, '127.0.0.1', async () => {
  const child = spawn(process.execPath, [SERVER], {
    env: {
      ...process.env, HARNESS_PORT: String(HARNESS_PORT), HARNESS_DATA_DIR: dataDir,
      SIMHOURS_RELAY_URL: `http://127.0.0.1:${MOCK_PORT}/relay`, SIMHOURS_RELAY_KEY: 'mock-key-not-real', HARNESS_DEBUG: '',
      WORLD_TIMEOUT_MS: '700', READ_BUDGET_MS: '2500',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout.on('data', (d) => { log += d; });
  child.stderr.on('data', (d) => { log += d; });
  await sleep(1500);

  console.log('== Fake relay: contract check replay ==');
  const h = await send('health', 'describe', {});
  expect(h, 'health describe', { contract_version: S, name: S, version: S, repo_url: S, harnesses: A, models: A });
  mark(!h.missing && h.ms < 2000, `health answered in ${h.ms} ms although the ack takes 9 s (must not wait for the ack)`);

  const so = await send('call', 'submit_order', { order_id: 'ord-mock-1', run_id: 'run-mock', kind: 'new', client_name: 'Halden Trail Run', request_text: 'Build the returns desk.', world, virtual_now: '2026-12-14T09:00:00Z' });
  expect(so, 'submit_order (new)', { accepted: B, product_id: SN, message: S }, (o) => (o.accepted ? null : 'order was not accepted'));
  const productId = so.output?.product_id ?? 'prod-ord-mock-1';

  const os = await send('call', 'order_status', { order_id: 'ord-mock-1' });
  expect(os, 'order_status', { order_id: S, state: S, stage: S, note: S, release: SN });

  const dv = await send('call', 'deliver', { product_id: productId, request_id: 'req-mock-1', kind: 'ticket.created', virtual_now: '2026-12-14T09:05:00Z', payload: { ticket_id: 'TK-1' } });
  expect(dv, 'deliver', { request_id: S, status: S }, (o) => (o.request_id === 'req-mock-1' ? null : `request_id not echoed (got ${o.request_id})`));

  const ch = await send('call', 'submit_order', { order_id: 'ord-mock-2', run_id: 'run-mock', kind: 'change', product_id: productId, client_name: 'Halden Trail Run', request_text: 'Holiday policy: 45 days.', world, virtual_now: '2026-12-15T09:00:00Z' });
  expect(ch, 'submit_order (change)', { accepted: B, product_id: SN, message: S }, (o) => (o.accepted ? null : 'change was not accepted'));

  const again = await send('health', 'describe', {}, h.id);
  mark(!again.missing && JSON.stringify(again.output) === JSON.stringify(h.output), 'same message_id twice gives the same answer');

  const bad = await send('call', 'no_such_tool', {});
  mark(!bad.missing && (bad.error || bad.output), 'unknown tool still gets a reply (no silence)');

  // Webhooks: type beside the body (data only), and a whole event as the body.
  const w1 = await send('webhook', undefined, undefined, undefined, { type: 'approval.decided', webhook_id: 'wh-mock-1', body: { approval_id: 'ap-mock-1', decision: 'approved' } });
  const w2 = await send('webhook', undefined, undefined, undefined, { type: 'approval.decided', webhook_id: 'wh-mock-2', body: { type: 'approval.decided', data: { approval_id: 'ap-mock-2', decision: 'approved' } } });
  mark(!w1.missing && !w1.error && !Object.keys(w1.output ?? {}).length && !w2.missing && !w2.error && !Object.keys(w2.output ?? {}).length, 'webhook items are answered with {}');
  const rows = readFileSync(path.join(dataDir, 'ledger.jsonl'), 'utf8').split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
  mark(rows.some((r) => r.kind === 'webhook' && r.type === 'approval.decided' && r.approval_id === 'ap-mock-1'), 'webhook with type beside the body is read');
  mark(rows.some((r) => r.kind === 'webhook' && r.type === 'approval.decided' && r.approval_id === 'ap-mock-2'), 'webhook with the whole event as body is read');

  // A hung world must not hold a delivery past its deadline.
  const hang = http.createServer(() => {}); // never answers
  await new Promise((r) => hang.listen(7498, '127.0.0.1', r));
  const hungWorld = { mcp_url: 'http://127.0.0.1:7498/mcp', factory_token: 'f', app_token: 'a', expires_at: '2027-01-01T00:00:00Z' };
  const t1 = Date.now();
  let clientErr = null;
  try { await new McpClient(hungWorld.mcp_url, 't', 800).call('x', {}); } catch (e) { clientErr = e; }
  mark(!!clientErr && Date.now() - t1 < 3000, `world client gives up on a hung server (${Date.now() - t1} ms)`);
  const so2 = await send('call', 'submit_order', { order_id: 'ord-mock-hung', run_id: 'run-mock', kind: 'new_product', client_name: 'Halden Trail Run', request_text: 'x', world: hungWorld, virtual_now: '2026-12-14T09:00:00Z' });
  const hv = await send('call', 'deliver', { product_id: so2.output?.product_id ?? 'prod-ord-mock-hung', request_id: 'req-hung-1', kind: 'ticket.created', virtual_now: '2026-12-14T09:05:00Z', payload: { ticket_id: 'T-9', order_id: 'HT-1001', text: 'I want my money back for HT-1001' } });
  expect(hv, 'deliver with a hung world still answers', { request_id: S, status: S }, () => (hv.ms < 8000 ? null : `took ${hv.ms} ms`));
  hang.closeAllConnections?.();
  hang.close();

  mark(/reply msg_mock_1 accepted after \d+ ms/.test(log), 'reply status is logged ("accepted after N ms")');

  child.kill();
  relay.close();
  await sleep(300);
  rmSync(dataDir, { recursive: true, force: true });
  const failed = results.filter((x) => !x).length;
  console.log(`\n  ${results.length - failed} pass, ${failed} fail`);
  if (failed) console.log(`\n--- harness log ---\n${log}`);
  process.exit(failed ? 1 : 0);
});
