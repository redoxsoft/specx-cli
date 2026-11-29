import os from 'node:os';
import type { Ctx } from '../core/context.js';
import { ConfigError } from './config.js';
import { out, redactSecrets } from './console.js';
import { getServer, setServer } from './credentials.js';
import { ApiClient, RunnerApiError } from './http.js';
import type { RunnerHost } from './types.js';
import { RUNNER_VERSION } from './version.js';

export type LinkedComputer = {
  credential: string;
  computerId: string;
  ownerEmail: string | null;
};

const DEFAULT_POLL_SECONDS = 5;
const DEFAULT_EXPIRES_SECONDS = 600;
const SLOW_DOWN_EXTRA_SECONDS = 5;

const EXPIRED = 'The code expired. Run npx specx-cli runner again.';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function seconds(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

type Pairing = {
  deviceCode: string;
  userCode: string;
  verificationUri: string;
  intervalSeconds: number;
  expiresInSeconds: number;
};

function parsePairing(payload: unknown): Pairing {
  if (
    !isRecord(payload) ||
    typeof payload['deviceCode'] !== 'string' ||
    payload['deviceCode'].length === 0 ||
    typeof payload['userCode'] !== 'string' ||
    payload['userCode'].length === 0 ||
    typeof payload['verificationUri'] !== 'string' ||
    payload['verificationUri'].length === 0
  ) {
    throw new ConfigError('SpecX returned an unexpected link response.');
  }
  let intervalSeconds = seconds(payload['interval'], DEFAULT_POLL_SECONDS);
  if (intervalSeconds <= 0) intervalSeconds = DEFAULT_POLL_SECONDS;
  return {
    deviceCode: payload['deviceCode'],
    userCode: payload['userCode'],
    verificationUri: payload['verificationUri'],
    intervalSeconds,
    expiresInSeconds: seconds(payload['expiresIn'], DEFAULT_EXPIRES_SECONDS),
  };
}

function parseToken(payload: unknown): LinkedComputer {
  if (
    !isRecord(payload) ||
    typeof payload['credential'] !== 'string' ||
    payload['credential'].length === 0 ||
    typeof payload['computerId'] !== 'string' ||
    payload['computerId'].length === 0
  ) {
    throw new ConfigError('SpecX returned an unexpected link response.');
  }
  const owner = payload['ownerEmail'];
  const ownerEmail = typeof owner === 'string' || owner === null ? owner : null;
  return {
    credential: payload['credential'],
    computerId: payload['computerId'],
    ownerEmail,
  };
}

function ownerLabel(ownerEmail: string | null, credential: string): string {
  if (!ownerEmail || ownerEmail === credential || ownerEmail.includes(credential)) return 'your account';
  if (/srk_[A-Za-z0-9_-]{8,}/.test(ownerEmail)) return 'your account';
  return ownerEmail;
}

export async function ensureLinked(ctx: Ctx, server: { apiBase: string; appUrl: string }): Promise<LinkedComputer> {
  const existing = getServer(ctx, server.apiBase);
  if (existing && existing.credential) {
    return {
      credential: existing.credential,
      computerId: existing.computerId,
      ownerEmail: existing.ownerEmail,
    };
  }

  const client = new ApiClient(server.apiBase, null, ctx.fetch);
  const hostname = os.hostname();
  const host: RunnerHost = {
    hostname,
    os: process.platform,
    arch: process.arch,
  };

  const pairings = parsePairing(
    await client.request<unknown>('POST', '/runner/pairings', {
      host,
      runnerVersion: RUNNER_VERSION,
    }),
  );

  if (pairings.expiresInSeconds <= 0) {
    throw new ConfigError(EXPIRED);
  }

  const verificationUri = pairings.verificationUri.split(pairings.deviceCode).join('');
  out.line(`This computer isn't linked yet. Open  ${verificationUri}`);
  out.line(`and enter the code:                    ${pairings.userCode}`);
  out.line('Waiting…');

  let intervalSeconds = pairings.intervalSeconds;
  const deadline = Date.now() + pairings.expiresInSeconds * 1000;
  let warnedNetwork = false;

  while (Date.now() < deadline) {
    const waitMs = Math.min(intervalSeconds * 1000, deadline - Date.now());
    if (waitMs <= 0) break;
    await delay(waitMs);
    if (Date.now() >= deadline) break;

    try {
      const token = parseToken(
        await client.request<unknown>('POST', '/runner/pairings/token', {
          deviceCode: pairings.deviceCode,
        }),
      );

      setServer(ctx, server.apiBase, {
        credential: token.credential,
        computerId: token.computerId,
        ownerEmail: token.ownerEmail,
        runners: {},
      });

      out.ok(`Linked to ${ownerLabel(token.ownerEmail, token.credential)} on ${hostname}.`);
      return token;
    } catch (err) {
      if (err instanceof ConfigError) throw err;
      if (err instanceof RunnerApiError) {
        // Every pairing poll code from contracts §C / §E.
        if (err.code === 'authorization_pending') continue;
        if (err.code === 'slow_down') {
          intervalSeconds += SLOW_DOWN_EXTRA_SECONDS;
          continue;
        }
        if (err.code === 'access_denied') {
          throw new ConfigError('Linking was denied in SpecX.');
        }
        if (err.code === 'expired_token') {
          throw new ConfigError(EXPIRED);
        }
        if (err.code === 'network' || err.status === 0) {
          if (!warnedNetwork) {
            warnedNetwork = true;
            out.warn(`Network error: ${redactSecrets(err.message, [pairings.deviceCode])}. Retrying…`);
          }
          continue;
        }
        throw new ConfigError(redactSecrets(err.message, [pairings.deviceCode]));
      }
      const message = err instanceof Error ? err.message : String(err);
      throw new ConfigError(redactSecrets(message, [pairings.deviceCode]));
    }
  }

  throw new ConfigError(EXPIRED);
}
