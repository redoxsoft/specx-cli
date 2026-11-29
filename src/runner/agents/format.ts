const MAX_TEXT = 400;
const MAX_LINES = 20;
const MAX_BASH_COMMAND = 120;

function cutAt(text: string, max: number): string {
  if (text.length <= max) return text;
  return text.slice(0, max) + '…';
}

function capAt(text: string, max: number): string {
  if (text.length <= max) return text;
  if (max < 1) return '';
  return text.slice(0, max - 1) + '…';
}

function splitTextLines(text: string): string[] {
  const rawLines = text.split(/\r\n|\n|\r/);
  if (rawLines.length > 0 && rawLines[rawLines.length - 1] === '') {
    rawLines.pop();
  }
  return rawLines;
}

export function formatLines(prefix: string, text: string): string[] {
  if (typeof text !== 'string' || text.length === 0) {
    return [];
  }
  const rawLines = splitTextLines(text);
  if (rawLines.length === 0) {
    return [];
  }
  const hasMore = rawLines.length > MAX_LINES;
  const selected = rawLines.slice(0, MAX_LINES);
  const result = selected.map((line) => `${prefix}${cutAt(line, MAX_TEXT)}`);
  if (hasMore) {
    result.push(`${prefix}…`);
  }
  return result;
}

export function cutFirstLine(text: string): string {
  const line = text.split(/\r\n|\n|\r/, 1)[0] ?? '';
  return cutAt(line, MAX_TEXT);
}

export function toolLines(label: string): string[] {
  const lines = formatLines('tool   ', label);
  return lines.length > 0 ? lines : ['tool   '];
}

export function resultLines(event: Record<string, unknown>): string[] {
  const subtype = typeof event.subtype === 'string' ? cutFirstLine(event.subtype) : '';
  const lines = [`done   ${subtype}`];
  if (event.is_error) {
    const resStr =
      typeof event.result === 'string' ? event.result : event.result != null ? String(event.result) : '';
    const errLines = formatLines('error  ', resStr);
    lines.push(...(errLines.length > 0 ? errLines : ['error  ']));
  }
  return lines;
}

export function safePrintable(
  line: string,
  render: (event: Record<string, unknown>) => string[],
): string[] {
  let event: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(line);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return [];
    }
    event = parsed as Record<string, unknown>;
  } catch {
    return [line];
  }
  try {
    const rendered = render(event);
    if (!Array.isArray(rendered)) return [];
    const lines: string[] = [];
    for (const item of rendered) {
      if (typeof item === 'string') lines.push(item);
    }
    return lines;
  } catch {
    return [];
  }
}

export function toolLabel(name: string, input: unknown): string {
  if (name.startsWith('mcp__')) {
    const remainder = name.slice(5);
    const idx = remainder.indexOf('__');
    if (idx !== -1) {
      const server = remainder.slice(0, idx);
      const tool = remainder.slice(idx + 2);
      const serverParts = server.split('_').filter((part) => part.length > 0);
      const serverLabel = serverParts.length > 0 ? serverParts[serverParts.length - 1]! : server;
      return `${serverLabel} · ${tool}`;
    }
  }

  const inputObj = typeof input === 'object' && input !== null ? (input as Record<string, unknown>) : null;

  if (name === 'Bash' && inputObj && typeof inputObj.command === 'string') {
    return `Bash · ${capAt(inputObj.command, MAX_BASH_COMMAND)}`;
  }

  if (inputObj) {
    if (typeof inputObj.file_path === 'string' && inputObj.file_path.length > 0) {
      return `${name} · ${inputObj.file_path}`;
    }
    if (typeof inputObj.path === 'string' && inputObj.path.length > 0) {
      return `${name} · ${inputObj.path}`;
    }
  }

  return name;
}
