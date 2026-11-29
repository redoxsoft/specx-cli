import fs from 'node:fs';
import path from 'node:path';
import type { Ctx } from '../core/context.js';
import { configDir } from './paths.js';
import { ConfigError } from './config.js';

export type CredentialsFile = {
  version: 1;
  servers: Record<
    string /* apiBase */,
    {
      credential: string;
      computerId: string;
      ownerEmail: string | null;
      runners: Record<string /* runnerKey */, { runnerId: string; configName: string }>;
    }
  >;
};

export type ServerEntry = CredentialsFile['servers'][string];
export type RunnerEntry = ServerEntry['runners'][string];

export function runnerKey(config: { cwd: string; filePath: string }): string {
  return `${config.cwd}|${config.filePath}`;
}

function credentialsFilePath(ctx: Ctx): string {
  return path.join(configDir(ctx), 'runner-credentials.json');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseCredentials(value: unknown, filePath: string): CredentialsFile {
  if (!isRecord(value) || value['version'] !== 1 || !isRecord(value['servers'])) {
    throw new ConfigError(`Corrupt credentials file: ${filePath}`);
  }

  const servers: CredentialsFile['servers'] = {};
  for (const [apiBase, entry] of Object.entries(value['servers'])) {
    if (
      !isRecord(entry) ||
      typeof entry['credential'] !== 'string' ||
      typeof entry['computerId'] !== 'string' ||
      !(entry['ownerEmail'] === null || typeof entry['ownerEmail'] === 'string') ||
      !isRecord(entry['runners'])
    ) {
      throw new ConfigError(`Corrupt credentials file: ${filePath}`);
    }

    const runners: ServerEntry['runners'] = {};
    for (const [key, runner] of Object.entries(entry['runners'])) {
      if (!isRecord(runner) || typeof runner['runnerId'] !== 'string' || typeof runner['configName'] !== 'string') {
        throw new ConfigError(`Corrupt credentials file: ${filePath}`);
      }
      runners[key] = { runnerId: runner['runnerId'], configName: runner['configName'] };
    }

    servers[apiBase] = {
      credential: entry['credential'],
      computerId: entry['computerId'],
      ownerEmail: entry['ownerEmail'],
      runners,
    };
  }

  return { version: 1, servers };
}

export function readCredentials(ctx: Ctx): CredentialsFile {
  const filePath = credentialsFilePath(ctx);
  if (!fs.existsSync(filePath)) {
    return {
      version: 1,
      servers: {},
    };
  }

  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    return parseCredentials(JSON.parse(raw) as unknown, filePath);
  } catch (err) {
    if (err instanceof ConfigError) throw err;
    throw new ConfigError(`Corrupt credentials file: ${filePath}`);
  }
}

export function writeCredentials(ctx: Ctx, data: CredentialsFile): void {
  const dir = configDir(ctx);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  // chmod is not masked by umask, and it corrects a directory that already existed.
  fs.chmodSync(dir, 0o700);
  const targetPath = credentialsFilePath(ctx);
  const tempPath = path.join(
    dir,
    `.credentials.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`,
  );
  try {
    fs.writeFileSync(tempPath, JSON.stringify(data, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
    fs.chmodSync(tempPath, 0o600);
    fs.renameSync(tempPath, targetPath);
  } catch (err) {
    try {
      fs.unlinkSync(tempPath);
    } catch {
      // The temp file was never created, or already renamed.
    }
    throw err;
  }
}

export function getServer(ctx: Ctx, apiBase: string): ServerEntry | null {
  const creds = readCredentials(ctx);
  return creds.servers[apiBase] ?? null;
}

export function setServer(ctx: Ctx, apiBase: string, entry: ServerEntry): void {
  const creds = readCredentials(ctx);
  const existing = creds.servers[apiBase];
  creds.servers[apiBase] = {
    ...entry,
    runners: entry.runners ?? existing?.runners ?? {},
  };
  writeCredentials(ctx, creds);
}

export function removeServer(ctx: Ctx, apiBase: string): void {
  const creds = readCredentials(ctx);
  delete creds.servers[apiBase];
  writeCredentials(ctx, creds);
}

export function getRunner(ctx: Ctx, apiBase: string, key: string): RunnerEntry | null {
  const creds = readCredentials(ctx);
  return creds.servers[apiBase]?.runners[key] ?? null;
}

export function setRunner(ctx: Ctx, apiBase: string, key: string, value: RunnerEntry): void {
  const creds = readCredentials(ctx);
  const server = creds.servers[apiBase];
  if (!server) {
    throw new ConfigError(`Cannot set runner: server "${apiBase}" not found in credentials`);
  }
  if (!server.runners) {
    server.runners = {};
  }
  server.runners[key] = value;
  writeCredentials(ctx, creds);
}

export function removeRunner(ctx: Ctx, apiBase: string, key: string): void {
  const creds = readCredentials(ctx);
  const server = creds.servers[apiBase];
  if (server?.runners) {
    delete server.runners[key];
    writeCredentials(ctx, creds);
  }
}
