import type { Invocation } from './types.js';

export function buildCustom(command: string[], prompt: string): Invocation {
  const executable = command[0]!;
  const rest = command.slice(1);
  const promptIdx = rest.indexOf('{prompt}');
  let args: string[];
  let stdin: string | null;

  if (promptIdx !== -1) {
    args = rest.map((arg, idx) => (idx === promptIdx ? prompt : arg));
    stdin = null;
  } else {
    args = [...rest];
    stdin = prompt;
  }

  return {
    command: executable,
    args,
    stdin,
    printable: (line: string): string[] => [line],
  };
}
