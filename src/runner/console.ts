import { styleText } from 'node:util';
import type { IO } from '../commands/io.js';

let verboseEnabled = false;
let colorEnabled = false;

function writeOut(text: string): void {
  console.log(text.endsWith('\n') ? text.slice(0, -1) : text);
}

function writeErr(text: string): void {
  console.error(text.endsWith('\n') ? text.slice(0, -1) : text);
}

let writeLine = writeOut;
let writeError = writeErr;

/** Point runner output at the CLI's IO, and color from `ctx.isTTY` (not the real stdout). */
export function bindConsole(io: IO, isTTY: boolean): void {
  colorEnabled = isTTY;
  writeLine = (text: string): void => {
    io.out(text);
  };
  writeError = (text: string): void => {
    io.err(text);
  };
}

export function setVerbose(enabled: boolean): void {
  verboseEnabled = enabled;
}

export function isVerbose(): boolean {
  return verboseEnabled;
}

export function time(date = new Date()): string {
  const pad = (n: number) => n.toString().padStart(2, '0');
  return `[${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}]`;
}

export function green(text: string): string {
  return colorEnabled ? styleText('green', text, { validateStream: false }) : text;
}

export function yellow(text: string): string {
  return colorEnabled ? styleText('yellow', text, { validateStream: false }) : text;
}

export function red(text: string): string {
  return colorEnabled ? styleText('red', text, { validateStream: false }) : text;
}

export function dim(text: string): string {
  return colorEnabled ? styleText('dim', text, { validateStream: false }) : text;
}

const CREDENTIAL = /srk_[A-Za-z0-9_-]{8,}/g;

/** Strip computer credentials and any other secret values before they can be printed. */
export function redactSecrets(text: string, extras: readonly string[] = []): string {
  let redacted = text.replace(CREDENTIAL, '[redacted]');
  for (const extra of extras) {
    if (extra.length >= 8) redacted = redacted.split(extra).join('[redacted]');
  }
  return redacted;
}

export const out = {
  line(text: string): void {
    writeLine(`${text}\n`);
  },

  ok(text: string): void {
    writeLine(`${green('✓')} ${text}\n`);
  },

  warn(text: string): void {
    writeLine(`${yellow('!')} ${text}\n`);
  },

  error(text: string): void {
    writeError(`${red('✕')} ${text}\n`);
  },

  listening(): void {
    writeLine(`${green('●')} listening…   Ctrl+C to stop\n`);
  },

  agent(text: string): void {
    const indent = ' '.repeat(11);
    const lines = text.split('\n');
    for (const l of lines) {
      writeLine(`${indent}${l}\n`);
    }
  },

  verbose(text: string): void {
    if (verboseEnabled) {
      writeLine(`${dim(text)}\n`);
    }
  },
};
