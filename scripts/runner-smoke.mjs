// Runner process-cleanup smoke test (macOS/Linux). Not part of `npm test`: it spawns real processes.
//   npm run build && node scripts/runner-smoke.mjs
// Checks that a force stop kills an agent and its grandchild at once, and that a graceful stop
// escalates SIGINT → SIGTERM (10 s) → SIGKILL (20 s), even when both ignore SIGINT and SIGTERM.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { realCtx } from '../dist/core/context.js';
import { spawnAgentProcess, startProcessGroupStop } from '../dist/runner/jobs.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'specx-runner-smoke-'));
const agent = path.join(dir, 'agent.mjs');
fs.writeFileSync(agent, `
import { spawn } from 'node:child_process';
import fs from 'node:fs';
const g = spawn(process.execPath, ['-e', "process.on('SIGINT',()=>{});process.on('SIGTERM',()=>{});setInterval(()=>{},500)"], { stdio: 'ignore' });
fs.writeFileSync(process.argv[2], String(g.pid));
process.on('SIGINT', () => {}); process.on('SIGTERM', () => {});
setInterval(() => {}, 500);
`);

const ctx = realCtx();
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
let failed = false;

async function run(plan, expectWithinMs) {
  const pidFile = path.join(dir, `${plan}.pid`);
  const child = spawnAgentProcess(ctx, process.execPath, [agent, pidFile], { cwd: dir, env: process.env, detached: true });
  child.stdin.end();
  await new Promise((r) => setTimeout(r, 800));
  const grandchild = Number(fs.readFileSync(pidFile, 'utf8'));
  const t0 = Date.now();
  let exited = false;
  child.on('exit', () => { exited = true; });
  startProcessGroupStop(ctx, child.pid, plan, (sig) => console.log(`[${plan}] ${((Date.now() - t0) / 1000).toFixed(1)}s sent ${sig}`), () => !exited);
  while (Date.now() - t0 < expectWithinMs && (alive(child.pid) || alive(grandchild))) await new Promise((r) => setTimeout(r, 200));
  const ok = !alive(child.pid) && !alive(grandchild);
  console.log(`[${plan}] ${ok ? 'OK' : 'FAIL'}: agent alive=${alive(child.pid)} grandchild alive=${alive(grandchild)} after ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  if (!ok) failed = true;
}

await run('force', 3_000);
await run('graceful', 25_000);
fs.rmSync(dir, { recursive: true, force: true });
process.exit(failed ? 1 : 0);
