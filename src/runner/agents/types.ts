export type Invocation = {
  command: string; // executable name or path
  args: string[]; // never passed through a shell
  stdin: string | null; // written to the child's stdin, then stdin is closed; null = close stdin at once
  printable: (line: string) => string[]; // one stdout line → zero or more console lines
};

export interface BuiltInAgent {
  command: string; // default executable
  ownedFlags: string[]; // flags the runner sets; the user may not
  build(prompt: string, userArgs: string[]): Omit<Invocation, 'printable'>;
  printable(line: string): string[];
}
