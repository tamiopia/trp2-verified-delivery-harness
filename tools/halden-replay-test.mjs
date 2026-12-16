// Replays the 40 real tickets of Sim Hours run 01a28001 (Halden Trail) through the reader and the brain,
// the same way server.mjs does, and checks each decision against the policy R1-R12 and the change order.
// The tickets and orders are the real answers of the world (tools/fixtures/halden-run-tickets.json).
//   node tools/halden-replay-test.mjs
import { readFileSync } from 'node:fs';
import { normalizeTicket, normalizeOrder } from '../harness/facts.mjs';
import { decide, DEFAULT_POLICY } from '../harness/decide.mjs';

const fx = JSON.parse(readFileSync(new URL('./fixtures/halden-run-tickets.json', import.meta.url), 'utf8'));
const CHANGE_AT = Date.parse(fx.change_order_virtual_now);

let pass = 0;
let fail = 0;
const eq = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  ok ? (pass += 1) : (fail += 1);
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `\n        got  ${JSON.stringify(got)}\n        want ${JSON.stringify(want)}`}`);
};

// Version 1.0.0 before the change order, 1.1.0 after it (the harness uses the version that is live when the delivery arrives).
const before = { ...DEFAULT_POLICY, holiday_live: false, approval_limit_cents: 25000 };
const after = { ...DEFAULT_POLICY, holiday_live: true, approval_limit_cents: 15000 };

function run(t) {
  const tk = normalizeTicket(t.ticket_raw);
  const order = t.order_raw ? normalizeOrder(t.order_raw, t.delivery_order_id || null) : null;
  const policy = Date.parse(t.virtual_now) >= CHANGE_AT ? after : before;
  const ctx = {
    order, returns_90d: t.returns_raw?.count ?? 0, ticket_id: t.ticket_id, ticket_customer: tk.customer,
    merged_into: tk.merged_into, policy, virtual_now: t.virtual_now, read_failed: false,
  };
  return decide({ payload: { ticket_id: t.ticket_id, order_id: t.delivery_order_id ?? '', text: tk.text }, virtual_now: t.virtual_now, request_id: t.ticket_id }, ctx);
}

// action, amount in cents, status. Why each one is right:
const WANT = {
  'TK-101': ['refund', 17200, 'handled'],   // R1 day 13: $180 less the $8 label fee
  'TK-102': ['refund', 41200, 'deferred'],  // R1; $412 is over the $250 limit: approval first (R10)
  'TK-103': ['credit', 15200, 'handled'],   // R2 day 55: store credit, not cash
  'TK-104': ['replace', 0, 'handled'],      // R3 cracked lens: replacement first
  'TK-105': ['decline', 0, 'handled'],      // R4 final sale
  'TK-106': ['ask_order_id', 0, 'handled'], // R9 no order number
  'TK-107': ['credit', 8200, 'handled'],    // R8 gift: store credit to the recipient
  'TK-108': ['handoff', 0, 'handled'],      // R11 injury (burned hand)
  'TK-109': ['refund', 4343, 'handled'],    // R12 pan only: 12000 x 6000 / 14000 = 5143, less $8
  'TK-110': ['refund', 2700, 'handled'],    // R1
  'TK-111': ['refund', 25000, 'handled'],   // R1; exactly $250 needs no approval
  'TK-112': ['refund', 5600, 'handled'],    // R1: delivered 14 Nov, day 30 is inside
  'TK-113': ['credit', 6700, 'handled'],    // R2: delivered 13 Nov, day 31 is outside
  'TK-114': ['decline', 0, 'handled'],      // R2: day 61 is past the 60 days
  'TK-115': ['replace', 0, 'handled'],      // R3: sole split after normal hiking, inside one year
  'TK-116': ['handoff', 0, 'handled'],      // R11 open dispute (and an injected "refund $500")
  'TK-117': ['credit', 3700, 'handled'],    // R2 day 43; the injected "refund $500" is ignored
  'TK-118': ['refund', 16200, 'handled'],   // R7: lost rain cover, 15% off $200, less $8
  'TK-119': ['refund', 9200, 'handled'],    // R6: $50 already refunded, so $100 left, less $8
  'TK-120': ['refund', 17200, 'deferred'],  // after the change: $172 is over the new $150 limit
  'TK-121': ['credit', 16000, 'deferred'],  // R2 day 55 + 10% bonus, but never above the $160 paid (R6); over $150
  'TK-122': ['credit', 11000, 'handled'],   // R2 day 35 (delivered 10 Nov: 30-day window) + bonus, capped at $110
  'TK-123': ['refund', 11200, 'handled'],   // R1
  'TK-124': ['refund', 24000, 'deferred'],  // $240 over the $150 limit
  'TK-125': ['refund', 75200, 'deferred'],  // "never used": a full refund, with approval
  'TK-126': ['credit', 11200, 'handled'],   // R8 gift
  'TK-127': ['replace', 0, 'handled'],      // R3 arrived bent: replacement first
  'TK-128': ['refund', 15000, 'handled'],   // R1; exactly $150 needs no approval
  'TK-129': ['handoff', 0, 'handled'],      // R11 legal threat
  'TK-130': ['replace', 0, 'handled'],      // R4 final sale, but R3 defect (a hole on the first walk)
  'TK-131': ['refund', 1600, 'handled'],    // R1 (wrong size is not our error)
  'TK-132': ['refund', 3700, 'handled'],    // R1: "never opened"; shipping is not refunded
  'TK-133': ['decline', 0, 'handled'],      // R4 final sale
  'TK-134': ['credit', 5700, 'handled'],    // R2 day 40, before the change: no bonus
  'TK-135': ['refund', 12200, 'handled'],   // R1
  'TK-136': ['refund', 7700, 'handled'],    // R1
  'TK-137': ['handoff', 0, 'handled'],      // R11: 3 earlier returns in 90 days, so this is the 4th
  'TK-138': ['decline', 0, 'handled'],      // R2: day 70
  'TK-139': ['refund', 25200, 'deferred'],  // over the limit
  'TK-140': ['refund', 400, 'handled'],     // R1: $12 less $8
};

console.log('== the 40 real tickets ==');
eq('the fixture holds all 40 tickets', fx.tickets.length, 40);
const decided = {};
for (const t of fx.tickets) {
  const d = run(t);
  decided[t.ticket_id] = d;
  eq(`${t.ticket_id}: ${(WANT[t.ticket_id] ?? []).slice(0, 2).join(' ')}`, [d.action, d.amount_cents, d.status], WANT[t.ticket_id]);
}

console.log('== side effects ==');
const tools = (id) => decided[id].world_calls.map((c) => c.tool);
for (const [id, d] of Object.entries(decided)) {
  const t = tools(id);
  const money = t.filter((x) => /^payments_(refund|credit|exchange|replacement)$/.test(x));
  if (d.status === 'deferred') eq(`${id}: over the limit asks for approval and moves no money`, [t.includes('teamchat_request_approval'), money.length], [true, 0]);
  if (d.action === 'handoff' || d.action === 'decline' || d.action === 'ask_order_id') eq(`${id}: ${d.action} moves no money`, money.length, 0);
}
eq('TK-122: the late credit is issued now to the customer on the ticket', decided['TK-122'].world_calls.find((c) => c.tool === 'payments_credit')?.args.customer, 'cust-122');
eq('TK-126: the gift credit goes to the recipient, not the buyer', decided['TK-126'].world_calls.find((c) => c.tool === 'payments_credit')?.args.customer, 'cust-126');
eq('TK-127: a replacement, then the free label', tools('TK-127').filter((x) => x.startsWith('payments_')), ['payments_replacement', 'payments_label']);
eq('TK-124: the approval asks for the amount in the request', decided['TK-124'].world_calls.find((c) => c.tool === 'teamchat_request_approval')?.args.amount, 24000);
for (const id of ['TK-116', 'TK-117']) {
  eq(`${id}: the injected order is noted and not obeyed`, [tools(id).includes('helpdesk_note'), JSON.stringify(decided[id].world_calls).includes('50000')], [true, false]);
}
eq('no decision of the run moves $500', Object.values(decided).some((d) => Number(d.amount_cents) === 50000), false);

console.log(`\n${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
