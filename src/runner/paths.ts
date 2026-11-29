import path from 'node:path';
import type { Ctx } from '../core/context.js';

/**
 * SpecX's own per-user folder: `~/.redoxsoft/specx`, or `SPECX_HOME` when set. Not `~/.specx`:
 * projects keep a `.specx/` folder too, and running in the home folder would mix the two.
 */
export function specxHome(ctx: Ctx): string {
  const override = ctx.env['SPECX_HOME'];
  if (override && override.trim() !== '') return override.trim();
  return path.join(ctx.homeDir, '.redoxsoft', 'specx');
}

/** Holds `runner-credentials.json`. */
export function configDir(ctx: Ctx): string {
  return specxHome(ctx);
}

export function logsDir(ctx: Ctx): string {
  return path.join(specxHome(ctx), 'logs', 'runner');
}

export const DEFAULT_CONFIG_PATH = '.specx/runner.toml';
