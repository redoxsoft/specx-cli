import type { BuiltInAgent, Invocation } from './types.js';
import { formatLines, safePrintable, toolLines } from './format.js';

// Flags checked against codex 0.166.0 on 2026-11-28; re-check before each release.
export const codexAgent: BuiltInAgent = {
  command: 'codex',
  ownedFlags: ['--json', '--experimental-json'],
  build(prompt: string, userArgs: string[]): Omit<Invocation, 'printable'> {
    return {
      command: 'codex',
      args: ['exec', '--json', ...userArgs, '-'],
      stdin: prompt,
    };
  },
  printable(line: string): string[] {
    return safePrintable(line, (obj) => {
      if (obj.type === 'item.completed') {
        const item = typeof obj.item === 'object' && obj.item !== null ? (obj.item as Record<string, unknown>) : null;
        if (!item) return [];

        if (item.type === 'agent_message' && typeof item.text === 'string') {
          return formatLines('agent  ', item.text);
        }
        if (item.type === 'command_execution') {
          const cmd = commandText(item.command);
          if (cmd === null) return [];
          return toolLines(`shell · ${cmd}`);
        }
        if (item.type === 'mcp_tool_call') {
          const server = typeof item.server === 'string' ? item.server : '';
          const tool = typeof item.tool === 'string' ? item.tool : '';
          return toolLines(`${server} · ${tool}`);
        }
        return [];
      }

      if (obj.type === 'error') {
        const msg = typeof obj.message === 'string' ? obj.message : obj.message != null ? String(obj.message) : '';
        return formatLines('error  ', msg);
      }

      if (obj.type === 'turn.completed') {
        return ['done   turn completed'];
      }

      const msg = typeof obj.msg === 'object' && obj.msg !== null ? (obj.msg as Record<string, unknown>) : null;
      if (msg) {
        if (msg.type === 'agent_message' && typeof msg.message === 'string') {
          return formatLines('agent  ', msg.message);
        }
        if (msg.type === 'exec_command_begin') {
          return toolLines(`shell · ${commandText(msg.command) ?? ''}`);
        }
        if (msg.type === 'mcp_tool_call_begin') {
          const inv =
            typeof msg.invocation === 'object' && msg.invocation !== null
              ? (msg.invocation as Record<string, unknown>)
              : null;
          if (inv) {
            const server = typeof inv.server === 'string' ? inv.server : '';
            const tool = typeof inv.tool === 'string' ? inv.tool : '';
            return toolLines(`${server} · ${tool}`);
          }
          return [];
        }
        if (msg.type === 'error') {
          const errorMsg =
            typeof msg.message === 'string' ? msg.message : msg.message != null ? String(msg.message) : '';
          return formatLines('error  ', errorMsg);
        }
      }

      return [];
    });
  },
};

function commandText(value: unknown): string | null {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map((part) => String(part)).join(' ');
  return null;
}
