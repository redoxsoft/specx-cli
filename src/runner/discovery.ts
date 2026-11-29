import type { Ctx } from '../core/context.js';
import { ConfigError } from './config.js';

export type DiscoveryResult = {
  apiBase: string;
  appUrl: string;
  minRunnerVersion: string | null;
};

export async function discover(ctx: Ctx, server: string): Promise<DiscoveryResult> {
  const cleanServer = server.replace(/\/+$/, '');
  const appUrl = cleanServer;
  const wellKnownUrl = `${cleanServer}/.well-known/specx-runner.json`;

  try {
    const res = await ctx.fetch(wellKnownUrl, {
      signal: AbortSignal.timeout(10_000),
    });

    if (!res.ok) {
      throw new Error(`HTTP ${res.status} ${res.statusText}`);
    }

    const data = (await res.json()) as { apiBase?: unknown; minRunnerVersion?: unknown };
    if (!data || typeof data !== 'object') {
      throw new Error('Invalid JSON response');
    }

    if (typeof data.apiBase !== 'string') {
      throw new Error('Missing or invalid apiBase');
    }

    let url: URL;
    try {
      // A relative apiBase (e.g. "/apis/v1") is served from the same origin as the web app.
      url = new URL(data.apiBase, `${cleanServer}/`);
    } catch {
      throw new Error(`apiBase is not a valid URL: ${data.apiBase}`);
    }

    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      throw new Error(`apiBase must use http or https: ${data.apiBase}`);
    }

    const apiBase = url.toString().replace(/\/+$/, '');
    const minRunnerVersion = typeof data.minRunnerVersion === 'string' ? data.minRunnerVersion : null;

    return {
      apiBase,
      appUrl,
      minRunnerVersion,
    };
  } catch (err) {
    throw new ConfigError(`Can't reach SpecX at ${server}: ${failureReason(err)}`);
  }
}

function failureReason(err: unknown): string {
  if (!(err instanceof Error)) return String(err);
  const cause = err.cause;
  if (err.message === 'fetch failed' && cause instanceof Error && cause.message) {
    return cause.message;
  }
  return err.message;
}
