import type { BuiltInAgent, Invocation } from './types.js';
import { formatLines, resultLines, safePrintable, toolLines } from './format.js';

// Flags checked against cursor-agent 2026.11.22-e9042b2 on 2026-11-28; re-check before each release.
export const cursorAgent: BuiltInAgent = {
  command: 'cursor-agent',
  ownedFlags: ['-p', '--print', '--output-format'],
  build(prompt: string, userArgs: string[]): Omit<Invocation, 'printable'> {
    return {
      command: 'cursor-agent',
      args: ['-p', '--output-format', 'stream-json', ...userArgs, prompt],
      stdin: null,
    };
  },
  printable(line: string): string[] {
    return safePrintable(line, (obj) => {
      if (obj.type === 'assistant') {
        const message =
          typeof obj.message === 'object' && obj.message !== null ? (obj.message as Record<string, unknown>) : null;
        const contentList = Array.isArray(message?.content)
          ? (message.content as unknown[])
          : Array.isArray(obj.content)
            ? (obj.content as unknown[])
            : [];

        const lines: string[] = [];
        for (const block of contentList) {
          if (typeof block === 'object' && block !== null) {
            const rec = block as Record<string, unknown>;
            if (rec.type === 'text' && typeof rec.text === 'string') {
              lines.push(...formatLines('agent  ', rec.text));
            }
          }
        }
        return lines;
      }

      if (obj.type === 'tool_call' && obj.subtype === 'started') {
        const toolCall =
          typeof obj.tool_call === 'object' && obj.tool_call !== null
            ? (obj.tool_call as Record<string, unknown>)
            : null;
        if (!toolCall) return [];

        const lines: string[] = [];
        for (const key of Object.keys(toolCall)) {
          // The same object also carries fields that aren't calls (toolCallId, startedAtMs, …).
          if (!key.endsWith('ToolCall')) continue;
          const name = key.slice(0, -'ToolCall'.length);
          const callVal =
            typeof toolCall[key] === 'object' && toolCall[key] !== null
              ? (toolCall[key] as Record<string, unknown>)
              : null;
          const args =
            typeof callVal?.args === 'object' && callVal.args !== null
              ? (callVal.args as Record<string, unknown>)
              : null;
          const command =
            args && typeof args.command === 'string' && args.command.length > 0 ? args.command : null;
          lines.push(...toolLines(command === null ? name : `${name} · ${command}`));
        }
        return lines;
      }

      if (obj.type === 'result') return resultLines(obj);
      return [];
    });
  },
};
