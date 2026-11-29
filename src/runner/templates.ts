export type StarterFile = {
  id: string;
  agent: 'claude' | 'codex' | 'cursor' | 'custom';
  label: string;
  toml: string;
};

export const STARTER_FILES: StarterFile[] = [
  {
    id: 'claude-edit',
    agent: 'claude',
    label: 'Edit files, allow SpecX + git tools',
    toml: `# SpecX runner config. Save as .specx/runner.toml in your project.
# First check your agent can use SpecX from that folder: npx specx-cli runner test
# Then start the runner: npx specx-cli runner
# Optional: name = "…", labels = ["…"], cwd = ".", timeout_minutes = 120

# claude — "Edit files, allow SpecX + git tools"
# --allowedTools lets Claude use SpecX without asking. The first pattern matches the SpecX
# plugin, the second a server added with "claude mcp add specx". Keep both.
agent = "claude"
args  = ["--permission-mode", "acceptEdits", "--allowedTools", "mcp__plugin_specx_specx__*", "mcp__specx__*", "Bash(git:*)"]
`,
  },
  {
    id: 'claude-skip',
    agent: 'claude',
    label: 'Skip all permission prompts',
    toml: `# SpecX runner config. Save as .specx/runner.toml in your project.
# First check your agent can use SpecX from that folder: npx specx-cli runner test
# Then start the runner: npx specx-cli runner
# Optional: name = "…", labels = ["…"], cwd = ".", timeout_minutes = 120

# claude — "Skip all permission prompts"
agent = "claude"
args  = ["--dangerously-skip-permissions"]
`,
  },
  {
    id: 'codex-sandbox',
    agent: 'codex',
    label: 'Workspace sandbox, SpecX tools allowed',
    toml: `# SpecX runner config. Save as .specx/runner.toml in your project.
# First check your agent can use SpecX from that folder: npx specx-cli runner test
# Then start the runner: npx specx-cli runner
# Optional: name = "…", labels = ["…"], cwd = ".", timeout_minutes = 120

# codex — "Workspace sandbox, SpecX tools allowed"
# The -c setting lets Codex use the SpecX plugin's tools without asking; nothing else changes.
# For a server you added yourself as "specx", use mcp_servers.specx instead of
# plugins.specx@redoxsoft.mcp_servers.specx.
agent = "codex"
args  = ["--sandbox", "workspace-write", "-c", 'plugins.specx@redoxsoft.mcp_servers.specx.default_tools_approval_mode="approve"']
`,
  },
  {
    id: 'codex-bypass',
    agent: 'codex',
    label: 'Bypass sandbox and approvals',
    toml: `# SpecX runner config. Save as .specx/runner.toml in your project.
# First check your agent can use SpecX from that folder: npx specx-cli runner test
# Then start the runner: npx specx-cli runner
# Optional: name = "…", labels = ["…"], cwd = ".", timeout_minutes = 120

# codex — "Bypass sandbox and approvals"
agent = "codex"
args  = ["--dangerously-bypass-approvals-and-sandbox"]
`,
  },
  {
    id: 'cursor-force',
    agent: 'cursor',
    label: 'Allow all tools',
    toml: `# SpecX runner config. Save as .specx/runner.toml in your project.
# First check your agent can use SpecX from that folder: npx specx-cli runner test
# Then start the runner: npx specx-cli runner
# Optional: name = "…", labels = ["…"], cwd = ".", timeout_minutes = 120

# cursor — "Allow all tools"
agent = "cursor"
args  = ["--force"]
`,
  },
  {
    id: 'custom',
    agent: 'custom',
    label: 'Any command',
    toml: `# SpecX runner config. Save as .specx/runner.toml in your project.
# First check your agent can use SpecX from that folder: npx specx-cli runner test
# Then start the runner: npx specx-cli runner
# Optional: name = "…", labels = ["…"], cwd = ".", timeout_minutes = 120

# custom — "Any command"
# {prompt} is replaced by the prompt. Without it, the prompt goes on stdin.
command = ["my-agent", "--message", "{prompt}"]
`,
  },
];
