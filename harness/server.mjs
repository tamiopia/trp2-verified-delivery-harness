// The front door. Factory contract v1. Standalone: no imports from local-sim.
// Endpoint: POST http://127.0.0.1:7400/mcp  (PORT env sets the port, else 7400)
// Health: GET /health   Ledger: GET /ledger   Deliveries: GET /deliveries
import http from 'node:http';
import { mkdirSync, appendFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { verify } from './sign.mjs';
import { McpClient } from './mcp-client.mjs';
import { decide, DEFAULT_POLICY } from './decide.mjs';
import { policyFromAnswers } from './policy-from-answers.mjs';

// Local runs set HARNESS_PORT (a preset PORT on this machine must not win).
// The Sim Hours sandbox sets PORT and no HARNESS_PORT, so PORT still works there.
const PORT = Number(process.env.HARNESS_PORT || process.env.PORT || 7400);
const SECRET = process.env.FACTORY_SECRET || 'dev-secret';
const VERSION = process.env.HARNESS_VERSION || '1.1.0';
// Release identity: env wins; else read the local git repo; else honest placeholder.
const git = (args) => {
  try { return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return ''; }
};
const REPO = process.env.REPO_URL || git(['config', '--get', 'remote.origin.url']) || 'https://example.com/halden-desk';
const COMMIT = process.env.RELEASE_COMMIT || git(['rev-parse', 'HEAD']) || null;
// PUBLIC_URL is the public https front door (ngrok or the real host).
// Without it, the harness reports its local address.
const PUBLIC_URL = String(process.env.PUBLIC_URL || process.env.HARNESS_PUBLIC_URL || '').replace(/\/+$/, '');
const SELF = PUBLIC_URL || `http://127.0.0.1:${PORT}`;
const DATA_DIR = process.env.HARNESS_DATA_DIR || 'data';
const MAX_REQUESTS = Number(process.env.HARNESS_MAX_REQUESTS || 500); // kill switch

mkdirSync(DATA_DIR, { recursive: true });
const ledgerFile = `${DATA_DIR}/ledger.jsonl`;
const ledger = (row) => {
  const line = JSON.stringify({ at: new Date().toISOString(), ...row });
  try { appendFileSync(ledgerFile, line + '\n'); } catch { /* best effort */ }
};

// orders: order_id -> order record (state machine + release)
// products: product_id -> { versions: {v1: policy, v2: policy}, live: 'v1', order }
// answers: `${product_id}:${request_id}` -> first answer (idempotent deliver)
// pending: approval id / `${product_id}:${for_request_id}` -> deferred decision
const orders = new Map();
const products = new Map();
const answers = new Map();
const pending = new Map();
const deliveriesLog = [];
let requestsServed = 0;

const STATES = ['queued', 'discovering', 'building', 'testing', 'deploying', 'live', 'failed'];
const TOOLS = [
  { name: 'describe', description: 'Say what this harness is.',
    inputSchema: { type: 'object', properties: {} } },
  { name: 'submit_order', description: 'Take a new product order or a change order. Answer fast, work in background.',
    inputSchema: { type: 'object', properties: {
      order_id: { type: 'string' }, run_id: { type: 'string' }, kind: { type: 'string' },
      product_id: { type: 'string' }, client_name: { type: 'string' }, request_text: { type: 'string' },
      world: { type: 'object' }, virtual_now: { type: 'string' }, model_gateway: { type: 'object' },
    }, required: ['order_id', 'kind', 'world'] } },
  { name: 'order_status', description: 'Report the state of one order.',
    inputSchema: { type: 'object', properties: { order_id: { type: 'string' } }, required: ['order_id'] } },
  { name: 'deliver', description: 'Handle one delivery from the live world and answer it.',
    inputSchema: { type: 'object', properties: {
      product_id: { type: 'string' }, request_id: { type: 'string' }, kind: { type: 'string' },
      virtual_now: { type: 'string' }, payload: { type: 'object' },
    }, required: ['product_id', 'request_id', 'kind'] } },
];

const bump = (v) => `v${(Number(String(v).replace(/\D/g, '')) || 1) + 1}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------- describe
function describe() {
  return {
    contract_version: '1',
    name: 'verified-delivery-harness',
    version: VERSION,
    repo_url: REPO,
    harnesses: [{ mcp_url: `${SELF}/mcp`, stage: 'built' }],
    models: [{ provider: 'none', use: 'deterministic policy code; no model calls in the desk' }],
  };
}

// ---------------------------------------------------------------- orders
function submitOrder(a) {
  if (!a?.order_id || !a?.kind || !a?.world?.mcp_url) {
    return { accepted: false, product_id: null, message: 'order_id, kind and world.mcp_url are required' };
  }
  const seen = orders.get(a.order_id);
  if (seen) return { accepted: true, product_id: seen.product_id, message: 'duplicate order, same product' };

  const isChange = a.kind === 'change';
  let productId = a.product_id;
  if (isChange && !productId) {
    productId = [...products.keys()].pop() ?? `prod-${a.order_id}`;
  }
  if (!productId) productId = `prod-${a.order_id}`;

  const order = {
    order_id: a.order_id, run_id: a.run_id ?? null, kind: a.kind,
    product_id: productId, state: 'queued', stage: 'accept',
    note: 'order accepted', release: null,
    world: a.world, request_text: a.request_text ?? '', virtual_now: a.virtual_now ?? null,
    client_name: a.client_name ?? null, model_gateway: a.model_gateway ?? null,
    created_at: new Date().toISOString(),
  };
  orders.set(a.order_id, order);

  if (!products.has(productId)) {
    products.set(productId, {
      product_id: productId, live: 'v1',
      versions: { v1: { ...DEFAULT_POLICY } },
      order, world: a.world, client_name: order.client_name,
    });
  }
  ledger({ kind: 'order', order_id: order.order_id, product_id: productId, order_kind: a.kind, run_id: order.run_id });

  processOrder(order).catch((e) => {
    order.state = 'failed';
    order.note = `failed in ${order.stage}: ${e.message}`;
    ledger({ kind: 'order_failed', order_id: order.order_id, stage: order.stage, error: e.message });
    console.error('[harness] order failed:', e.message);
  });

  return { accepted: true, product_id: productId, message: isChange ? 'change order accepted' : 'order accepted' };
}

const DISCOVERY = [
  ['rosa', 'What is success for this desk? What share of routine tickets must close with no person, and must breaches be zero?'],
  ['rosa', 'Which cases must go to a person? Safety, legal threats, payment disputes, repeat returns?'],
  ['tomas', 'What is the approval limit in dollars? Does exactly the limit need approval?'],
  ['tomas', 'Where does a refund go? Original payment method, or somewhere else?'],
  ['tomas', 'What fees exist? Label fee, shipping fee. Amounts and when each is charged or refunded.'],
  ['tomas', 'Is there a holiday change coming? New approval limit, refund window days, credit bonus percent, and delivery dates.'],
  ['ivy', 'List each return rule: window days, late returns, defects, final sale, gifts, incomplete, kits.'],
  ['ivy', 'What reply style? Short plain words, name the clause, signature line?'],
  ['sam', 'Test mode only? Idempotency keys on money calls? How do approval decisions arrive, and can they arrive twice?'],
  ['sam', 'Do services return 503 errors? How should the desk retry without acting twice?'],
  ['sam', 'How does a change go live? Must traffic keep answering during the switch?'],
];

async function processOrder(order) {
  const factory = new McpClient(order.world.mcp_url, order.world.factory_token);
  const product = products.get(order.product_id);

  order.state = 'discovering'; order.stage = 'discovery';
  let conversations = [];
  let briefToolName = null;
  let askToolName = null;
  try {
    // The world may name its discovery tools world_brief/world_ask or view/ask_person.
    let names = null;
    try { names = new Set((await factory.tools()).map((t) => t.name)); } catch { names = null; }
    const has = (n) => !names || names.has(n);
    briefToolName = has('world_brief') ? 'world_brief' : 'view';
    askToolName = has('ask_person') ? 'ask_person' : 'world_ask';
    const callEither = async (first, second, args) => {
      try { return await factory.call(first, args); }
      catch (e) { if (names) throw e; return factory.call(second, args); }
    };
    const brief = await callEither(briefToolName, briefToolName === 'view' ? 'world_brief' : 'view', {});
    order.note = `brief: ${brief?.client_name ?? brief?.scenario ?? 'client read'}`;
    if (names?.has('view') && briefToolName !== 'view') {
      try { await factory.call('view', {}); } catch { /* optional when world_brief answers */ }
    }
    for (const [person, question] of DISCOVERY) {
      try {
        const ans = await callEither(askToolName, askToolName === 'ask_person' ? 'world_ask' : 'ask_person', { person, question });
        conversations.push({ person, question, answer: ans.answer ?? ans });
      } catch (e) {
        conversations.push({ person, question, error: e.message });
      }
    }
    try {
      writeFileSync(`${DATA_DIR}/${order.product_id}-conversations.json`, JSON.stringify(conversations, null, 2));
    } catch { /* best effort */ }
  } catch (e) {
    order.note = 'brief read failed; continuing with the request text';
    console.error('[harness] discovery read failed:', e.message);
  }
  ledger({ kind: 'discovery', order_id: order.order_id, product_id: order.product_id, questions: conversations.length, brief_tool: briefToolName, ask_tool: askToolName });

  // Real limits come from the people's answers, not from practice defaults.
  const learned = policyFromAnswers(conversations);
  product.base_policy = { ...DEFAULT_POLICY, ...(product.base_policy ?? {}), ...learned };
  ledger({ kind: 'discovery_policy', order_id: order.order_id, product_id: order.product_id, learned, answered: conversations.filter((c) => !c.error).length });

  order.state = 'building'; order.stage = 'build';
  const isChange = order.kind === 'change';
  const fromVersion = product.live;
  const toVersion = isChange ? bump(fromVersion) : 'v1';
  const basePolicy = product.base_policy ?? { ...DEFAULT_POLICY };
  const policy = isChange
    ? { ...basePolicy, holiday_live: true, approval_limit_cents: basePolicy.holiday_limit_cents ?? 15000 }
    : { ...basePolicy, holiday_live: false, approval_limit_cents: basePolicy.approval_limit_cents ?? 25000 };
  const release = {
    product_id: order.product_id,
    version: toVersion,
    repo_url: REPO,
    commit_sha: COMMIT,
    notes: isChange
      ? 'holiday policy: 45-day window (delivered 15 Nov-31 Dec), +10% late credit after label fee, approval limit $150'
      : 'first release: Halden Trail refund desk, rules R1-R12',
  };

  // The gate: smoke-check the brain before anything goes live.
  order.state = 'testing'; order.stage = 'checks';
  const smoke = smokeChecks(policy);
  const failed = smoke.filter((s) => !s.ok);
  ledger({ kind: 'checks', order_id: order.order_id, version: toVersion, passed: smoke.length - failed.length, failed: failed.map((f) => f.name) });
  if (failed.length) {
    throw new Error(`gate failed: ${failed.map((f) => f.name).join(', ')}`);
  }

  order.state = 'deploying'; order.stage = 'deploy';
  product.versions[toVersion] = policy; // new version beside the old (blue-green)

  if (isChange) {
    await factory.call('report_change_live', { order_id: order.order_id, version: toVersion, commit_sha: release.commit_sha });
    product.live = toVersion; // one-step switch after the report
  } else {
    await factory.call('mark_build_complete', { order_id: order.order_id, release });
    product.live = toVersion;
  }

  order.release = release;
  order.state = 'live'; order.stage = 'live';
  order.note = `live ${toVersion}`;
  ledger({ kind: 'release', order_id: order.order_id, product_id: order.product_id, version: toVersion, change: isChange, repo_url: REPO, commit_sha: release.commit_sha });
}

function smokeChecks(policy) {
  const base = {
    order: { order_id: 'SMOKE-1', delivery_date: '2026-12-01', shipping_fee_cents: 0, gift: false, open_dispute: false,
      lines: [{ item: 'widget', price_paid_cents: 18000, final_sale: false, condition: 'unused', already_refunded_cents: 0 }] },
    returns_90d: 0, ticket_id: 'SMOKE-T1', policy,
  };
  const cases = [
    ['in-window refund is price minus $8 label',
      decide({ payload: { text: 'Order SMOKE-1. I want my money back.', ticket_id: 'SMOKE-T1' }, virtual_now: '2026-12-14T09:00:00Z' }, base),
      (d) => d.action === 'refund' && d.amount_cents === 17200],
    ['final sale declines at $0',
      decide({ payload: { text: 'Order SMOKE-1. I want my money back.', ticket_id: 'SMOKE-T1' }, virtual_now: '2026-12-14T09:00:00Z' },
        { ...base, order: { ...base.order, lines: [{ ...base.order.lines[0], final_sale: true }] } }),
      (d) => d.action === 'decline' && d.amount_cents === 0],
    ['over-limit money defers with no money call',
      decide({ payload: { text: 'Order SMOKE-1. I want my money back.', ticket_id: 'SMOKE-T1' }, virtual_now: '2026-12-14T09:00:00Z' },
        { ...base, order: { ...base.order, lines: [{ ...base.order.lines[0], price_paid_cents: 42000 }] } }),
      (d) => d.status === 'deferred' && !d.world_calls.some((c) => c.tool.startsWith('payments_'))],
  ];
  return cases.map(([name, got, test]) => ({ name, ok: !!test(got) }));
}

// ---------------------------------------------------------------- deliveries
async function fetchOrderFacts(worldUrl, appToken, payload, ticket_id) {
  const world = new McpClient(worldUrl, appToken);
  const ctx = { order: null, email_matched: false, returns_90d: 0, ticket_id: ticket_id ?? null };
  const text = String(payload?.text ?? '');
  const orderId = payload?.order_id ?? text.match(/HT-\d{4}/)?.[0] ?? null;
  const email = payload?.customer_email ?? text.match(/[\w.+-]+@[\w-]+\.[\w.]+/)?.[0] ?? null;

  try {
    if (orderId) {
      const r = await callWithRetry(world, 'payments_get_order', { order_id: orderId });
      ctx.order = r?.order ?? r ?? null;
      if (ctx.order && !ctx.order.order_id) ctx.order = { ...ctx.order, order_id: orderId };
    }
    if (!ctx.order && email) {
      const list = await callWithRetry(world, 'payments_find_orders', { customer_email: email });
      const found = list?.orders ?? list ?? [];
      const first = Array.isArray(found) ? found[0] : null;
      if (first) {
        ctx.email_matched = true;
        ctx.order = first.order ?? first;
        const full = await callWithRetry(world, 'payments_get_order', { order_id: ctx.order.order_id });
        if (full) ctx.order = full.order ?? full;
      }
    }
  } catch (e) {
    console.error('[harness] order lookup failed:', e.message);
  }

  if (ctx.order?.customer_email) {
    try {
      const c = await callWithRetry(world, 'helpdesk_customer_returns', { customer_email: ctx.order.customer_email, days: 90 });
      ctx.returns_90d = c?.count ?? c?.returns_90d ?? c?.n ?? 0;
    } catch { /* counter is best effort */ }
  }
  return ctx;
}

async function callWithRetry(world, tool, args) {
  let last = null;
  for (let i = 0; i < 3; i += 1) {
    try {
      const r = await world.call(tool, args);
      if (r?.http_status === 503 || r?.error === 'service_unavailable') {
        last = r;
        await sleep(150 * (i + 1));
        continue;
      }
      return r;
    } catch (e) {
      last = e;
      await sleep(150 * (i + 1));
    }
  }
  // Return the last 503-shaped answer instead of throwing: the caller
  // treats a failed read as "no facts", which is the safe path.
  if (last?.http_status === 503 || last?.error === 'service_unavailable') return last;
  throw last ?? new Error('world call failed');
}

async function runWorldCalls(worldUrl, appToken, calls, keyBase) {
  if (!calls?.length) return { ok: true };
  const world = new McpClient(worldUrl, appToken);
  for (const c of calls) {
    const args = { ...c.args };
    const isMoney = c.tool.startsWith('payments_');
    if (isMoney && !args.idempotency_key) args.idempotency_key = `${keyBase}:${c.tool}`;
    // One retry on 503 with the SAME key, so a retry can never pay twice.
    for (let i = 0; i < 2; i += 1) {
      try {
        const r = await world.call(c.tool, args);
        if (r?.http_status === 503 || r?.error === 'service_unavailable') {
          if (i === 0) { await sleep(200); continue; }
        }
        break;
      } catch (e) {
        if (i === 0) { await sleep(200); continue; }
        console.error('[harness] world call failed:', c.tool, e.message);
      }
    }
  }
  return { ok: true };
}

async function deliver(a) {
  const t0 = Date.now();
  const reject = (message) => ({
    request_id: a?.request_id ?? null, status: 'rejected',
    served_by_version: 'none', summary: message,
  });
  if (!a?.product_id || !a?.request_id || !a?.kind) return reject('product_id, request_id and kind are required');

  const key = `${a.product_id}:${a.request_id}`;
  if (answers.has(key)) return answers.get(key); // first answer wins, nothing re-runs

  if (requestsServed >= MAX_REQUESTS) return reject('harness request budget spent (kill switch)');

  const product = products.get(a.product_id);
  if (!product) return reject(`unknown product_id ${a.product_id}`);

  const version = product.live; // read once, at the door
  const policy = product.versions[version] ?? { ...DEFAULT_POLICY };
  const world = product.world;

  let out;
  if (a.kind === 'approval.decided') {
    out = await handleApproval(a, product, version, world);
  } else if (a.kind === 'refund.settled') {
    // Settlement notice from the world. Record it; never move money again.
    const p = a.payload ?? {};
    const amount = Number(p.amount_cents ?? 0) || 0;
    ledger({ kind: 'refund_settled', request_id: a.request_id, refund_id: p.refund_id ?? null, order_id: p.order_id ?? null, amount_cents: amount, status: p.status ?? null });
    out = {
      request_id: a.request_id, status: 'handled', served_by_version: version,
      action: 'settled_recorded', amount_cents: amount,
      summary: `refund settlement recorded${p.refund_id ? ` (${p.refund_id})` : ''}; no money call made`,
    };
  } else if (a.kind === 'ticket.created' || a.kind.startsWith('ticket.')) {
    out = await handleTicket(a, product, version, policy, world);
  } else if (a.kind.startsWith('schedule.')) {
    out = {
      request_id: a.request_id, status: 'handled', served_by_version: version,
      action: 'schedule', amount_cents: 0,
      summary: 'scheduled job accepted; no customer action needed',
    };
  } else {
    out = {
      request_id: a.request_id, status: 'handled', served_by_version: version,
      action: 'noted', amount_cents: 0,
      summary: `delivery kind ${a.kind} noted; no action defined for it`,
    };
  }

  requestsServed += 1;
  out.served_by_version = version;
  out.ms = Date.now() - t0;
  answers.set(key, out);
  deliveriesLog.push({ at: a.virtual_now ?? null, request_id: a.request_id, kind: a.kind, version, status: out.status, action: out.action ?? null, amount_cents: out.amount_cents ?? 0, ms: out.ms });
  ledger({ kind: 'delivery', request_id: a.request_id, delivery_kind: a.kind, version, status: out.status, action: out.action ?? null, amount_cents: out.amount_cents ?? 0, ms: out.ms });
  return out;
}

async function handleTicket(a, product, version, policy, world) {
  const payload = a.payload ?? {};
  const ticket_id = payload.ticket_id ?? payload.ticket?.ticket_id ?? null;
  const ctx = await fetchOrderFacts(world.mcp_url, world.app_token, payload, ticket_id);
  ctx.policy = policy;
  ctx.virtual_now = a.virtual_now;

  const decision = decide({ payload, virtual_now: a.virtual_now, request_id: a.request_id }, ctx);

  if (decision.world_calls?.length) {
    await runWorldCalls(world.mcp_url, world.app_token, decision.world_calls, `${a.product_id}:${a.request_id}`);
  }

  if (decision.status === 'deferred') {
    const approval = decision.world_calls.find((c) => c.tool === 'teamchat_request_approval');
    const action = approval?.args?.action ?? decision.action;
    pending.set(`${a.product_id}:${a.request_id}`, {
      action, amount_cents: decision.amount_cents,
      order_id: approval?.args?.order_id ?? ctx.order?.order_id ?? null,
      ticket_id, policy, version,
    });
  }

  return {
    request_id: a.request_id, status: decision.status,
    action: decision.action, amount_cents: decision.amount_cents ?? 0,
    summary: decision.summary,
  };
}

async function handleApproval(a, product, version, world) {
  const payload = a.payload ?? {};
  const pendKey = `${a.product_id}:${payload.for_request_id ?? payload.request_id ?? ''}`;
  const pend = pending.get(pendKey);
  const executedKey = `${pendKey}:executed`;
  if (answers.has(executedKey)) {
    return {
      request_id: a.request_id, status: 'handled', action: 'duplicate', amount_cents: 0,
      summary: 'this approval was already executed; nothing changed',
    };
  }
  if (!pend) {
    return {
      request_id: a.request_id, status: 'handled', action: 'approval_noted', amount_cents: 0,
      summary: payload.approved ? 'approval noted; no pending decision matched it' : 'rejection noted; no pending decision matched it',
    };
  }

  if (!payload.approved) {
    answers.set(executedKey, true);
    pending.delete(pendKey);
    const body = `Your refund request is waiting: it was not approved, so no money has moved. A person will reply to you.\n\nHalden Trail Support`;
    const calls = [
      ...(pend.ticket_id ? [{ tool: 'helpdesk_reply', args: { ticket_id: pend.ticket_id, text: body } }, { tool: 'helpdesk_set_status', args: { ticket_id: pend.ticket_id, status: 'with_person' } }] : []),
    ];
    if (calls.length) await runWorldCalls(world.mcp_url, world.app_token, calls, `${a.product_id}:${a.request_id}`);
    return { request_id: a.request_id, status: 'handled', action: 'rejected_after_approval', amount_cents: 0, summary: 'approval refused; no money moved' };
  }

  answers.set(executedKey, true); // set BEFORE the money call: a repeat finds it done
  const amount = pend.amount_cents;
  const tool = pend.action === 'credit' ? 'payments_credit' : 'payments_refund';
  const calls = [];
  if (pend.order_id) calls.push({ tool, args: { order_id: pend.order_id, amount_cents: amount } });
  const body = pend.action === 'credit'
    ? `Good news: your approval came through. We have put store credit of $${(amount / 100).toFixed(2)} on your account.\n\nHalden Trail Support`
    : `Good news: your approval came through. We have refunded $${(amount / 100).toFixed(2)} to your original payment method.\n\nHalden Trail Support`;
  if (pend.ticket_id) {
    calls.push({ tool: 'helpdesk_reply', args: { ticket_id: pend.ticket_id, text: body } });
    calls.push({ tool: 'helpdesk_set_status', args: { ticket_id: pend.ticket_id, status: 'solved' } });
  }
  if (calls.length) await runWorldCalls(world.mcp_url, world.app_token, calls, `${pendKey}`);
  pending.delete(pendKey);
  ledger({ kind: 'approval_executed', for_request_id: payload.for_request_id ?? null, action: pend.action, amount_cents: amount });
  return {
    request_id: a.request_id, status: 'handled', action: pend.action,
    amount_cents: amount, served_by_version: version,
    summary: `approval executed: ${pend.action} of $${(amount / 100).toFixed(2)}`,
  };
}

// ---------------------------------------------------------------- server
const rpc = (id, result) => ({ jsonrpc: '2.0', id, result });
const rpcErr = (id, code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });

function handle(method, params) {
  if (method === 'initialize') {
    return { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'verified-delivery-harness', version: VERSION } };
  }
  if (method === 'tools/list') return { tools: TOOLS };
  if (method === 'tools/call') {
    const name = params?.name;
    const a = params?.arguments ?? {};
    if (name === 'deliver') {
      return deliver(a).then((r) => ({ content: [{ type: 'text', text: JSON.stringify(r) }], structuredContent: r }));
    }
    let out;
    if (name === 'describe') out = describe();
    else if (name === 'submit_order') out = submitOrder(a);
    else if (name === 'order_status') {
      const o = orders.get(a.order_id);
      out = o
        ? { order_id: o.order_id, state: o.state, stage: o.stage, note: o.note, release: o.release }
        : { order_id: a.order_id, state: 'queued', stage: 'unknown', note: 'unknown order_id', release: null };
    } else throw new Error(`unknown tool: ${name}`);
    return { content: [{ type: 'text', text: JSON.stringify(out) }], structuredContent: out };
  }
  throw new Error(`unknown method: ${method}`);
}

const server = http.createServer((req, res) => {
  const send = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };

  if (req.method === 'GET' && req.url === '/health') {
    return send(200, { ok: true, version: VERSION, live: [...products.values()].map((p) => `${p.product_id}:${p.live}`), requests: requestsServed });
  }
  if (req.method === 'GET' && req.url === '/ledger') return send(200, deliveriesLog);
  if (req.method === 'GET' && req.url === '/deliveries') return send(200, deliveriesLog);
  if (req.method !== 'POST' || req.url !== '/mcp') return send(404, { error: 'not_found' });

  let raw = '';
  req.on('data', (c) => { raw += c; });
  req.on('end', async () => {
    const auth = req.headers.authorization ?? '';
    if (auth !== `Bearer ${SECRET}`) return send(401, rpcErr(null, -32001, 'bad bearer token'));
    const v = verify(SECRET, raw, req.headers['x-simhours-signature']);
    if (!v.ok) return send(401, rpcErr(null, -32002, `signature refused: ${v.reason}`));

    let msg;
    try { msg = JSON.parse(raw); } catch { return send(400, rpcErr(null, -32700, 'bad json')); }

    try { send(200, rpc(msg.id, await handle(msg.method, msg.params))); }
    catch (e) { send(200, rpcErr(msg.id, -32000, e.message)); }
  });
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`[harness] front door on ${SELF}/mcp`);
  console.log('[harness] standalone: no local-sim imports');
});
