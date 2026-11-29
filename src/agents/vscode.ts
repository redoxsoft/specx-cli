import { copilotHome, copilotPaths, getPath } from '../core/platform.js';
import { createFileAgent } from './file-agent.js';
import type { Agent } from './types.js';

export const vscodeAgent: Agent = createFileAgent({
  id: 'vscode',
  name: 'VS Code / Copilot',
  aliases: ['code', 'code-insiders', 'copilot'],
  executables: ['code', 'code-insiders', 'copilot'],
  homeMarkers: (ctx) => [copilotHome(ctx)],
  wslServerDirs: (ctx) => {
    const p = getPath(ctx);
    return [p.join(ctx.homeDir, '.vscode-server'), p.join(ctx.homeDir, '.vscode-server-insiders')];
  },
  paths: copilotPaths,
  // Copilot's mcp-config.json lists the tools to enable per server; "*" turns on all of them.
  entry: (url) => ({ type: 'http', url, tools: ['*'] }),
  signInHint:
    'In VS Code, open Copilot Chat, start a session that uses SpecX, and complete sign-in when asked (or choose Authenticate in the session\'s server actions).',
});
