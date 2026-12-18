// Local Sim Hours world that mimics the REAL Halden Trail world.
// Same tools, same argument rules, same answer shapes as the grader's world.
// Use this instead of local-sim/world.mjs when you want to test the harness
// against the real contract (strict args, real schemas), not the practice copy.
//
//   WORLD_PORT=7300 MOCK_SHAPE=doc MOCK_PERSONA_IDS=short node local-sim/world-real.mjs
//   npm run world:real
import { startMockWorld } from '../tools/real-world-mock.mjs';

const PORT = Number(process.env.WORLD_PORT || 7300);
const shape = process.env.MOCK_SHAPE || 'doc';
const personaIds = process.env.MOCK_PERSONA_IDS || 'short';

const handle = await startMockWorld(PORT, { shape, personaIds });
console.log(`[world-real] real-shape Sim Hours world on http://127.0.0.1:${PORT}/mcp`);
console.log(`[world-real] shape=${shape} personaIds=${personaIds}`);
console.log('[world-real] tokens: any (auth is not checked by this mock)');
// Self-check: one delivery outcome, so a bad startup is visible at once.
try {
  const res = await fetch(`http://127.0.0.1:${PORT}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'payments_get_order', arguments: { order_id: 'HO-1' } } }) });
  const msg = await res.json();
  const out = msg?.result?.structuredContent ?? JSON.parse(msg?.result?.content?.find((c) => c.type === 'text')?.text ?? '{}');
  const delivered = out?.order?.delivered_on ?? out?.delivered_on ?? out?.data?.order?.delivered_on ?? '?';
  const lines = out?.lines?.length ?? out?.data?.lines?.length ?? 0;
  console.log(`[world-real] self-check: payments_get_order HO-1 -> delivered ${delivered}, ${lines} lines`);
} catch (e) {
  console.log(`[world-real] self-check failed: ${e.message}`);
}

process.on('SIGINT', () => { handle.close(); process.exit(0); });
process.on('SIGTERM', () => { handle.close(); process.exit(0); });
await new Promise(() => {});