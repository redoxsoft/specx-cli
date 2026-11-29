export const STARTER_FILES: {
  id: string;
  agent: 'claude' | 'codex' | 'cursor' | 'custom';
  label: string;
  toml: string;
}[] = [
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
    id: 'codex-auto',
    agent: 'codex',
    label: 'Workspace write, no approvals',
    toml: `# SpecX runner config. Save as .specx/runner.toml in your project.
# First check your agent can use SpecX from that folder: npx specx-cli runner test
# Then start the runner: npx specx-cli runner
# Optional: name = "…", labels = ["…"], cwd = ".", timeout_minutes = 120

# codex — "Workspace write, no approvals"
agent = "codex"
args  = ["--full-auto"]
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
