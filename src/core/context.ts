import type { ChildProcessByStdio } from 'node:child_process';
import os from 'node:os';
import process from 'node:process';
import type { Readable, Writable } from 'node:stream';
import { createRunner, killProcessGroup, spawnAgent } from './run.js';

/** Child of `spawnAgent`: stdin, stdout and stderr are all pipes. */
export type AgentChild = ChildProcessByStdio<Writable, Readable, Readable>;

export type SpawnAgent = (
  command: string,
  args: readonly string[],
  opts: { cwd: string; env: NodeJS.ProcessEnv; detached: true },
) => AgentChild;

/**
 * Signal the process group of `pid` (negative pid). Returns a warning when the
 * signal could not be delivered. ESRCH (the group is already gone) is not a warning.
 */
export type KillProcessGroup = (pid: number, signal: NodeJS.Signals) => string | undefined;

export type Platform = 'darwin' | 'linux' | 'win32';

export interface RunResult {
  code: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  error?: string;
}

export type Runner = (
  command: string,
  args: readonly string[],
  opts?: { timeoutMs?: number }
) => Promise<RunResult>;

export interface Ctx {
  platform: Platform;
  homeDir: string;
  env: Readonly<Record<string, string | undefined>>;
  cwd: string;
  run: Runner;            // real: core/run.ts; tests: a fake
  fetch: typeof fetch;    // real: globalThis.fetch; tests: a fake
  now: () => Date;
  isTTY: boolean;
  spawnAgent?: SpawnAgent;
  killProcessGroup?: KillProcessGroup;
}

export function realCtx(): Ctx {
  const platform = process.platform === 'win32'
    ? 'win32'
    : process.platform === 'darwin'
      ? 'darwin'
      : 'linux';

  return {
    platform,
    homeDir: os.homedir(),
    env: process.env,
    cwd: process.cwd(),
    run: createRunner(),
    fetch: globalThis.fetch,
    now: () => new Date(),
    isTTY: Boolean(process.stdout.isTTY),
    spawnAgent,
    killProcessGroup,
  };
}
