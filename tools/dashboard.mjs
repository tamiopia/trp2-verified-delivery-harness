// Live local dashboard for the Sim Hours relay log and ledger.
// Run: node tools/dashboard.mjs   then open http://127.0.0.1:7410
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const PORT = Number(process.env.DASH_PORT || 7410);
const ROOT = process.cwd();
const RELAY_LOG = path.join(ROOT, 'data', 'debug-relay.jsonl');
const LEDGER = path.join(ROOT, 'data', 'ledger.jsonl');

function readJsonl(file) {
  try {
    return fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map((l) => {
      try { return JSON.parse(l); } catch { return null; }
    }).filter(Boolean);
  } catch { return []; }
}

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const mask = (v) => {
  if (v == null) return '';
  const s = String(v);
  return s.length > 16 ? `${s.slice(0, 6)}…${s.slice(-4)} (hidden)` : s;
};
const local = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString('en-GB', { hour12: false });
};
function cleanArgs(args) {
  if (!args || typeof args !== 'object') return '';
  const copy = JSON.parse(JSON.stringify(args));
  const hide = (o) => {
    if (!o || typeof o !== 'object') return;
    for (const k of Object.keys(o)) {
      if (/token|secret|signature/i.test(k)) o[k] = mask(o[k]);
      else if (o[k] && typeof o[k] === 'object') hide(o[k]);
    }
  };
  hide(copy);
  return JSON.stringify(copy);
}

function buildPage() {
  const relay = readJsonl(RELAY_LOG);
  const ledger = readJsonl(LEDGER);
  const deliveries = ledger.filter((e) => e.kind === 'delivery');

  // Discovery conversations: one file per product.
  let convFiles = [];
  try {
    convFiles = fs.readdirSync(path.join(ROOT, 'data'))
      .filter((f) => /^prod-.*-conversations\.json$/.test(f))
      .sort();
  } catch { convFiles = []; }
  const conversations = convFiles.map((f) => {
    try {
      const d = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', f), 'utf8'));
      return { file: f, tool: d.tool, list: Array.isArray(d.conversations) ? d.conversations : [] };
    } catch { return { file: f, tool: null, list: [] }; }
  });
  const lastDelivery = new Map();
  for (const d of deliveries) lastDelivery.set(d.request_id, d);

  const now = new Date();
  const latest = relay.length ? relay[relay.length - 1].at : null;
  const runs = new Map();
  for (const r of relay) {
    const it = r.item || {};
    const runId = it.run_id || 'unknown';
    if (!runs.has(runId)) runs.set(runId, { runId, items: 0, tools: {}, tickets: new Set(), first: r.at, last: r.at });
    const run = runs.get(runId);
    run.items += 1;
    run.last = r.at;
    const key = it.kind === 'call' ? (it.tool || 'call') : it.kind;
    run.tools[key] = (run.tools[key] || 0) + 1;
    if (it.kind === 'call' && it.tool === 'deliver') {
      const tid = it.args?.request_id || it.args?.payload?.ticket_id || it.args?.payload?.order_id || '?';
      run.tickets.add(tid);
    }
  }

  const rows = relay.slice().reverse().map((r) => {
    const it = r.item || {};
    let detail = '';
    let ticket = '';
    let state = '';
    if (it.kind === 'call' || it.kind === 'health') {
      detail = `${it.kind}: ${it.tool || ''} ${cleanArgs(it.args)}`;
      if (it.tool === 'deliver') {
        ticket = it.args?.request_id || it.args?.payload?.ticket_id || '';
        const d = lastDelivery.get(ticket);
        if (d) {
          state = `${d.status}${d.action ? ` / ${d.action}` : ''}${d.ms != null ? ` (${d.ms} ms)` : ''}`;
        } else {
          state = 'pending';
        }
      } else if (it.tool === 'submit_order') {
        state = `order ${it.args?.kind || ''}: ${it.args?.order_id || ''}`;
      }
    } else if (it.kind === 'webhook') {
      detail = `webhook: ${it.type || ''} ${JSON.stringify(it.body ?? {}).slice(0, 300)}`;
      state = 'received';
    } else {
      detail = `${it.kind}: ${JSON.stringify(it.request ?? it.body ?? {}).slice(0, 300)}`;
      state = 'answered';
    }
    const badge = state.startsWith('handled') ? 'ok' : state === 'pending' ? 'wait' : state.includes('ask_') ? 'ask' : 'info';
    return `<tr>
      <td class="t">${esc(local(r.at))}</td>
      <td>${esc(it.kind)}</td>
      <td>${esc(it.tool || it.type || '-')}</td>
      <td>${esc(ticket || (it.args?.order_id ?? ''))}</td>
      <td><span class="b ${badge}">${esc(state)}</span></td>
      <td class="d">${esc(detail)}</td>
    </tr>`;
  }).join('\n');

  const runCards = [...runs.values()].map((run) => {
    const ticketList = [...run.tickets];
    const done = ticketList.filter((t) => {
      const d = lastDelivery.get(t);
      return d && d.status === 'handled';
    });
    const pct = ticketList.length ? Math.round((done.length / ticketList.length) * 100) : 0;
    const tools = Object.entries(run.tools).map(([k, v]) => `${esc(k)}: ${v}`).join(' · ');
    return `<div class="card">
      <div class="row"><b>Run ${esc(run.runId)}</b><span class="muted">${esc(local(run.first))} → ${esc(local(run.last))}</span></div>
      <div class="muted">${tools}</div>
      <div class="bar"><div class="fill" style="width:${pct}%"></div></div>
      <div>${done.length} / ${ticketList.length} tickets handled (${pct}%) · ${run.items} relay items</div>
    </div>`;
  }).join('\n');

  const okCount = deliveries.filter((d) => d.status === 'handled').length;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Sim Hours relay log</title>
<style>
  :root { color-scheme: light dark; }
  body { font-family: system-ui, sans-serif; margin: 0; padding: 20px; background: #f6f7f9; color: #1b1f24; }
  h1 { font-size: 20px; margin: 0 0 4px; }
  .meta { color: #5b6573; font-size: 13px; margin-bottom: 16px; }
  .card { background: #fff; border: 1px solid #dde2e8; border-radius: 10px; padding: 12px 14px; margin-bottom: 12px; }
  .row { display: flex; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
  .muted { color: #5b6573; font-size: 13px; }
  .bar { height: 10px; background: #e6ebf1; border-radius: 6px; overflow: hidden; margin: 8px 0 6px; }
  .fill { height: 100%; background: #1f8f4e; }
  table { width: 100%; border-collapse: collapse; background: #fff; border: 1px solid #dde2e8; border-radius: 10px; overflow: hidden; font-size: 13px; }
  th, td { text-align: left; padding: 7px 9px; border-bottom: 1px solid #eef1f5; vertical-align: top; }
  th { background: #eef2f6; position: sticky; top: 0; }
  td.t { white-space: nowrap; color: #5b6573; }
  td.d { font-family: ui-monospace, Consolas, monospace; font-size: 11.5px; color: #3a4450; word-break: break-word; max-width: 620px; }
  .b { display: inline-block; padding: 1px 7px; border-radius: 999px; font-size: 11.5px; white-space: nowrap; }
  .b.ok { background: #dff3e6; color: #14683a; }
  .b.wait { background: #fff1d6; color: #7a4c00; }
  .b.ask { background: #e3ecff; color: #24448a; }
  .b.info { background: #eceff3; color: #414b57; }
</style></head>
<body>
  <h1>Sim Hours relay progress</h1>
  <div class="meta">Page built ${esc(local(now.toISOString()))} · <b>auto-refresh every 3 s</b> · last relay item: ${esc(local(latest))} (${esc(latest || 'none')}) · ledger deliveries handled: ${okCount}</div>
  ${runCards || '<div class="card">No relay items yet. Start the harness with SIMHOURS_RELAY_KEY and press a Sim Hours button.</div>'}

  <h2>Ledger deliveries (latest 60)</h2>
  <table>
    <thead><tr><th>Time</th><th>Request</th><th>Status</th><th>Action</th><th>Amount (cents)</th><th>ms</th><th>Why</th></tr></thead>
    <tbody>
${deliveries.slice().reverse().slice(0, 60).map((d) => `<tr>
      <td class="t">${esc(local(d.at))}</td>
      <td>${esc(d.request_id)}</td>
      <td><span class="b ${d.status === 'handled' ? 'ok' : 'info'}">${esc(d.status)}</span></td>
      <td>${esc(d.action || '-')}</td>
      <td>${esc(d.amount_cents ?? 0)}</td>
      <td>${esc(d.ms ?? '')}</td>
      <td class="d">${esc((d.why || '').slice(0, 200))}</td>
    </tr>`).join('\n') || '<tr><td colspan="7">No deliveries yet.</td></tr>'}
    </tbody>
  </table>

  <h2>Discovery conversations</h2>
  ${conversations.map((c) => `<div class="card">
    <div class="row"><b>${esc(c.file)}</b><span class="muted">${esc(c.tool || '')} · ${c.list.length} questions</span></div>
    ${c.list.map((q) => `<div style="margin:8px 0;border-top:1px solid #eef1f5;padding-top:6px;">
      <div class="muted"><b>${esc(q.person || '')}</b></div>
      <div><b>Q:</b> ${esc(q.question || '')}</div>
      <div><b>A:</b> ${esc(q.answer || '')}</div>
    </div>`).join('') || '<div class="muted">No questions.</div>'}
  </div>`).join('\n') || '<div class="card">No conversation files yet.</div>'}

  <table>
    <thead><tr><th>Time (local)</th><th>Kind</th><th>Tool</th><th>Ticket / order</th><th>State</th><th>Details</th></tr></thead>
    <tbody>
${rows || '<tr><td colspan="6">No items yet.</td></tr>'}
    </tbody>
  </table>
  <script>setTimeout(() => location.reload(), 3000);</script>
</body></html>`;
}

http.createServer((req, res) => {
  if (req.url === '/health') { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"ok":true}'); return; }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
  res.end(buildPage());
}).listen(PORT, '127.0.0.1', () => {
  console.log(`[dashboard] http://127.0.0.1:${PORT}`);
});
