import { antigravityPaths, getPath } from '../core/platform.js';
import { createFileAgent } from './file-agent.js';
import type { Agent } from './types.js';

export const antigravityAgent: Agent = createFileAgent({
  id: 'antigravity',
  name: 'Antigravity',
  aliases: ['agy'],
  executables: ['agy'],
  // ~/.gemini/config is where Antigravity keeps its MCP config; the other two are the IDE's and
  // the CLI's own folders, which exist before any MCP server has been added.
  homeMarkers: (ctx) => {
    const p = getPath(ctx);
    return [
      p.join(ctx.homeDir, '.gemini', 'config'),
      p.join(ctx.homeDir, '.gemini', 'antigravity'),
      p.join(ctx.homeDir, '.gemini', 'antigravity-cli'),
    ];
  },
  paths: antigravityPaths,
  entry: (url) => ({ serverUrl: url }),
  signInHint:
    'In Antigravity, open the MCP servers list (/mcp in the CLI, or Customizations → Installed → MCP Servers in the app) and choose Authenticate for specx.',
});
