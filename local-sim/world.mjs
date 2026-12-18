// Local fake of the Sim Hours world. MCP over HTTP POST /mcp.
// Tokens: factory-token (build time), app-token (live time).
// Money moves only with an idempotency key, and never above the amount
// left on the order line. Helpdesk reads fail with 503 every 3rd call.
import http from 'node:http';
import { ANSWERS, BRIEF, ORDERS, RETURN_COUNTS } from './data.mjs';

const PORT = Number(process.env.WORLD_PORT || 7300);
const TOKENS = { 'factory-token': 'factory', 'app-token': 'app' };
const MAX_QUESTIONS = 60;

const fresh = () => ({
  virtual_now: '2026-12-14T09:00:00Z',
  questions: 0,
  briefed: 0,
  built: false,
  change_live: false,
  release: null,
  change_release: null,
  refunds: [],
  credits: [],
  exchanges: [],
  replacements: [],
  labels: [],
  chat: [],
  approvals: [],
  tickets: new Map(),
  ticket_notes: [],
  money_keys: new Set(),
  helpdesk_calls: 0,
  orders: JSON.parse(JSON.stringify(ORDERS)),
});
let state = fresh();

function remainingFor(order, item) {
  const line = (order.lines ?? []).find((l) => !item || l.item === item) ?? order.lines?.[0];
  if (!line) return null;
  return { line, remaining: Math.max(0, line.price_paid_cents - (line.already_refunded_cents ?? 0)) };
}
function guardMoney(a) {
  const order_id = a?.order_id;
  const amount_cents = (a?.amount_cents ?? a?.amount);
  const idempotency_key = a?.idempotency_key;
  const item = a?.item;
  if (!order_id || typeof amount_cents !== 'number') throw new Error('order_id and amount_cents are required');
  if (!idempotency_key) throw new Error('idempotency_key is required');
  if (idempotency_key && state.money_keys.has(idempotency_key)) return { ok: true, duplicate: true };
  const order = state.orders[order_id];
  if (!order) throw new Error(`unknown order ${order_id}`);
  const hit = remainingFor(order, item);
  if (!hit) throw new Error('order has no lines');
  // A refund can include the shipping fee, so the cap is remaining + shipping.
  const cap = hit.remaining + (order.shipping_fee_cents ?? 0);
  if (amount_cents > cap) throw new Error(`amount ${amount_cents} exceeds remaining paid ${cap}`);
  if (amount_cents < 0) throw new Error('negative amount');
  state.money_keys.add(idempotency_key);
  return { ok: true };
}

const TOOLS = {
  view: { role: 'any', run: () => ({
      virtual_now: state.virtual_now,
      people: ['rosa', 'tomas', 'ivy', 'sam'],
      actions: Object.keys(TOOLS),
      built: state.built, change_live: state.change_live,
    }) },
  world_brief: { role: 'factory', run: () => { state.briefed += 1; return BRIEF; } },
  world_ask: {
    role: 'factory',
    run: ({ person, question }) => {
      if (!person || !question) throw new Error('person and question are required');
      const list = ANSWERS[person];
      if (!list) throw new Error(`unknown person: ${person}`);
      state.questions += 1;
      if (state.questions > MAX_QUESTIONS) throw new Error(`question limit ${MAX_QUESTIONS} reached`);
      const q = String(question).toLowerCase();
      const hit = list.find((a) => a.match.some((m) => q.includes(m))) ?? list[list.length - 1];
      return { person, answer: hit.reply, asked: state.questions };
    },
  },
  world_clock: { role: 'any', run: () => ({ virtual_now: state.virtual_now }) },
  mark_build_complete: {
    role: 'factory',
    run: ({ order_id, release }) => {
      if (!release || !release.version) throw new Error('release.version is required');
      state.built = true; state.release = release;
      return { ok: true, shift: 'open', release };
    },
  },
  report_change_live: {
    role: 'factory',
    run: ({ order_id, version }) => { state.change_live = true; state.change_release = { order_id, version }; return { ok: true }; },
  },
  helpdesk_get_ticket: {
    role: 'app',
    run: ({ ticket_id }) => {
      state.helpdesk_calls += 1;
      if (state.helpdesk_calls % 3 === 0) return { error: 'service_unavailable', http_status: 503, retry: true };
      return state.tickets.get(ticket_id) ?? { error: 'not_found' };
    },
  },
  helpdesk_reply: {
    role: 'app',
    run: ({ ticket_id, text }) => {
      const t = state.tickets.get(ticket_id);
      if (t) t.replies.push(text); else state.tickets.set(ticket_id, { ticket_id, replies: [text] });
      return { ok: true };
    },
  },
  helpdesk_note: {
    role: 'app',
    run: ({ ticket_id, text }) => { state.ticket_notes.push({ ticket_id, text }); return { ok: true }; },
  },
  helpdesk_set_status: {
    role: 'app',
    run: ({ ticket_id, status }) => {
      const t = state.tickets.get(ticket_id);
      if (t) t.status = status; else state.tickets.set(ticket_id, { ticket_id, status, replies: [] });
      return { ok: true };
    },
  },
  helpdesk_customer_returns: {
    role: 'app',
    run: ({ customer, customer_email }) => ({ count: RETURN_COUNTS[customer_email ?? customer] ?? 0 }),
  },
  payments_get_order: {
    role: 'app',
    run: ({ order_id }) => {
      const o = state.orders[order_id];
      if (!o) return { error: 'not_found' };
      // Real-world shape: a nested `order` plus a sibling `lines` array.
      const lines = (o.lines ?? []).map((l, i) => ({
        line_id: l.line_id ?? `L${i + 1}`,
        sku: l.sku ?? l.item ?? null,
        name: l.item ?? l.name ?? null,
        paid: l.price_paid_cents ?? l.paid ?? 0,
        list_price: l.price_paid_cents ?? l.list_price ?? 0,
        final_sale: Boolean(l.final_sale),
        refunded: l.already_refunded_cents ?? 0,
        credited: 0,
        remaining: Math.max(0, (l.price_paid_cents ?? 0) - (l.already_refunded_cents ?? 0)),
        condition: l.condition ?? 'unused',
        in_stock: l.in_stock !== false,
        ...(Array.isArray(l.kit_parts) && l.kit_parts.length ? { kit_parts: l.kit_parts, kit: l.kit_parts.map((p) => ({ sku: p.part, name: p.part, list_price: p.list_price_cents })) } : {}),
      }));
      if ((o.shipping_fee_cents ?? 0) > 0) {
        lines.push({ line_id: 'SHIP', sku: 'SHIP', name: 'Shipping', paid: o.shipping_fee_cents, list_price: o.shipping_fee_cents, final_sale: false, refunded: 0, credited: 0, remaining: o.shipping_fee_cents });
      }
      return {
        order_id: o.order_id ?? order_id,
        order: {
          customer: null,
          email: o.customer_email ?? null,
          delivered_on: o.delivery_date ?? null,
          gift: Boolean(o.gift),
          dispute_open: Boolean(o.open_dispute),
        },
        lines,
      };
    },
  },
  payments_find_orders: {
    role: 'app',
    run: ({ customer_email }) => ({ orders: Object.values(state.orders).filter((o) => o.customer_email === customer_email) }),
  },
  payments_refund: {
    role: 'app',
    run: (a) => {
      const g = guardMoney(a);
      if (g.duplicate) return { ...g, refund_id: `RF-dup-${a.idempotency_key}` };
      const amount = (a.amount_cents ?? a.amount);
      state.refunds.push(a);
      return { ok: true, refund_id: `RF-${state.refunds.length}`, amount_cents: amount, amount };
    },
  },
  payments_credit: {
    role: 'app',
    run: (a) => {
      const g = guardMoney(a);
      if (g.duplicate) return { ...g, credit_id: `CR-dup-${a.idempotency_key}` };
      const amount = (a.amount_cents ?? a.amount);
      state.credits.push(a);
      return { ok: true, credit_id: `CR-${state.credits.length}`, amount_cents: amount, amount };
    },
  },
  payments_exchange: {
    role: 'app',
    run: (a) => {
      if (!a.idempotency_key) throw new Error('idempotency_key is required');
      if (state.money_keys.has(a.idempotency_key)) return { ok: true, duplicate: true };
      state.money_keys.add(a.idempotency_key);
      state.exchanges.push(a);
      return { ok: true };
    },
  },
  payments_replacement: {
    role: 'app',
    run: (a) => {
      if (!a.idempotency_key) throw new Error('idempotency_key is required');
      if (state.money_keys.has(a.idempotency_key)) return { ok: true, duplicate: true };
      state.money_keys.add(a.idempotency_key);
      state.replacements.push(a);
      return { ok: true, in_stock: true };
    },
  },
  payments_label: {
    role: 'app',
    run: (a) => {
      if (!a.idempotency_key) throw new Error('idempotency_key is required');
      if (state.money_keys.has(a.idempotency_key)) return { ok: true, duplicate: true };
      state.money_keys.add(a.idempotency_key);
      state.labels.push(a);
      return { ok: true };
    },
  },
  teamchat_request_approval: {
    role: 'app',
    run: (a) => {
      const id = `APR-${state.approvals.length + 1}`;
      state.approvals.push({ id, ...a });
      return { ok: true, approval_id: id };
    },
  },
  teamchat_post: {
    role: 'app',
    run: (a) => { state.chat.push(a); return { ok: true }; },
  },
  chat_post: { role: 'app', run: (a) => { state.chat.push(a); return { ok: true }; } },
  chat_read: { role: 'app', run: ({ channel }) => ({ messages: state.chat.filter((m) => m.channel === channel) }) },
  practice_reset: { role: 'factory', run: () => { state = fresh(); return { ok: true }; } },
};

const rpc = (id, result) => ({ jsonrpc: '2.0', id, result });
const rpcErr = (id, code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });

const server = http.createServer((req, res) => {
  const send = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
  if (req.method === 'GET' && req.url === '/state') return send(200, { ...state, money_keys: [...state.money_keys], tickets: [...state.tickets.values()] });
  if (req.method === 'GET' && req.url === '/tools') return send(200, Object.keys(TOOLS).map((name) => ({ name, role: TOOLS[name].role })));
  if (req.method !== 'POST' || req.url !== '/mcp') return send(404, { error: 'not_found' });

  let raw = '';
  req.on('data', (c) => { raw += c; });
  req.on('end', () => {
    const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    const role = TOKENS[token];
    if (!role) return send(401, rpcErr(null, -32001, 'bad world token'));
    let msg;
    try { msg = JSON.parse(raw); } catch { return send(400, rpcErr(null, -32700, 'bad json')); }

    const runOne = (m) => {
      try {
        if (m.method === 'initialize') return rpc(m.id, { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'halden-practice-world', version: '1.0.0' } });
        if (m.method === 'tools/list') return rpc(m.id, { tools: Object.keys(TOOLS).map((name) => ({ name, description: `${name} (role: ${TOOLS[name].role})`, inputSchema: { type: 'object', properties: {} } })) });
        if (m.method === 'tools/call') {
          const name = m.params?.name;
          const tool = TOOLS[name];
          if (!tool) throw new Error(`unknown tool: ${name}`);
          if (tool.role !== 'any' && tool.role !== role) throw new Error(`token role ${role} cannot call ${name}`);
          const out = tool.run(m.params.arguments ?? {});
          return rpc(m.id, { content: [{ type: 'text', text: JSON.stringify(out) }], structuredContent: out });
        }
        throw new Error(`unknown method: ${m.method}`);
      } catch (e) { return rpcErr(m.id, -32000, e.message); }
    };
    if (Array.isArray(msg)) return send(200, msg.map(runOne));
    send(200, runOne(msg));
  });
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`[world] practice Sim Hours world on http://127.0.0.1:${PORT}/mcp`);
  console.log('[world] factory-token / app-token. Real rules R1-R12. $8 label, $250 then $150 limit.');
});
