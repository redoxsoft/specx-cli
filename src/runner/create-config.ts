import fs from 'node:fs';
import path from 'node:path';
import type { IO } from '../commands/io.js';
import type { Ctx } from '../core/context.js';
import { findExecutable } from '../core/which.js';
import { BUILTIN_AGENTS } from './agents/index.js';
import { formatFolder } from './jobs.js';
import { STARTER_FILES, type StarterFile } from './templates.js';

type BuiltInKey = 'claude' | 'codex' | 'cursor';

/** Agents a runner can drive, with the specx-cli installer id that sets each one up. */
export const RUNNER_AGENTS: readonly { installerId: string; agent: BuiltInKey; name: string }[] = [
  { installerId: 'claude-code', agent: 'claude', name: 'Claude Code' },
  { installerId: 'codex', agent: 'codex', name: 'Codex' },
  { installerId: 'cursor', agent: 'cursor', name: 'Cursor' },
];

/** Presets that let the agent run any command. */
const ANYTHING_GOES = new Set(['claude-skip', 'codex-bypass', 'cursor-force']);

/** Ask which agent, when there is more than one, and what it may do without asking. */
export async function chooseStarter(
  io: IO,
  agents: readonly { agent: StarterFile['agent']; name: string }[],
): Promise<{ starter: StarterFile; name: string } | null> {
  let chosen = agents[0];
  if (agents.length > 1) {
    const key = await io.select({
      message: 'Which agent should the runner start?',
      choices: agents.map((a) => ({ name: a.name, value: a.agent })),
    });
    chosen = agents.find((a) => a.agent === key);
  }
  if (!chosen) return null;

  const { agent, name } = chosen;
  const presets = STARTER_FILES.filter((f) => f.agent === agent);
  let starter = presets[0];
  if (presets.length > 1) {
    const id = await io.select({
      message: `What may ${name} do without asking?`,
      choices: presets.map((f) => ({ name: f.label, value: f.id })),
    });
    starter = presets.find((f) => f.id === id);
  }
  if (!starter) return null;
  if (ANYTHING_GOES.has(starter.id)) {
    const accepted = await io.confirm({
      message: `${name} will be able to run any command without asking, including in pipelines written by other workspace members. Continue?`,
      default: false,
    });
    if (!accepted) {
      io.out('  Nothing saved.');
      return null;
    }
  }
  return { starter, name };
}

/** In a git folder, say what to ignore, unless a .gitignore there already lists it. Never edits it. */
export function printIgnoreHint(ctx: Ctx, io: IO, filePath: string): void {
  const relative = path.relative(ctx.cwd, filePath).split(path.sep).join('/');
  if (relative.startsWith('..') || path.isAbsolute(relative)) return;
  const entry = relative.startsWith('.specx/') ? '.specx/' : relative;

  for (let dir = ctx.cwd; ; dir = path.dirname(dir)) {
    const ignoreFile = path.join(dir, '.gitignore');
    if (fs.existsSync(ignoreFile)) {
      const lines = fs.readFileSync(ignoreFile, 'utf8').split(/\r?\n/);
      const known = new Set([entry, entry.replace(/\/$/, ''), relative].flatMap((e) => [e, `/${e}`]));
      if (lines.some((line) => known.has(line.trim()))) return;
    }
    if (fs.existsSync(path.join(dir, '.git'))) break;
    // Not in a git folder: nothing to ignore.
    if (path.dirname(dir) === dir) return;
  }
  io.out(`  It's a personal file: add ${entry} to .gitignore.`);
}

/** Never replaces a file: `wx` fails if one appeared since we looked. */
export function writeNewConfig(filePath: string, toml: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, toml, { flag: 'wx' });
}

export type CreateResult =
  /** Saved and ready to use: carry on with the command. */
  | 'created'
  /** Saved, but the user has to put their own command in it first. */
  | 'edit-first'
  | 'declined'
  /** Nobody to ask, or the argument doesn't look like a config file. */
  | 'not-offered';

/** `runner` / `runner test` with no config file: offer to create it where it was expected. */
export async function offerToCreateConfig(ctx: Ctx, io: IO, requestedPath: string): Promise<CreateResult> {
  // `runner tset` is a typo for a command, not a file to create.
  if (!ctx.isTTY || !requestedPath.endsWith('.toml')) return 'not-offered';

  const filePath = path.resolve(ctx.cwd, requestedPath);
  const shown = formatFolder(filePath, ctx.homeDir);
  if (!(await io.confirm({ message: `No runner config found. Create ${shown}?`, default: true }))) {
    return 'declined';
  }

  const found: { agent: StarterFile['agent']; name: string }[] = RUNNER_AGENTS.filter((a) =>
    findExecutable(ctx, BUILTIN_AGENTS[a.agent].command),
  );
  // With a single agent installed there's nothing to ask.
  const options = found.length === 1 ? found : [...found, { agent: 'custom' as const, name: 'Other command' }];
  const picked = await chooseStarter(io, options);
  if (!picked) return 'declined';

  writeNewConfig(filePath, picked.starter.toml);
  io.out(`✓ Saved ${shown} for ${picked.name}.`);
  printIgnoreHint(ctx, io, filePath);
  if (picked.starter.agent === 'custom') {
    io.out('  Put your own command in it, then run this again.');
    return 'edit-first';
  }
  io.out('');
  return 'created';
}
