import type { BuiltInAgent, Invocation } from './types.js';
import { cutFirstLine, formatLines, resultLines, safePrintable, toolLabel, toolLines } from './format.js';

// Flags checked against claude 2.1.332 on 2026-11-28; re-check before each release.
export const claudeAgent: BuiltInAgent = {
  command: 'claude',
  ownedFlags: ['-p', '--print', '--output-format', '--input-format', '--verbose'],
  build(prompt: string, userArgs: string[]): Omit<Invocation, 'printable'> {
    return {
      command: 'claude',
      args: ['-p', '--output-format', 'stream-json', '--verbose', ...userArgs],
      stdin: prompt,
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
            } else if (rec.type === 'tool_use' && typeof rec.name === 'string') {
              lines.push(...toolLines(toolLabel(rec.name, rec.input)));
            }
          }
        }
        return lines;
      }

      if (obj.type === 'user') {
        const message =
          typeof obj.message === 'object' && obj.message !== null ? (obj.message as Record<string, unknown>) : null;
        const contentList = Array.isArray(message?.content)
          ? (message.content as unknown[])
          : Array.isArray(obj.content)
            ? (obj.content as unknown[])
            : [];

        const lines: string[] = [];
        for (const item of contentList) {
          if (typeof item === 'object' && item !== null) {
            const rec = item as Record<string, unknown>;
            if (rec.is_error === true) {
              lines.push(`error  ${cutFirstLine(contentText(rec.content))}`);
            }
          }
        }
        return lines;
      }

      if (obj.type === 'result') return resultLines(obj);
      return [];
    });
  },
};

function contentText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (typeof content === 'number' || typeof content === 'boolean') return String(content);
  if (Array.isArray(content)) {
    for (const sub of content) {
      if (typeof sub === 'string') return sub;
      if (typeof sub === 'object' && sub !== null) {
        const subRec = sub as Record<string, unknown>;
        if (typeof subRec.text === 'string') return subRec.text;
      }
    }
    return '';
  }
  if (content != null && typeof content === 'object') {
    const rec = content as Record<string, unknown>;
    if (typeof rec.text === 'string') return rec.text;
    return '';
  }
  if (content != null) return String(content);
  return '';
}
