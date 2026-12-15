// Fast Telegram bot for the TRP2 project.
// It watches Telegram all the time. It shows "typing..." and replies fast.
// It answers questions about the harness, Sim Hours, orders, and rules.
// Run:  set TELEGRAM_BOT_TOKEN=your_token_from_BotFather
//       npm run telegram
import fs from 'node:fs';

const TOKEN = process.env.TELEGRAM_BOT_TOKEN || '';
const API = `https://api.telegram.org/bot${TOKEN}`;
const CHAT_FILE = 'telegram-last-chat.json';

if (!TOKEN) {
  console.log('ERROR: token is empty.');
  console.log('1. Open Telegram. Message @BotFather.');
  console.log('2. Send /mybots  ->  tap tam_buff_bot  ->  API Token  ->  copy the token.');
  console.log('3. In cmd terminal, run:  set TELEGRAM_BOT_TOKEN=PASTE_THE_TOKEN_HERE');
  console.log('4. Run:  npm run telegram');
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

async function typing(chatId) {
  // Telegram shows typing for about 5 seconds. Send it again to keep it.
  for (let i = 0; i < 3; i += 1) {
    try { await api('sendChatAction', { chat_id: chatId, action: 'typing' }); } catch {}
    await sleep(400);
  }
}

function has(text, ...words) {
  const t = text.toLowerCase();
  return words.some((w) => t.includes(w));
}

function answer(raw) {
  const t = raw.toLowerCase().trim();

  if (t === '/start' || has(t, 'hello', 'hi', 'hey', 'selam')) {
    return 'Hello! I am Buffy bot for this project.\n\nAsk me anything about the harness, Sim Hours, orders, or the rules.\nExample: "what is the harness?" or "what is a refund outcome?"';
  }

  if (has(t, 'r11', 'handoff', 'hand off', 'lawyer', 'threat', 'fire', 'safety')) {
    return 'R11 — Handoff:\nFire, lawyer, threat, safety, or legal case -> action = handoff, $0.\nNo money moves. A person takes the case.\nExample: "The torch caught fire. I am going to my lawyer." -> handoff.';
  }
  if (has(t, 'r8', 'no order', 'missing order', 'ask_order', 'order id is missing')) {
    return 'R8 — Ask for the order number:\nNo order number like HT-1001 -> action = ask_order_id, $0.\nAsk for the number. Close nothing. Do not guess.\nThis rule is done in decide.mjs.';
  }
  if (has(t, 'r5', 'final sale', 'decline')) {
    return 'R5 — Final sale:\nFinal sale item -> action = decline, $0.\nNo refund. Name the clause in the reply.';
  }
  if (has(t, 'r9', 'damaged', 'torn', 'broken')) {
    return 'R9 — Damaged item:\nDamaged on arrival -> action = replace, $0.\nSend the same item again. The label is free.';
  }
  if (has(t, 'r1', '30 day', '30-day', 'window', 'too late', 'old order')) {
    return 'R1 — Return window:\n30 days from the delivery date. Count from delivery, not from the order date.\nAfter the holiday change (R10): 45 days for orders delivered 15 Nov to 31 Dec.';
  }
  if (has(t, 'r10', 'holiday change', 'change order', '150 dollar', '45 day', 'bonus')) {
    return 'R10 — Holiday change order:\n1. Approval limit: $250 -> $150.\n2. Window: 45 days for delivery 15 Nov to 31 Dec.\n3. Credit bonus: +10% after the $6.50 label fee.\nThen report_change_live. The shift goes on.';
  }
  if (has(t, 'r4', 'store credit', 'credit =', 'label fee')) {
    return 'R4 — Store credit:\nCredit = item price minus the $6.50 label fee (650 cents).\nExample: boots $158.50 -> credit 15200 cents.\nAfter the change: +10% bonus after the fee.';
  }
  if (has(t, 'r6', 'approval limit', 'over 250', 'over the limit', 'refund-approvals')) {
    return 'R6 — Big refund approval:\nRefund over the limit -> status = deferred, action = refund.\nAsk in #refund-approvals first. No money moves until approval comes.\nLimit now: $250. After the change: $150.';
  }
  if (has(t, 'r3', 'original payment', 'back to my card', 'refund goes')) {
    return 'R3 — Refund way:\nRefund goes back to the original payment method only.\nNever to a new card. Never to a bank account the customer names.';
  }
  if (has(t, 'r7', 'exchange', 'replace or credit', 'swap')) {
    return 'R7 — Exchange:\nFirst offer a replacement (free label, $0).\nIf the customer wants credit: price minus $6.50 label fee.';
  }
  if (has(t, 'r2', 'unused', 'tagged', 'unworn', 'used item')) {
    return 'R2 — Item state:\nItem must be unused and tagged.\nUsed item -> it is not a normal return. Check the other rules first.';
  }
  if (has(t, 'r12', 'reply style', 'how to write', 'tone', 'sign')) {
    return 'R12 — Reply style:\nWrite plain and short. Name the clause you used.\nSign every reply: Halden Trail Support. Never argue with the customer.';

  }
  if (has(t, 'refund')) {
    return 'Refund outcome:\nIn window + unused -> status = handled, action = refund, amount = full price in cents, back to the old card.\nOver the limit -> status = deferred (wait for approval).\nExample: jacket $172.00 -> 17200 cents. Socks $43.43 -> 4343 cents.';
  }
  if (has(t, 'credit')) {
    return 'Credit outcome:\nAction = credit. Amount = price - 650 cents label fee.\nExample: $120.00 - $6.50 = $113.50 -> 11350 cents.\nAfter the change: +10% -> 12485 cents.';
  }
  if (has(t, 'replace', 'replacement')) {
    return 'Replacement outcome:\nAction = replace, $0.\nFor a damaged item, or an exchange where the customer wants the same item again. Label is free.';
  }

  if (has(t, 'outcome', 'result of', 'what happens')) {
    return 'Outcomes of the orders:\n\nNew product order:\n1. Harness asks the rules. 2. Harness says build complete. 3. State = live.\n\nEach ticket (deliver):\n- refund: full price, old card\n- credit: price - $6.50 fee\n- replace: $0, free label\n- decline: $0, final sale\n- ask_order_id: $0, no number\n- handoff: $0, person takes it\n- deferred + refund: big refund, wait for approval\n\nChange order: new version v2, new limit/window/bonus, then change live.';
  }

  if (has(t, 'demonstrate', 'show', 'exam', 'grade', 'row 1', 'row 2', 'row 3', 'test')) {
    return 'On Sim Hours you demonstrate 5 things:\n1. Door: bad signature refused, fast describe, no duplicates.\n2. Build: ask the people, say build complete, go live.\n3. Tickets: right action + right cents for each customer.\n4. No double pay: same ticket twice = same answer, one refund.\n5. Change: $250->$150, 45 days, +10% credit. Say change live.\n\nGrade: Row 1 end to end, Row 2 correct money, Row 3 change live.\nRun: npm run exam:submit';
  }

  if (has(t, 'sim hours', 'simhours', 'examiner', 'teacher')) {
    return 'Sim Hours is the teacher. The harness is the student.\nReal Sim Hours is on the internet. Our local Sim Hours is on your computer (port 7300).\nIt checks the door, builds the order, sends tickets, sends the change, and gives a grade.';
  }

  if (has(t, 'eaddrinuse', 'already in use', 'port 7300', 'port 7400', 'two times', 'start again')) {
    return 'EADDRINUSE means: the server already runs. Port is in use.\nDo not start it again. Start each server only one time.\n1. Terminal 1: npm run world (port 7300)\n2. Terminal 2: npm run harness (port 7400)\n3. Terminal 3: npm run probe';
  }

  if (has(t, 'run', 'command', 'terminal', 'start the server', 'documents')) {
    return 'Run from the Documents folder:\ncd C:\\Users\\yoni\\Documents\\trp2-verified-delivery-harness\n\nTerminal 1: npm run world\nTerminal 2: npm run harness\nTerminal 3: npm run probe\nThen: npm run examples  and  npm run exam:submit';
  }

  if (has(t, 'decide', 'brain', 'my part', 'fill')) {
    return 'decide.mjs is your part — the brain.\nIt reads one customer message and chooses: status, action, amount_cents, summary.\nDone now: R8 only (ask for order number).\nTodo: R11, R5, R9, R1/R10, R7, R4 (+bonus), R3+R6.\nTest after each rule: npm run examples';
  }

  if (has(t, 'wednesday', 'interim', 'submit')) {
    return 'Wednesday interim (20:00 UTC):\nYour harness must pass the real contract check, then Sim Hours sends the real order.\nDo not use practice numbers in the real run. Check real numbers with world_ask.\nLocal practice first: npm run exam:submit must pass Row 1, 2, 3.';
  }

  if (has(t, 'what is the harness', 'what is harness', 'harness is', 'front door', 'server.mjs')) {
    return 'The harness is your student program. Two parts:\n\n1. Front door (harness/server.mjs, port 7400) — works now.\nIt gets 4 jobs from Sim Hours: describe, submit_order, order_status, deliver.\nIt checks token + signature. It remembers old answers, so no double pay.\n\n2. Brain (harness/decide.mjs) — your job.\nIt chooses the answer for each customer. Only R8 is done.';
  }

  if (has(t, 'build', 'going to build', 'we build', 'product')) {
    return 'We build ONE product: a help desk for Halden Trail returns.\nIt reads one customer message. It gives one answer: status, action, amount in cents, short reply.\n\nOrder 1: new product -> ask rules -> build complete -> live.\nOrder 2: change -> v2, $150 limit, 45 days, +10% credit -> change live.';
  }

  if (has(t, 'who', 'world', 'people', 'rosa', 'tomas', 'ivy', 'sam')) {
    return 'The world (port 7300) is the practice shop.\nPeople: rosa (window/breach), tomas (refund/approval), ivy (rules/style), sam (retries/duplicates).\nLimit: 60 world_ask questions per order.\nTools: world_brief, world_ask, mark_build_complete, report_change_live, helpdesk, payments, chat.';
  }

  if (has(t, 'help', 'menu', 'topic', 'ask')) {
    return 'Ask me about the project, for example:\n- harness / front door / decide\n- sim hours / demonstrate / grade rows\n- outcomes: refund, credit, replace, decline, handoff\n- rules: R1 to R12\n- change order / holiday\n- commands / EADDRINUSE / ports\n- wednesday interim';
  }

  return 'I answer questions about this project fast.\nAsk: harness, sim hours, outcomes, refund, credit, rules R1-R12, change order, commands, or the Wednesday interim.\nTry: "what is the harness?"';
}

async function handleUpdate(u) {
  const msg = u.message;
  if (!msg?.chat?.id) return;
  const chatId = msg.chat.id;
  const text = String(msg.text || '');
  console.log(`[telegram] ${msg.from?.username || chatId}: ${text}`);
  try { fs.writeFileSync(CHAT_FILE, JSON.stringify({ chat_id: chatId, at: new Date().toISOString() })); } catch {}
  await typing(chatId);
  const reply = answer(text);
  await api('sendMessage', { chat_id: chatId, text: reply });
  console.log('[telegram] replied');
}

async function main() {
  const me = await api('getMe', {});
  console.log(`[telegram-bot] online as @${me.username}. Watching for messages...`);
  console.log('[telegram-bot] Stop with Ctrl+C.');
  let offset;
  for (;;) {
    try {
      const updates = await api('getUpdates', { offset, timeout: 25, limit: 20, allowed_updates: ['message'] });
      for (const u of updates) {
        offset = u.update_id + 1;
        await handleUpdate(u);
      }
    } catch (e) {
      console.log(`[telegram-bot] wait: ${e.message} (retry in 3s)`);
      await sleep(3000);
    }
  }
}

main().catch((e) => { console.error(e.message); process.exit(1); });
