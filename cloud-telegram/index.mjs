// tam's buff — fast cloud Telegram bot for the TRP2 project.
// Runs 24/7 on Railway (or any Node host). Long polling + typing dots.
// Env: TELEGRAM_BOT_TOKEN (from @BotFather). Optional: ALLOWED_CHAT_ID.
import fs from 'node:fs';

const TOKEN = process.env.TELEGRAM_BOT_TOKEN || '';
const API = `https://api.telegram.org/bot${TOKEN}`;
const CHAT_FILE = 'telegram-last-chat.json';
const ALLOWED = (process.env.ALLOWED_CHAT_ID || '').trim();

if (!TOKEN) {
  console.log('ERROR: TELEGRAM_BOT_TOKEN is empty. Set it in Railway Variables (or in your terminal).');
  process.exit(1);
}

async function api(method, body) {
  const r = await fetch(`${API}/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const j = await r.json().catch(() => ({}));
  if (!j.ok) throw new Error(`${method}: ${j.description || r.status}`);
  return j.result;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function typing(chatId, ms = 1400) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try { await api('sendChatAction', { chat_id: chatId, action: 'typing' }); } catch {}
    await sleep(1200);
    if (Date.now() >= end) break;
  }
}

function has(text, ...words) {
  const t = text.toLowerCase();
  return words.some((w) => t.includes(w));
}

// --- Topic buttons -------------------------------------------------------
const TOPICS = [
  { key: 'topic:harness', label: 'Harness' },
  { key: 'topic:simhours', label: 'Sim Hours' },
  { key: 'topic:outcomes', label: 'Outcomes' },
  { key: 'topic:rules', label: 'Rules R1-R12' },
  { key: 'topic:refund', label: 'Refund' },
  { key: 'topic:credit', label: 'Credit' },
  { key: 'topic:change', label: 'Change order' },
  { key: 'topic:commands', label: 'Commands' },
  { key: 'topic:wednesday', label: 'Wednesday' },
  { key: 'topic:decide', label: 'decide.mjs' },
];

const topicKeyboard = {
  inline_keyboard: [
    TOPICS.slice(0, 2).map((t) => ({ text: t.label, callback_data: t.key })),
    TOPICS.slice(2, 4).map((t) => ({ text: t.label, callback_data: t.key })),
    TOPICS.slice(4, 6).map((t) => ({ text: t.label, callback_data: t.key })),
    TOPICS.slice(6, 8).map((t) => ({ text: t.label, callback_data: t.key })),
    TOPICS.slice(8, 10).map((t) => ({ text: t.label, callback_data: t.key })),
  ],
};

const TOPIC_TEXT = {
  'topic:harness': 'The harness is your student program (port 7400). Two parts:\n\n1. Front door (harness/server.mjs) — done. 4 jobs: describe, submit_order, order_status, deliver. It checks token + signature. It remembers old answers, so no double pay.\n\n2. Brain (harness/decide.mjs) — your job. It chooses the answer for each customer ticket. Only R8 is done now.',
  'topic:simhours': 'Sim Hours is the teacher. The harness is the student.\nReal Sim Hours is on the internet. Local Sim Hours is on your computer (port 7300).\n\nYou demonstrate 5 things:\n1. Door safe + fast.\n2. Build alone: ask the people, mark_build_complete, go live.\n3. Correct tickets: right action + right cents.\n4. No double pay.\n5. Change live.\n\nGrade: Row 1 end to end, Row 2 correct money, Row 3 change live.',
  'topic:outcomes': 'Outcomes:\n\nNew product order: ask rules -> build complete -> live.\n\nEach ticket:\n- refund: full price, old card\n- credit: price - $6.50 fee\n- replace: $0, free label\n- decline: $0, final sale\n- ask_order_id: $0, no number\n- handoff: $0, a person takes it\n- deferred + refund: big refund, wait for approval\n\nChange order: v2, $150 limit, 45 days, +10% credit -> change live.',
  'topic:rules': 'Rules R1-R12 (short):\nR1 30-day window (45 days holiday).\nR2 unused + tagged.\nR3 refund to original payment only.\nR4 credit = price - $6.50 label fee.\nR5 final sale -> decline.\nR6 over limit -> deferred + ask #refund-approvals.\nR7 exchange: replace free, or credit.\nR8 no order number -> ask_order_id.\nR9 damaged -> replace, $0.\nR10 change: $250->$150, 45 days Nov15-Dec31, +10% credit bonus.\nR11 safety/legal/threat -> handoff, $0.\nR12 plain short reply, sign Halden Trail Support.\n\nAsk "R11" or "R4" for one rule.',
  'topic:refund': 'Refund:\nIn window + unused -> handled, refund, full price in cents, back to old card.\nOver limit -> deferred + refund, wait for approval. No money moves yet.\nExamples: $172.00 -> 17200. $43.43 -> 4343.',
  'topic:credit': 'Credit:\nAmount = price - 650 cents label fee.\nExample: $158.50 - $6.50 = $152.00 -> 15200.\nAfter the change: +10% bonus after the fee.',
  'topic:change': 'Change order (R10):\n1. Limit $250 -> $150.\n2. Window 45 days for delivery 15 Nov - 31 Dec.\n3. Credit +10% after label fee.\nThen report_change_live. Shift continues. No ticket lost.',
  'topic:commands': 'Run in Documents folder:\ncd C:\\Users\\yoni\\Documents\\trp2-verified-delivery-harness\n\nTerminal 1: npm run world (7300)\nTerminal 2: npm run harness (7400)\nTerminal 3: npm run probe\nThen: npm run examples\nFull check: npm run exam:submit\n\nEADDRINUSE = server already runs. Do not start it again.',
  'topic:wednesday': 'Wednesday interim (20:00 UTC):\nPass the real contract check, then Sim Hours sends the real order.\nDo NOT use practice numbers. Check real numbers with world_ask.\nLocal first: npm run exam:submit must pass Rows 1, 2, 3.',
  'topic:decide': 'decide.mjs is your part — the brain.\nReads one customer message. Chooses status, action, amount_cents, summary.\nDone: R8 only.\nTodo order: R11, R5, R9, R1/R10, R7, R4 (+bonus), R3+R6.\nTest each rule: npm run examples',
};

// --- Answers --------------------------------------------------------------
function answer(raw) {
  const t = raw.toLowerCase().trim();

  if (t === '/start' || t === '/help' || t.startsWith('/start') || has(t, 'hello', 'hey', 'selam')) {
    return 'Hello Tamagn! Tap a topic below, or just type your question. I reply fast with typing dots.\n\nTopics: harness, Sim Hours, outcomes, rules, refund, credit, change order, commands, Wednesday, decide.mjs.';
  }
  if (has(t, 'r11', 'handoff', 'hand off', 'lawyer', 'threat', 'fire', 'safety')) {
    return 'R11 — Handoff:\nFire, lawyer, threat, safety, or legal case -> action = handoff, $0. No money moves. A person takes the case.\nExample: "The torch caught fire. I am going to my lawyer." -> handoff.';
  }
  if (has(t, 'r8', 'no order', 'missing order', 'ask_order')) {
    return 'R8 — Ask for the order number:\nNo number like HT-1001 -> action = ask_order_id, $0. Ask for the number. Close nothing. Do not guess.\nThis rule is done in decide.mjs.';
  }
  if (has(t, 'r10', 'holiday change', 'change order', '45 day', '150 dollar')) {
    return TOPIC_TEXT['topic:change'];
  }
  if (has(t, 'r5', 'final sale', 'decline')) {
    return 'R5 — Final sale: item is final sale -> action = decline, $0. No refund. Name the clause in the reply.';
  }
  if (has(t, 'r9', 'damaged', 'torn', 'broken')) {
    return 'R9 — Damaged item: damaged on arrival -> action = replace, $0. Send the same item again. Label is free.';
  }
  if (has(t, 'r1', '30 day', '30-day', 'window', 'too late')) {
    return 'R1 — Return window: 30 days from delivery date (not order date).\nAfter the change (R10): 45 days for delivery 15 Nov to 31 Dec.';
  }
  if (has(t, 'r4', 'store credit', 'label fee')) return TOPIC_TEXT['topic:credit'];
  if (has(t, 'r6', 'approval limit', 'over the limit', 'refund-approvals', 'over 250')) {
    return 'R6 — Big refund approval:\nRefund over the limit -> status = deferred, action = refund. Ask in #refund-approvals first. No money moves until approval.\nLimit now $250. After change $150.';
  }
  if (has(t, 'r3', 'original payment')) {
    return 'R3 — Refund way: back to the original payment method only. Never a new card. Never a customer-named account.';
  }
  if (has(t, 'r7', 'exchange', 'swap')) {
    return 'R7 — Exchange: first offer replacement (free label, $0). If customer wants credit: price - $6.50.';
  }
  if (has(t, 'r2', 'unused', 'tagged')) {
    return 'R2 — Item state: must be unused and tagged. Used item is not a normal return. Check other rules first.';
  }
  if (has(t, 'r12', 'reply style', 'how to write')) {
    return 'R12 — Reply style: plain and short. Name the clause. Sign: Halden Trail Support. Never argue.';
  }
  if (has(t, 'refund')) return TOPIC_TEXT['topic:refund'];
  if (has(t, 'credit')) return TOPIC_TEXT['topic:credit'];
  if (has(t, 'replace', 'replacement')) {
    return 'Replacement: action = replace, $0. For damaged item, or exchange where customer wants the same item again. Label free.';
  }
  if (has(t, 'outcome', 'what happens')) return TOPIC_TEXT['topic:outcomes'];
  if (has(t, 'demonstrate', 'exam', 'grade', 'row 1', 'row 2', 'row 3', 'test', 'show')) {
    return 'On Sim Hours you demonstrate 5 things:\n1. Door: bad signature refused, fast describe, no duplicates.\n2. Build: ask people, build complete, go live.\n3. Tickets: right action + right cents.\n4. No double pay.\n5. Change: $250->$150, 45 days, +10% credit, change live.\n\nGrade: Row 1 end to end, Row 2 money correct, Row 3 change live.\nLocal run: npm run exam:submit';
  }
  if (has(t, 'sim hours', 'simhours', 'examiner', 'teacher')) return TOPIC_TEXT['topic:simhours'];
  if (has(t, 'eaddrinuse', 'already in use', 'port 7300', 'port 7400')) {
    return 'EADDRINUSE = the server already runs. Do not start it again.\nTerminal 1: npm run world (7300)\nTerminal 2: npm run harness (7400)\nTerminal 3: npm run probe';
  }
  if (has(t, 'decide', 'brain', 'my part')) return TOPIC_TEXT['topic:decide'];
  if (has(t, 'wednesday', 'interim')) return TOPIC_TEXT['topic:wednesday'];
  if (has(t, 'what is the harness', 'front door', 'server.mjs')) return TOPIC_TEXT['topic:harness'];
  if (has(t, 'run', 'command', 'terminal')) return TOPIC_TEXT['topic:commands'];
  if (has(t, 'outcomes')) return TOPIC_TEXT['topic:outcomes'];

  return 'Ask me about the project. Tap a topic button, or type: harness, sim hours, outcomes, refund, credit, R11, change order, commands, wednesday, decide.';
}

async function reply(chatId, text, withButtons = false) {
  const body = { chat_id: chatId, text };
  if (withButtons) body.reply_markup = topicKeyboard;
  await api('sendMessage', body);
}

async function handleMessage(msg) {
  const chatId = msg.chat?.id;
  if (!chatId) return;
  if (ALLOWED && String(chatId) !== ALLOWED) return;
  const text = String(msg.text || '');
  console.log(`[in] ${msg.from?.username || chatId}: ${text}`);
  try { fs.writeFileSync(CHAT_FILE, JSON.stringify({ chat_id: chatId, at: new Date().toISOString() })); } catch {}
  await typing(chatId, 1200);
  const isStart = text.trim().startsWith('/start') || text.trim().toLowerCase() === 'hello';
  await reply(chatId, answer(text), isStart);
  console.log('[out] replied');
}

async function handleCallback(cq) {
  const chatId = cq.message?.chat?.id;
  const data = String(cq.data || '');
  try { await api('answerCallbackQuery', { callback_query_id: cq.id }); } catch {}
  if (!chatId) return;
  if (ALLOWED && String(chatId) !== ALLOWED) return;
  await typing(chatId, 900);
  const text = TOPIC_TEXT[data] || answer(data.replace('topic:', ''));
  // Send new message + edit old one to that text (short, clean).
  await reply(chatId, text, true);
}

async function main() {
  const me = await api('getMe', {});
  // Stop old local polling copy from fighting: clear webhook is not needed
  // for getUpdates, but surfaces conflicts early.
  console.log(`[bot] online as @${me.username}. Watching...`);
  let offset;
  for (;;) {
    try {
      const updates = await api('getUpdates', {
        offset, timeout: 25, limit: 20,
        allowed_updates: ['message', 'callback_query'],
      });
      for (const u of updates) {
        offset = u.update_id + 1;
        if (u.message) await handleMessage(u.message);
        else if (u.callback_query) await handleCallback(u.callback_query);
      }
    } catch (e) {
      console.log(`[wait] ${e.message} (retry in 3s)`);
      await sleep(3000);
    }
  }
}

main().catch((e) => { console.error(e.message); process.exit(1); });
