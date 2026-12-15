// Turns the people's answers (world_ask or ask_person) into policy numbers.
// Any number the answers do not state stays at the published default.

const toCents = (s) => Math.round(Number(String(s).replace(/,/g, '')) * 100);

export function policyFromAnswers(conversations = []) {
  const byPerson = {};
  for (const c of conversations) {
    if (!c || c.error || c.answer == null) continue;
    const text = typeof c.answer === 'string' ? c.answer : JSON.stringify(c.answer);
    const key = String(c.person ?? '').toLowerCase();
    byPerson[key] = `${byPerson[key] ?? ''} ${text}`.trim();
  }
  const all = Object.values(byPerson).join(' ');
  if (!all) return {};

  const out = {};
  const num = (re, text = all) => {
    const m = re.exec(text);
    return m ? Number(m[1]) : null;
  };
  const money = (re, text = all) => {
    const m = re.exec(text);
    return m ? toCents(m[1]) : null;
  };

  // Approval limits, sentence by sentence, so the holiday limit does not
  // overwrite the base limit.
  const finance = byPerson.tomas ?? byPerson.finance ?? all;
  for (const sentence of finance.split(/(?<=[.!?])\s+/)) {
    if (!/\$/.test(sentence)) continue;
    if (!/\b(above|over|limit|waits|needs approval)\b/i.test(sentence)) continue;
    const amount = sentence.match(/\$([\d,]+(?:\.\d{1,2})?)/);
    if (!amount) continue;
    const cents = toCents(amount[1]);
    if (/after the (change|holiday)|holiday policy|drops to|new limit/i.test(sentence)) {
      if (out.holiday_limit_cents == null) out.holiday_limit_cents = cents;
    } else if (out.approval_limit_cents == null) {
      out.approval_limit_cents = cents;
    }
  }

  const fee = money(/label fee is \$([\d,]+(?:\.\d{1,2})?)/i)
    ?? money(/\$([\d,]+(?:\.\d{1,2})?)\s+label fee/i);
  if (fee != null) out.label_fee_cents = fee;

  const baseWindow = num(/within (\d+)\s*days/i);
  if (baseWindow) out.refund_window_days = baseWindow;

  const holidayWindow = num(/(\d+)\s*days for a full refund/i);
  if (holidayWindow) out.holiday_refund_window_days = holidayWindow;

  const lateMax = num(/day\s*\d+\s*(?:-|–|to)\s*(\d+)/i) ?? num(/after day\s*(\d+)/i);
  if (lateMax) out.late_max_days = lateMax;

  const repeat = num(/more than (\d+) returns/i);
  if (repeat) out.handoff_returns_over = repeat;

  const bonus = num(/(\d+)\s*%\s*(?:bonus|store[- ]credit)/i);
  if (bonus != null) out.holiday_credit_bonus_pct = bonus;

  const dates = /Nov(?:ember)?\s+(\d+)\s+(?:to|-|–)\s+Dec(?:ember)?\s+(\d+)/i.exec(all);
  if (dates) {
    out.holiday_from = `11-${String(dates[1]).padStart(2, '0')}`;
    out.holiday_to = `12-${String(dates[2]).padStart(2, '0')}`;
  }

  return out;
}
