import fs from 'node:fs';
import path from 'node:path';
import type { IO } from '../commands/io.js';
import type { Ctx } from '../core/context.js';
import { runAgentTest } from './agent-test.js';
import { bindConsole } from './console.js';
import { STARTER_FILES } from './templates.js';

/** specx-cli installer ids → runner agent keys. Only these agents can be run by a runner. */
const RUNNER_AGENTS: { installerId: string; agent: 'claude' | 'codex' | 'cursor'; name: string }[] = [
  { installerId: 'claude-code', agent: 'claude', name: 'Claude Code' },
  { installerId: 'codex', agent: 'codex', name: 'Codex' },
  { installerId: 'cursor', agent: 'cursor', name: 'Cursor' },
];

const RUNNERS_DOCS_URL = 'https://specx.redoxsoft.com/docs/runners';

export type RunnerOfferOptions = {
  /** Installer ids of the agents `init` set up (or found already set up). */
  readyAgentIds: readonly string[];
  yes: boolean;
  dryRun: boolean;
};

/**
 * After `init`: offer to save a runner config for an agent that was just set up, and to check it.
 * Only asks interactively, never replaces an existing config without asking, and never starts the
 * runner: `init` is a setup command and must finish. A problem here never changes init's result.
 */
export async function offerRunnerSetup(ctx: Ctx, io: IO, opts: RunnerOfferOptions): Promise<void> {
  if (ctx.platform === 'win32' || !ctx.isTTY || opts.yes || opts.dryRun) return;
  const candidates = RUNNER_AGENTS.filter((a) => opts.readyAgentIds.includes(a.installerId));
  if (candidates.length === 0) return;

  try {
    io.out('');
    const wanted = await io.confirm({
      message: 'Also run pipelines from SpecX on this computer? This saves a runner config in this folder; you start the runner yourself.',
      default: false,
    });
    if (!wanted) return;

    let chosen = candidates.length === 1 ? candidates[0] : undefined;
    if (!chosen) {
      for (const candidate of candidates) {
        if (await io.confirm({ message: `Use ${candidate.name} for the runner?`, default: true })) {
          chosen = candidate;
          break;
        }
      }
    }
    if (!chosen) return;

    const presets = STARTER_FILES.filter((f) => f.agent === chosen.agent);
    let preset = presets[0];
    if (presets.length > 1) {
      const skipAll = await io.confirm({
        message: `Let ${chosen.name} run any command without asking? No = it may edit files and use SpecX and git only.`,
        default: false,
      });
      if (skipAll) {
        preset = presets[1];
        io.out('  Pipelines written by other workspace members will run with these permissions too.');
      }
    }
    if (!preset) return;

    const configPath = path.join(ctx.cwd, '.specx', 'runner.toml');
    const shownPath = path.join('.specx', 'runner.toml');
    let write = true;
    if (fs.existsSync(configPath)) {
      write = await io.confirm({ message: `${shownPath} already exists here. Replace it?`, default: false });
      if (!write) io.out(`  Kept your existing ${shownPath}.`);
    }
    if (write) {
      fs.mkdirSync(path.dirname(configPath), { recursive: true });
      fs.writeFileSync(configPath, preset.toml);
      io.out(`  Saved ${shownPath} for ${chosen.name}. It's a personal file: keep .specx/ out of git.`);
    }

    io.out('');
    io.out('Before starting the runner:');
    io.out(`  1. Open ${chosen.name} in this folder and sign in to SpecX, if you haven't yet.`);
    io.out('  2. Check it can use SpecX from here: npx specx-cli runner test');
    io.out('  3. Start the runner: npx specx-cli runner');
    io.out(`  More: ${RUNNERS_DOCS_URL}`);

    const checkNow = await io.confirm({
      message: `Run the check now? It only passes once ${chosen.name} is signed in to SpecX.`,
      default: false,
    });
    if (checkNow) {
      bindConsole(io, ctx.isTTY);
      await runAgentTest(ctx, { file: configPath });
    }
  } catch (err) {
    // The SpecX setup above already succeeded; a runner problem must not turn it into a failure.
    io.err(`Runner setup skipped: ${err instanceof Error ? err.message : String(err)}`);
  }
}
