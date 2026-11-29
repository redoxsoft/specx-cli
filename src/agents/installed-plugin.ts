import { isOlder } from '../core/version.js';

/** What `init` says about a SpecX plugin that's already there. It never updates it; `update` does. */
export function installedPlugin(version: string | undefined, available: string): string {
  if (!version) return 'SpecX is already installed';
  if (!isOlder(version, available)) return `SpecX ${version} is already installed`;
  return `SpecX ${version} is installed; ${available} is available: run \`npx specx-cli@latest update\``;
}
