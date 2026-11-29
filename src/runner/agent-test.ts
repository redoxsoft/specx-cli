import path from 'node:path';
import readline from 'node:readline';
import type { Ctx } from '../core/context.js';
import { buildInvocation, checkAgentConfig, describeCommand } from './agents/index.js';
import { loadConfig } from './config.js';
import { dim, out, redactSecrets, setVerbose } from './console.js';
import { formatFolder, signalProcessGroup, spawnAgentProcess } from './jobs.js';

export type TestOptions = {
  file?: string;
  verbose?: boolean;
};

const TEST_TIMEOUT_MS = 180_000;

/**
 * The agent answers with one marker line so the result can be read from any output format
 * (claude/cursor stream JSON, codex JSONL, or a custom command's plain text).
 */
const TEST_PROMPT = [
  'This is a connection check from specx-cli runner, not a real job.',
  'Call the SpecX MCP tool workspace_list once, with no arguments. Change nothing.',
  // Codex can start its turn before its MCP servers have connected.
  "SpecX's tools can take a few seconds to appear after you start: if you don't see them, wait 5 seconds and look again, for up to 30 seconds, before you decide they're missing.",
  'If the call works, reply with exactly one line: SPECX_OK <number of workspaces it returned>',
  "If you can't call it (no SpecX tools, a permission prompt or refusal, or SpecX needs you to sign in), reply with exactly one line: SPECX_FAIL <short reason>",
  'Do nothing else.',
].join('\n');

type Verdict =
  | { kind: 'ok'; workspaces: number }
  | { kind: 'fail'; reason: string }
  | { kind: 'unknown' };

export function readVerdict(output: string): Verdict {
  // The marker can sit inside a JSON string in stream output, so stop at quotes and escapes.
  const ok = /SPECX_OK\s+(\d+)/.exec(output);
  if (ok) return { kind: 'ok', workspaces: Number(ok[1]) };
  // `(?!<)` skips the template line itself, in case the agent echoes the prompt back.
  const fail = /SPECX_FAIL\s+(?!<)([^"\\\n]{1,300})/.exec(output);
  if (fail) return { kind: 'fail', reason: fail[1]!.trim() };
  return { kind: 'unknown' };
}

function agentName(agent: string | null, commandName: string): string {
  if (agent === 'claude') return 'Claude Code';
  if (agent === 'codex') return 'Codex';
  if (agent === 'cursor') return 'Cursor';
  return commandName;
}

function printFixes(name: string, agent: string | null, configLabel: string): void {
  out.line('');
  out.line('Fix it, then run this check again:');
  if (agent) {
    out.line(`  1. Connect SpecX to ${name} (once on this computer): npx specx-cli@latest init`);
    out.line(`     then open ${name} once and sign in to SpecX when it asks. If you added SpecX`);
    out.line(`     to ${name} for some projects only, add it for this one too.`);
  } else {
    out.line(`  1. Connect ${name} to SpecX over MCP (see its own docs), and sign it in once.`);
  }
  if (agent === 'claude') {
    out.line(`  2. Let it use SpecX's tools without asking: keep --allowedTools "mcp__plugin_specx_specx__*" "mcp__specx__*"`);
    out.line(`     in args in ${configLabel}, or use the "Skip all permission prompts" preset.`);
  } else {
    out.line(`  2. Make sure the flags in ${configLabel} let ${name} use tools without asking.`);
  }
  out.line(`  3. Sign ${name} in to SpecX as the same user you use in the web app.`);
}

/** `specx-cli runner test`: run the configured agent once, exactly as a job would, and check it reaches SpecX. */
export async function runAgentTest(ctx: Ctx, opts: TestOptions): Promise<number> {
  if (opts.verbose) setVerbose(true);
  const config = loadConfig(opts.file, ctx.cwd);
  checkAgentConfig(ctx, config);

  const configLabel = path.relative(ctx.cwd, config.filePath) || config.filePath;
  const name = agentName(config.agent, config.commandName);
  out.line(`Checking that ${name} can use SpecX from ${formatFolder(config.cwd, ctx.homeDir)}…`);
  out.line(dim(`Command  ${describeCommand(config)}`));

  const inv = buildInvocation(config, TEST_PROMPT);
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(ctx.env)) {
    if (key.startsWith('SPECX_RUNNER_') || typeof value !== 'string') continue;
    env[key] = value;
  }

  let output = '';
  let firstError: string | undefined;
  let timedOut = false;
  const exitCode = await new Promise<number | null>((resolve) => {
    const child = spawnAgentProcess(ctx, inv.command, inv.args, {
      cwd: config.cwd,
      env,
      detached: true,
    });
    const timer = setTimeout(() => {
      timedOut = true;
      if (child.pid) signalProcessGroup(ctx, child.pid, 'SIGKILL');
    }, TEST_TIMEOUT_MS);

    child.stdin.on('error', () => undefined);
    if (inv.stdin !== null) child.stdin.write(inv.stdin);
    child.stdin.end();

    readline.createInterface({ input: child.stdout }).on('line', (line) => {
      output += line + '\n';
      for (const printed of inv.printable(line)) out.agent(printed);
    });
    readline.createInterface({ input: child.stderr }).on('line', (line) => {
      output += line + '\n';
      if (line.trim() !== '') firstError ??= line.trim();
      out.verbose(`stderr ${line}`);
    });

    child.on('error', (err) => {
      clearTimeout(timer);
      out.error(`Couldn't start ${inv.command}: ${err.message}`);
      resolve(null);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve(code);
    });
  });

  const verdict = readVerdict(output);
  out.line('');
  if (verdict.kind === 'ok') {
    if (verdict.workspaces === 0) {
      out.warn(`${name} reached SpecX but sees no workspaces. Check it's signed in as the same user you use in the web app.`);
      printFixes(name, config.agent, configLabel);
      return 1;
    }
    out.ok(`${name} can use SpecX from this folder (${verdict.workspaces} workspace${verdict.workspaces === 1 ? '' : 's'}).`);
    const codexMayUpdate = config.args.some(
      (arg) => arg === '--dangerously-bypass-approvals-and-sandbox' || arg.includes('default_tools_approval_mode'),
    );
    if (config.agent === 'codex' && !codexMayUpdate) {
      // This check calls a read-only tool, so it can't see these refusals.
      out.warn("Codex refuses SpecX tools marked destructive (document updates, run context) unless your Codex settings approve them.");
    }
    out.line('Next: npx specx-cli runner' + (opts.file ? ` ${opts.file}` : ''));
    return 0;
  }
  if (verdict.kind === 'fail') {
    out.error(`${name} couldn't use SpecX: ${verdict.reason}`);
  } else if (timedOut) {
    out.error(`${name} didn't finish within ${TEST_TIMEOUT_MS / 60_000} minutes. It may be waiting for a sign-in or a permission prompt.`);
  } else {
    out.error(`${name} didn't confirm it can use SpecX (exit ${exitCode ?? 'unknown'}).`);
    if (firstError) out.line(`  ${name} said: ${redactSecrets(firstError).slice(0, 300)}`);
    out.line('  Run with --verbose to see all of its error output.');
  }
  printFixes(name, config.agent, configLabel);
  return 1;
}
