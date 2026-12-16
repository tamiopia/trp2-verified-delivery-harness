// Unit test for harness/facts.mjs: every answer shape we know of or suspect.
//   node tools/facts-test.mjs
import { normalizeTicket, normalizeOrder, unwrap, pick, truthy, cents, isUnavailable, isTransient, isTransientAnswer, isFailure } from '../harness/facts.mjs';

let pass = 0;
let fail = 0;
const eq = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  ok ? (pass += 1) : (fail += 1);
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `\n        got  ${JSON.stringify(got)}\n        want ${JSON.stringify(want)}`}`);
};
const wrap = (data) => ({ ok: true, data, error: null, grade: { composite: 1 } });
const L = (id, name, paid, extra = {}) => ({ line_id: id, sku: `S-${id}`, name, paid, list_price: paid, final_sale: false, refunded: 0, credited: 0, remaining: paid, ...extra });
const SHIP = { line_id: 'SHIP', sku: 'SHIP', name: 'Shipping', paid: 900, list_price: 900, final_sale: false, refunded: 0, credited: 0, remaining: 900 };

console.log('== tickets ==');
const doc = { ticket_id: 'TK-1', ticket: { ticket_id: 'TK-1', customer: 'C-1', order_id: 'HO-1', channel: 'email', status: 'open', text: '', reply_count: 0 }, text: 'My stove is broken.', replies: [], merged_into: null };
for (const [name, raw] of [['documented shape', doc], ['documented shape in { ok, data }', wrap(doc)]]) {
  const t = normalizeTicket(raw);
  eq(`${name}: text is the TOP-LEVEL text`, t.text, 'My stove is broken.');
  eq(`${name}: customer and order id come from the nested ticket`, [t.customer, t.order_id], ['C-1', 'HO-1']);
  eq(`${name}: no merge`, t.merged_into, null);
}
// The real world adds a tool envelope inside data: { status, replayed, response, tool }.
const env = (tool, response) => wrap({ status: 'ok', replayed: false, response, tool });
const realTk = normalizeTicket(env('helpdesk_get_ticket', doc));
eq('real tool envelope: ticket text is found', realTk.text, 'My stove is broken.');
eq('real tool envelope: ticket customer and order id', [realTk.customer, realTk.order_id], ['C-1', 'HO-1']);
eq('flat ticket (practice world)', normalizeTicket({ ticket_id: 'T', text: 'hello', customer: 'C-2', order_id: 'HT-1' }).text, 'hello');
eq('text only in ticket.text', normalizeTicket({ ticket: { text: 'inner' }, text: '' }).text, 'inner');
eq('empty top-level text falls back to ticket.text (not lost to "")', normalizeTicket({ ticket: { text: 'inner' }, text: '' }).text, 'inner');
eq('merged_into at the top level', normalizeTicket({ ticket: { ticket_id: 'T-9' }, text: 'dup', merged_into: 'T-1' }).merged_into, 'T-1');
eq('merged_into inside the ticket', normalizeTicket({ ticket: { merged_into: 'T-1' }, text: 'dup' }).merged_into, 'T-1');
eq('empty order_id means none', normalizeTicket({ ticket: { order_id: '' }, text: 'x' }).order_id, null);
eq('customer as an object', normalizeTicket({ ticket: { customer: { id: 'C-7', email: 'a@b.c' } }, text: 'x' }).customer, 'C-7');
eq('the address on the ticket record is read (R9: an email that matches the order)', normalizeTicket({ ticket: { email: 'jordan.lee@example.net', order_id: '' }, text: 'x' }).email, 'jordan.lee@example.net');
eq('no address on the ticket record', normalizeTicket({ ticket: { order_id: '' }, text: 'x' }).email, null);
eq('garbage answer', normalizeTicket(null).text, '');
eq('an error answer has no text', normalizeTicket({ ok: false, data: null, error: { code: 'not_found' } }).text, '');

console.log('== orders: where the lines are ==');
const flat = { order_id: 'HO-1', customer: 'C-1', email: 'a@x.com', delivered_on: '2026-12-10', gift: false, dispute_open: false, lines: [L('L1', 'Trail Jacket', 18000), SHIP] };
const beside = { order_id: 'HO-1', order: { customer: 'C-1', email: 'a@x.com', delivered_on: '2026-12-10', gift: false, dispute_open: false }, lines: [L('L1', 'Trail Jacket', 18000), SHIP] };
const inside = { order: { order_id: 'HO-1', customer: 'C-1', email: 'a@x.com', delivered_on: '2026-12-10', gift: false, dispute_open: false, lines: [L('L1', 'Trail Jacket', 18000), SHIP] } };
const keyed = { order_id: 'HO-1', customer: 'C-1', delivered_on: '2026-12-10', lines: { L1: { sku: 'S-L1', name: 'Trail Jacket', paid: 18000, remaining: 18000 }, SHIP: { sku: 'SHIP', name: 'Shipping', paid: 900, remaining: 900 } } };
for (const [name, raw] of [['flat', flat], ['lines BESIDE a nested order', beside], ['lines INSIDE a nested order', inside], ['lines keyed by line id', keyed], ['flat in { ok, data }', wrap(flat)], ['beside in { ok, data }', wrap(beside)], ['inside in a real tool envelope', env('payments_get_order', inside)]]) {
  const o = normalizeOrder(raw, 'HO-1');
  eq(`${name}: one returnable line, shipping taken out`, (o.lines ?? []).map((l) => [l.line_id, l.item, l.price_paid_cents]), [['L1', 'Trail Jacket', 18000]]);
  eq(`${name}: shipping fee is the SHIP line`, o.shipping_fee_cents, 900);
  eq(`${name}: delivery date and customer`, [o.delivery_date, o.customer_id], ['2026-12-10', 'C-1']);
}
eq('email is read from the nested order too', normalizeOrder(beside).customer_email, 'a@x.com');

console.log('== orders: money already out ==');
const part = normalizeOrder({ order_id: 'X', lines: [L('L1', 'Tent', 10000, { refunded: 2000, credited: 1000, remaining: 7000 })] }).lines[0];
eq('remaining 7000 of 10000 paid means 3000 already out', [part.price_paid_cents, part.already_refunded_cents], [10000, 3000]);
const noRem = normalizeOrder({ order_id: 'X', lines: [{ line_id: 'L1', name: 'Tent', paid: 10000, refunded: 2000, credited: 1000 }] }).lines[0];
eq('no remaining field: refunded plus credited', noRem.already_refunded_cents, 3000);

console.log('== orders: flags ==');
for (const [v, want] of [[false, false], [true, true], ['false', false], ['no', false], ['None', false], ['yes', true], [null, false], [{ open: false }, false], [{ open: true }, true], [{}, false], [{ status: 'open' }, true]]) {
  eq(`dispute_open ${JSON.stringify(v)} is ${want}`, normalizeOrder({ order_id: 'X', dispute_open: v, lines: [] }).open_dispute, want);
}
eq('gift flag', normalizeOrder({ order_id: 'X', gift: true, lines: [] }).gift, true);
eq('gift as a string "false"', normalizeOrder({ order_id: 'X', gift: 'false', lines: [] }).gift, false);

console.log('== orders: kits and stock ==');
const kit = normalizeOrder({ order_id: 'X', lines: [L('L1', 'Cook Kit', 10000, { kit: [{ sku: 'POT', name: 'pot', list_price: 6000 }, { sku: 'PAN', name: 'pan', list_price: 4000 }] })] }).lines[0];
eq('kit parts with list prices', kit.kit_parts.map((p) => [p.part, p.sku, p.list_price_cents]), [['pot', 'POT', 6000], ['pan', 'PAN', 4000]]);
eq('kit_parts spelling works too', normalizeOrder({ order_id: 'X', lines: [{ line_id: 'L1', name: 'K', paid: 1, kit_parts: [{ part: 'lid', list_price_cents: 5 }] }] }).lines[0].kit_parts[0].list_price_cents, 5);
eq('out_of_stock flag', normalizeOrder({ order_id: 'X', lines: [{ line_id: 'L1', name: 'K', paid: 1, out_of_stock: true }] }).lines[0].in_stock, false);
eq('final sale flag', normalizeOrder({ order_id: 'X', lines: [{ line_id: 'L1', name: 'K', paid: 1, final_sale: true }] }).lines[0].final_sale, true);

console.log('== orders: the practice world ==');
const prac = normalizeOrder({ order: { order_id: 'HT-1', customer_email: 'a@x.com', delivery_date: '2026-12-01', shipping_fee_cents: 900, gift: false, open_dispute: false, lines: [{ item: 'Jacket', price_paid_cents: 18000, final_sale: false, condition: 'unused', already_refunded_cents: 0 }] } });
eq('practice order is unchanged', [prac.order_id, prac.customer_email, prac.delivery_date, prac.shipping_fee_cents, prac.lines[0].item, prac.lines[0].price_paid_cents], ['HT-1', 'a@x.com', '2026-12-01', 900, 'Jacket', 18000]);

console.log('== orders: no lines is visible, not silent ==');
eq('an order without lines has an empty or missing list', (normalizeOrder({ order_id: 'X', order: { customer: 'C' } }).lines ?? []).length, 0);
eq('a non-object is not an order', normalizeOrder('nope'), null);

console.log('== helpers ==');
eq('pick skips empty strings and null', pick('', null, undefined, 'x'), 'x');
eq('pick keeps zero', pick('', 0, 5), 0);
eq('cents: whole number is cents', cents(18000), 18000);
eq('cents: digit string is cents', cents('18000'), 18000);
eq('cents: dollars with a dot', cents('12.50'), 1250);
eq('cents: dollars with a $', cents('$8'), 800);
eq('truthy of the string "0"', truthy('0'), false);
eq('503 in the practice shape', isUnavailable({ error: 'service_unavailable', http_status: 503 }), true);
eq('503 in the real shape', isUnavailable({ ok: false, error: { code: 'service_unavailable', message: 'busy' } }), true);
eq('not_found is not a 503', isUnavailable({ ok: false, error: { code: 'not_found' } }), false);
eq('an answer that says try again is transient', isTransientAnswer({ ok: false, error: { code: 'rate_limited' } }), true);
eq('exceeds_remaining is a refusal, not transient', isTransientAnswer({ ok: false, error: { code: 'exceeds_remaining' } }), false);
eq('HTTP 503 error is transient', isTransient(new Error('tools/call: HTTP 503')), true);
eq('timeout error is transient', isTransient(new Error('The operation was aborted due to timeout')), true);
eq('invalid arguments is not transient', isTransient(new Error('tools/call: invalid arguments')), false);
eq('isFailure of an ok:false answer', isFailure({ ok: false, error: { code: 'x' } }), true);
eq('isFailure of an order with error:null', isFailure({ order_id: 'X', error: null }), false);
eq('unwrap leaves a plain object alone', unwrap({ a: 1 }), { a: 1 });

console.log(`\n  ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
