import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parse } from 'smol-toml';
import { DEFAULT_CONFIG_PATH } from './paths.js';

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

export class ConfigMissingError extends ConfigError {
  readonly filePath: string;

  constructor(filePath: string, message = `No ${filePath} here.`) {
    super(message);
    this.name = 'ConfigMissingError';
    this.filePath = filePath;
  }
}

export type ResolvedConfig = {
  filePath: string;        // realpath of the config file
  cwd: string;             // realpath of the working folder
  kind: 'builtin' | 'custom';
  agent: 'claude' | 'codex' | 'cursor' | null;
  args: string[];          // built-in only
  command: string[] | null;// custom only
  name: string;            // resolved, trimmed, inner whitespace collapsed, ≤ 64 chars (error if empty)
  configName: string;      // same as name (kept separately for rename tracking)
  labels: string[];
  timeoutMinutes: number;
  agentLabel: string;      // claude → "Claude Code", codex → "Codex", cursor → "Cursor", custom → basename(command[0])
  commandName: string;     // claude → "claude", codex → "codex", cursor → "cursor-agent", custom → basename(command[0])
};

/** The server's limit for a runner name. */
const MAX_NAME_LENGTH = 64;

const KNOWN_KEYS = ['agent', 'args', 'command', 'name', 'labels', 'cwd', 'timeout_minutes'];

function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () => Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i]![0] = i;
  for (let j = 0; j <= n; j++) dp[0]![j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      if (a[i - 1] === b[j - 1]) {
        dp[i]![j] = dp[i - 1]![j - 1]!;
      } else {
        dp[i]![j] = 1 + Math.min(dp[i - 1]![j]!, dp[i]![j - 1]!, dp[i - 1]![j - 1]!);
      }
    }
  }
  return dp[m]![n]!;
}

function isEnoent(err: unknown): boolean {
  return typeof err === 'object' && err !== null && 'code' in err && err.code === 'ENOENT';
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** `startedIn` is the directory the process was started in. `cwd` in the config is relative to this, not to the config file. */
export function loadConfig(filePath: string | undefined, startedIn: string): ResolvedConfig {
  const targetPath = filePath ?? DEFAULT_CONFIG_PATH;
  const resolvedPath = path.resolve(startedIn, targetPath);

  let realConfigPath: string;
  try {
    const stat = fs.statSync(resolvedPath);
    if (!stat.isFile()) {
      throw new ConfigError(`Config path is not a file: ${targetPath}`);
    }
    realConfigPath = fs.realpathSync(resolvedPath);
  } catch (err) {
    if (err instanceof ConfigError) throw err;
    if (isEnoent(err)) throw new ConfigMissingError(targetPath);
    throw new ConfigError(`Can't read ${targetPath}: ${errorText(err)}`);
  }

  let content: string;
  try {
    content = fs.readFileSync(realConfigPath, 'utf8');
  } catch (err) {
    if (isEnoent(err)) throw new ConfigMissingError(targetPath);
    throw new ConfigError(`Can't read ${targetPath}: ${errorText(err)}`);
  }
  let raw: Record<string, unknown>;
  try {
    const parsed = parse(content);
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('Config root must be a TOML table');
    }
    raw = parsed as Record<string, unknown>;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new ConfigError(`TOML error: ${msg}`);
  }

  // Check for unknown keys
  for (const key of Object.keys(raw)) {
    if (!KNOWN_KEYS.includes(key)) {
      let closest: string | null = null;
      let minDistance = Infinity;
      for (const known of KNOWN_KEYS) {
        const d = levenshtein(key, known);
        if (d < minDistance) {
          minDistance = d;
          closest = known;
        }
      }
      if (minDistance <= 2 && closest) {
        throw new ConfigError(`unknown field "${key}"; did you mean "${closest}"?`);
      }
      throw new ConfigError(`unknown field "${key}"`);
    }
  }

  // Exactly one of agent or command
  if (raw['agent'] !== undefined && raw['command'] !== undefined) {
    throw new ConfigError('Use either agent or command, not both.');
  }
  if (raw['agent'] === undefined && raw['command'] === undefined) {
    throw new ConfigError('Set agent = "claude" (or codex, cursor), or command = [...] for any other CLI.');
  }

  const kind = raw['agent'] !== undefined ? 'builtin' : 'custom';

  // Validate agent
  let agent: 'claude' | 'codex' | 'cursor' | null = null;
  if (kind === 'builtin') {
    const agentVal = raw['agent'];
    if (agentVal !== 'claude' && agentVal !== 'codex' && agentVal !== 'cursor') {
      throw new ConfigError('agent must be "claude", "codex", or "cursor"');
    }
    agent = agentVal;
  }

  // Validate args
  let args: string[] = [];
  if (raw['args'] !== undefined) {
    if (kind !== 'builtin') {
      throw new ConfigError('args can only be used with agent');
    }
    const argsVal = raw['args'];
    if (!Array.isArray(argsVal) || !argsVal.every((item) => typeof item === 'string')) {
      throw new ConfigError('args must be an array of strings');
    }
    for (const item of argsVal) {
      if (item.includes('{prompt}')) {
        throw new ConfigError('args cannot contain {prompt}');
      }
    }
    args = [...argsVal];
  }

  // Validate command
  let command: string[] | null = null;
  if (kind === 'custom') {
    const cmdVal = raw['command'];
    if (!Array.isArray(cmdVal) || cmdVal.length === 0 || !cmdVal.every((item) => typeof item === 'string')) {
      throw new ConfigError('command must be a non-empty array of strings');
    }
    let promptExactCount = 0;
    for (const item of cmdVal) {
      if (item === '{prompt}') {
        promptExactCount++;
      } else if (item.includes('{prompt}')) {
        throw new ConfigError('"{prompt}" inside a longer argument is not allowed; must be an exact argument');
      }
    }
    if (promptExactCount > 1) {
      throw new ConfigError('command can contain at most one exact "{prompt}" argument');
    }
    command = [...cmdVal];
  }

  // Validate cwd
  const cwdVal = raw['cwd'] !== undefined ? raw['cwd'] : '.';
  if (typeof cwdVal !== 'string') {
    throw new ConfigError('cwd must be a string');
  }
  const resolvedCwd = path.resolve(startedIn, cwdVal);
  let realCwd: string;
  try {
    const stat = fs.statSync(resolvedCwd);
    if (!stat.isDirectory()) {
      throw new ConfigError(`cwd is not a directory: ${cwdVal}`);
    }
    realCwd = fs.realpathSync(resolvedCwd);
  } catch (err) {
    if (err instanceof ConfigError) throw err;
    if (isEnoent(err)) throw new ConfigError(`cwd directory does not exist: ${cwdVal}`);
    throw new ConfigError(`Cannot access cwd: ${cwdVal}`);
  }

  // Validate timeout_minutes
  const timeoutVal = raw['timeout_minutes'] !== undefined ? raw['timeout_minutes'] : 120;
  if (typeof timeoutVal !== 'number' || !Number.isInteger(timeoutVal) || timeoutVal < 1 || timeoutVal > 1440) {
    throw new ConfigError('timeout_minutes must be an integer between 1 and 1440');
  }
  const timeoutMinutes = timeoutVal;

  // Validate labels
  const labelsVal = raw['labels'] !== undefined ? raw['labels'] : [];
  if (!Array.isArray(labelsVal) || !labelsVal.every((item) => typeof item === 'string')) {
    throw new ConfigError('labels must be an array of strings');
  }
  if (labelsVal.length > 20) {
    throw new ConfigError('labels cannot have more than 20 items');
  }
  for (const label of labelsVal) {
    if (label.length < 1 || label.length > 40) {
      throw new ConfigError('each label must be between 1 and 40 characters');
    }
  }
  const labels = [...labelsVal];

  // Validate and resolve name
  const nameTemplate = raw['name'] !== undefined ? raw['name'] : '{host}-{agent}-{folder}';
  if (typeof nameTemplate !== 'string') {
    throw new ConfigError('name must be a string');
  }
  const folderValue = path.basename(realCwd);
  const agentValue = kind === 'builtin' ? (agent as string) : path.basename(command![0]!);
  const placeholders: Record<string, string> = {
    host: os.hostname().split('.')[0] ?? '',
    user: os.userInfo().username,
    folder: folderValue,
    agent: agentValue,
  };

  // Function replacer: replacement text is literal (`$` is not a pattern) and is not scanned again.
  let resolvedName = nameTemplate
    .replace(/\{([^}]+)\}/g, (_original, ph: string) => {
      const value = placeholders[ph];
      if (value === undefined) {
        throw new ConfigError(`Unknown placeholder "{${ph}}" in name`);
      }
      return value;
    })
    .trim()
    .replace(/\s+/g, ' ');

  // A long hostname (common on managed or CI machines) must not make our own default name invalid.
  if (raw['name'] === undefined && resolvedName.length > MAX_NAME_LENGTH) {
    const host = placeholders['host'] ?? '';
    const room = MAX_NAME_LENGTH - (resolvedName.length - host.length);
    resolvedName = room > 0
      ? `${host.slice(0, room)}${resolvedName.slice(host.length)}`
      : resolvedName.slice(0, MAX_NAME_LENGTH).trim();
  }

  if (resolvedName.length === 0) {
    throw new ConfigError('name cannot be empty');
  }
  if (resolvedName.length > MAX_NAME_LENGTH) {
    throw new ConfigError(`name must be at most ${MAX_NAME_LENGTH} characters (got ${resolvedName.length})`);
  }

  // Derive agentLabel and commandName
  let agentLabel: string;
  let commandName: string;
  if (kind === 'builtin') {
    if (agent === 'claude') {
      agentLabel = 'Claude Code';
      commandName = 'claude';
    } else if (agent === 'codex') {
      agentLabel = 'Codex';
      commandName = 'codex';
    } else {
      agentLabel = 'Cursor';
      commandName = 'cursor-agent';
    }
  } else {
    const base = path.basename(command![0]!);
    agentLabel = base;
    commandName = base;
  }

  return {
    filePath: realConfigPath,
    cwd: realCwd,
    kind,
    agent,
    args,
    command,
    name: resolvedName,
    configName: resolvedName,
    labels,
    timeoutMinutes,
    agentLabel,
    commandName,
  };
}
