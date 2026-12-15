# Cloud Telegram bot — tam's buff

Fast chat from Telegram. Typing dots. Topic buttons.
You pick a topic here, then chat there.

## What it is

- One file: `index.mjs`. No packages. Node 20.
- Long polling: it asks Telegram for new messages every 25 seconds.
- Typing: it sends `typing` before each reply.
- Topics: buttons for Harness, Sim Hours, Outcomes, Rules, Refund, Credit, Change, Commands, Wednesday, decide.mjs.

## Deploy on Railway (free trial, no card)

Railway free trial gives $5 for 30 days, no credit card. A polling bot sends traffic often, so it stays awake. Source: Railway docs.

1. Go to https://railway.com/new — sign up (GitHub login is fastest).
2. New Project → Deploy from GitHub repo → pick this repo (push `cloud-telegram/` first), OR use "Empty project" → Settings → ... (simplest: push to GitHub, then deploy).
   - Root directory: `cloud-telegram`
   - Start: `node index.mjs` (Railway reads `package.json` → `npm start`).
3. Variables → add `TELEGRAM_BOT_TOKEN` = token from @BotFather (/mybots → tam_buff_bot → API Token).
4. Add `ALLOWED_CHAT_ID` = `944533055` (only you can use the bot).
5. Deploy. Logs must say: `[bot] online as @tam_buff_bot. Watching...`
6. In Telegram, send `/start` to @tam_buff_bot. Tap a topic. Done.

## Test locally first (optional)

```
cd C:\Users\yoni\Documents\trp2-verified-delivery-harness\cloud-telegram
set TELEGRAM_BOT_TOKEN=PASTE_TOKEN
npm start
```

## Rules

- Only ONE copy may run. If local + cloud both run, Telegram gives 409 conflicts. Stop the local one (`Ctrl+C`) before cloud deploy.
- Never paste the token in chat. Paste it only in Railway Variables.
- If replies stop after trial ends: add a card or switch to FadeHost free (https://laplace.fadehost.com/register?intent=bot) — same `index.mjs`, set `BOT_TOKEN` there if the panel asks for that name; our code reads `TELEGRAM_BOT_TOKEN`, so add that name.
