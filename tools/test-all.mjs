// Runs every test, one after the other. Run it before a swap and before you start a run.
//   node tools/test-all.mjs            all suites and the practice exam
//   node tools/test-all.mjs --quick    skip the practice exam
// It starts and stops its own fake relays, fake worlds and spare harnesses on spare ports
// (7402, 7403, 7404, 7496, 7497, 7498, 7499, and 7300 for the exam). It never touches the live harness.
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const NODE = process.execPath;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const quick = process.argv.includes('--quick');

const suites = [
  ['facts reader (unit)', ['tools/facts-test.mjs'], {}],
  ['text reader (unit)', ['tools/text-test.mjs'], {}],
  ['40 real tickets (replay)', ['tools/halden-replay-test.mjs'], {}],
  ['relay (fake relay)', ['tools/relay-mock-test.mjs'], { MOCK_HARNESS_PORT: '7403' }],
  ['real world, documented shapes', ['tools/real-world-test.mjs'], { RW_SHAPE: 'doc' }],
  ['real world, flat shapes', ['tools/real-world-test.mjs'], { RW_SHAPE: 'flat' }],
  ['real world, long person ids', ['tools/real-world-test.mjs'], { RW_SHAPE: 'doc', MOCK_PERSONA_IDS: 'long' }],
];

const rows = [];
for (const [name, args, env] of suites) {
  const t0 = Date.now();
  const r = spawnSync(NODE, args, { cwd: ROOT, env: { ...process.env, ...env }, encoding: 'utf8', timeout: 600000 });
  const m = /(\d+) pass, (\d+) fail/.exec(r.stdout ?? '');
  const pass = m ? Number(m[1]) : 0;
  const fail = m ? Number(m[2]) : 1;
  rows.push({ name, pass, fail, s: Math.round((Date.now() - t0) / 1000), ok: !!m && fail === 0 && r.status === 0 });
  if (!rows.at(-1).ok) console.log(`\n--- ${name}: output ---\n${(r.stdout ?? '').split('\n').filter((l) => /FAIL|got|want|refused|log/.test(l)).join('\n')}\n${r.stderr ?? ''}`);
}

if (!quick) {
  const t0 = Date.now();
  const dir = mkdtempSync(path.join(tmpdir(), 'exam-'));
  const world = spawn(NODE, ['local-sim/world.mjs'], { cwd: ROOT, stdio: 'ignore' });
  const harness = spawn(NODE, ['harness/server.mjs'], { cwd: ROOT, env: { ...process.env, HARNESS_PORT: '7402', HARNESS_DATA_DIR: dir, SIMHOURS_RELAY_KEY: '' }, stdio: 'ignore' });
  await sleep(2500);
  const r = spawnSync(NODE, ['local-sim/simhours-self.mjs', 'submit', '--harness', 'http://127.0.0.1:7402'], { cwd: ROOT, encoding: 'utf8', timeout: 550000 });
  world.kill();
  harness.kill();
  await sleep(300);
  rmSync(dir, { recursive: true, force: true });
  const g = /GRADE: (\d+)\/(\d+) checks passed/.exec(r.stdout ?? '');
  rows.push({ name: 'practice exam', pass: g ? Number(g[1]) : 0, fail: g ? Number(g[2]) - Number(g[1]) : 1, s: Math.round((Date.now() - t0) / 1000), ok: !!g && g[1] === g[2] });
  if (!rows.at(-1).ok) console.log(`\n--- practice exam: failed lines ---\n${(r.stdout ?? '').split('\n').filter((l) => /FAIL|ERROR/.test(l)).join('\n')}`);
}

console.log('\n== Test summary ==');
for (const r of rows) console.log(`  ${r.ok ? 'PASS' : 'FAIL'}  ${r.name.padEnd(34)} ${r.pass} pass, ${r.fail} fail  (${r.s} s)`);
const bad = rows.filter((r) => !r.ok).length;
console.log(`\n  ${bad ? `${bad} suite(s) FAILED` : 'ALL SUITES PASS'}`);
process.exit(bad ? 1 : 0);
