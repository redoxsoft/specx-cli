import type { Ctx } from '../../core/context.js';
import { findExecutable } from '../../core/which.js';
import type { ResolvedConfig } from '../config.js';
import { ConfigError } from '../config.js';
import { claudeAgent } from './claude.js';
import { codexAgent } from './codex.js';
import { cursorAgent } from './cursor.js';
import { buildCustom } from './custom.js';
import type { BuiltInAgent, Invocation } from './types.js';

export * from './types.js';
export { buildCustom } from './custom.js';
export { claudeAgent } from './claude.js';
export { codexAgent } from './codex.js';
export { cursorAgent } from './cursor.js';

export const BUILTIN_AGENTS: Record<'claude' | 'codex' | 'cursor', BuiltInAgent> = {
  claude: claudeAgent,
  codex: codexAgent,
  cursor: cursorAgent,
};

export function buildInvocation(config: ResolvedConfig, prompt: string): Invocation {
  if (config.kind === 'builtin') {
    const agentName = config.agent;
    const agent = agentName ? BUILTIN_AGENTS[agentName] : undefined;
    if (!agent) {
      throw new ConfigError(`Unknown agent: ${String(agentName)}`);
    }
    const built = agent.build(prompt, config.args);
    return {
      ...built,
      printable: (line: string): string[] => agent.printable(line),
    };
  } else {
    return buildCustom(config.command!, prompt);
  }
}

export function checkAgentConfig(ctx: Ctx, config: ResolvedConfig): void {
  if (config.kind === 'builtin') {
    const agentName = config.agent;
    const agent = agentName ? BUILTIN_AGENTS[agentName] : undefined;
    if (!agent) {
      throw new ConfigError(`Unknown agent: ${String(agentName)}`);
    }

    for (const arg of config.args) {
      for (const flag of agent.ownedFlags) {
        if (arg === flag || arg.startsWith(flag + '=')) {
          throw new ConfigError(
            `args: "${arg}" is managed by specx-cli for ${agentName}. Remove it, or use command = [...] for full control.`,
          );
        }
      }
    }

    if (!findExecutable(ctx, agent.command)) {
      throw new ConfigError(
        `${agent.command} isn't on your PATH. Install it, or point command at it.`,
      );
    }
  } else {
    const cmd = config.command;
    if (!cmd || cmd.length === 0) {
      throw new ConfigError('command cannot be empty');
    }
    const executable = cmd[0]!;
    if (!findExecutable(ctx, executable)) {
      throw new ConfigError(
        `${executable} isn't on your PATH. Install it, or point command at it.`,
      );
    }
  }
}

function quoteArg(arg: string): string {
  return arg.includes(' ') ? `"${arg}"` : arg;
}

export function describeCommand(config: ResolvedConfig): string {
  const invocation = buildInvocation(config, '<prompt>');
  const parts = [invocation.command, ...invocation.args].map(quoteArg);
  const cmdLine = parts.join(' ');
  return invocation.stdin !== null ? `${cmdLine} (prompt on stdin)` : cmdLine;
}
