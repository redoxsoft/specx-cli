# specx-cli

Set up [SpecX](https://specx.redoxsoft.com) in your coding agents with one command.

```bash
npx specx-cli@latest init
```

It finds the agents on your machine (Claude Code, Codex, Cursor, Antigravity, VS Code / Copilot), shows exactly what it will change, and asks before changing anything. Then sign in once in each agent and run `/specx setup` there to choose a workspace.

**What's set up where:** `init` adds SpecX to your agents for your user, so it works in every project, and you sign in once per agent (`cursor-agent` keeps its sign-in per project folder: run it there, type `/mcp list`, choose `specx`, then Login). `/specx setup` is per project: it saves that project's workspace in `.specx/settings.json` (a personal file; keep it out of git). To add SpecX only to one project, or to another agent, see <https://specx.redoxsoft.com/docs/connect#what-is-set-up-where>.

| Command | What it does |
| --- | --- |
| `npx specx-cli@latest init` | Set up SpecX in the agents you pick |
| `npx specx-cli@latest status` | Show what's installed, which version, and anything that needs attention |
| `npx specx-cli@latest update` | Update SpecX in the agents you pick |
| `npx specx-cli@latest remove` | Remove SpecX from the agents you pick |
| `npx specx-cli@latest runner` | Run pipelines from SpecX on this computer (see [Runner reference](#runner-reference)) |

Options: `--agent claude,codex,cursor,agy,code,copilot`, `--yes` (no questions), `--dry-run` (show the plan, change nothing), `--json` (status only).

Always run it with `@latest`: without it, `npx` may reuse an older copy it cached earlier.

## What it changes

- **Claude Code** and **Codex**: it uses their own commands to add the Redoxsoft plugin marketplace and install the SpecX plugin.
- **Cursor**: it adds a `specx` entry to `~/.cursor/mcp.json` (keeping your comments and other servers) and copies the SpecX skill to `~/.cursor/skills/specx/`. Cursor can also load the SpecX plugin installed in Claude Code, listed as `Specx (plugin)`: sign in to the `specx` entry and, if you like, disable the other.
- **Antigravity**: it adds a `specx` entry to `~/.gemini/config/mcp_config.json` (keeping your comments and other servers) and copies the SpecX skill to `~/.gemini/config/skills/specx/`.
- **VS Code / Copilot** (also VS Code Insiders): it adds a `specx` entry with all its tools enabled (`"tools": ["*"]`) to `~/.copilot/mcp-config.json` or `$COPILOT_HOME/mcp-config.json` (keeping your comments and other servers) and copies the SpecX skill to that Copilot home's `skills/specx/`.

On WSL, a VS Code or Cursor that is only installed on Windows is left alone, because it reads its Windows-side configuration. If you use it through Remote-WSL (there's a `~/.vscode-server` or `~/.cursor-server` folder), it's set up on the Linux side, which is where the agent runs.

Setup (`init`, `status`, `update`, `remove`) never reads or stores your sign-in tokens or API keys. Before changing a config file it saves a backup in your user cache folder. The runner is the one exception: it stores a single credential for this computer, readable only by you, and `npx specx-cli runner logout` removes it (see [Files](#files)).

Other agents (ChatGPT, claude.ai, Windsurf, …): see <https://specx.redoxsoft.com/docs/connect>.

## Runner reference

A runner lets you start pipelines from the SpecX web app and have them run on your computer, by your own agent CLI: Claude Code, Codex, Cursor, or any command you choose. It stays open in a terminal in your project. When you start a pipeline in SpecX and pick **Run with → your runner**, SpecX sends the job to the runner, and the runner starts your agent in your project with the right instructions. The agent does the work through SpecX's MCP tools, exactly as when you ask it yourself.

**What runners are, when to use one instead of a connected agent, and how to set one up:** see the [SpecX docs on runners](https://specx.redoxsoft.com/docs/runners). This section is the technical reference. Runners work on macOS and Linux.

### Quick start

1. **Connect SpecX to your agent**, once on this computer (skip this if you've done it). For Claude Code, Codex and Cursor:
   ```bash
   npx specx-cli@latest init
   ```
   Then open the agent once and sign in to SpecX when it asks (for Cursor, once in each project folder). The runner only starts your agent; the agent itself needs SpecX over MCP. Steps 2 to 4 happen in each project you run a runner in.
2. **Create a config file**, `.specx/runner.toml` in the project. The commands below offer to create it when it's missing: they ask which agent to use and what it may do. You can also download a starter file from SpecX → Settings → External agents → **Runners**, or write one (see [Configuration](#configuration)).
3. **In the project, check the agent can use SpecX from there:**
   ```bash
   npx specx-cli@latest runner test
   ```
4. **Start the runner:**
   ```bash
   npx specx-cli@latest runner
   ```
   The first time, it prints a code. Enter it at `<SpecX>/link` while signed in, and approve.

`npx specx-cli@latest init` can do steps 2 and 3 for you: after it sets up your agent, it offers to save `.specx/runner.toml` in the current folder and to run the check. It never starts the runner itself.

On a machine that keeps a runner going, you can pin a version instead of `@latest`, for example `npx specx-cli@0.2.0 runner`, so the runner doesn't change between starts.

### Commands

| Command | What it does |
| --- | --- |
| `specx-cli runner [file]` | Start a runner from `file` (default `.specx/runner.toml`). Links the computer and registers the runner the first time |
| `specx-cli runner test [file]` | Run your agent once with your config's exact flags and folder, and check it can call SpecX (`workspace_list`) |
| `specx-cli runner logout` | Unlink this computer (remove its saved credential). To revoke it in SpecX too: Runners → Linked computers |

Options: `--server <url>` (the SpecX web address; default `https://specx.redoxsoft.com`, for development and staging only), `--verbose` (also show the agent's stderr), `-h` / `--help`.

Ctrl+C stops the runner after stopping the current agent; press it again to force.

### Configuration

One TOML file describes one runner. Run a second agent from a second file in a second terminal: `npx specx-cli@latest runner .specx/codex.toml`.

| Key | Type | Default | Meaning |
| --- | --- | --- | --- |
| `agent` | string | — | Built-in agent: `"claude"`, `"codex"` or `"cursor"`. Use this **or** `command` |
| `args` | string[] | `[]` | Your switches for a built-in agent (permissions, model, …) |
| `command` | string[] | — | Any command line, as a list. See [Custom agents](#custom-agents-and-wrappers) |
| `name` | string | `{host}-{agent}-{folder}` | Name shown in SpecX. Placeholders: `{host}`, `{user}`, `{folder}`, `{agent}` |
| `labels` | string[] | `[]` | Shown in SpecX (up to 20, 1–40 characters each) |
| `cwd` | string | `.` | The agent's working folder, relative to where you start the runner |
| `timeout_minutes` | integer | `120` | A job that runs longer is stopped (1–1440) |

Unknown keys are errors. Secrets don't belong in the file: the agent inherits the terminal's environment, so export API keys there.

A runner's identity is its working folder plus its config file. Renaming it (in the file or in SpecX) keeps the same runner; moving the file registers a new one.

### Permissions

The runner never adds permission flags. The agent can do exactly what your `args` allow, and that applies to every pipeline you run on it, including pipelines written by other members of the workspace.

A headless agent can't answer permission prompts, so it must be allowed to call SpecX's tools up front:

- **Claude Code** with `--permission-mode acceptEdits` needs `--allowedTools "mcp__plugin_specx_specx__*" "mcp__specx__*"`. The first pattern matches the SpecX plugin, the second a server added with `claude mcp add specx`; keep both. `--dangerously-skip-permissions` needs neither.
- **Codex** with `--sandbox workspace-write` alone refuses SpecX tools marked destructive (document updates, run context), because nobody can approve them. Allow just SpecX's tools with `"-c", 'plugins.specx@redoxsoft.mcp_servers.specx.default_tools_approval_mode="approve"'` (no quotes around the plugin name: Codex ignores the setting with them; for a server you added yourself as `specx`: `mcp_servers.specx.default_tools_approval_mode="approve"`). Everything else stays sandboxed. `runner test` calls a read-only tool, so it passes either way. Codex also refuses to run outside a git folder.
- **Cursor** `--force` runs commands and tools without prompts.

`specx-cli runner test` tells you whether your flags are enough.

### Built-in agents

For `agent = "claude" | "codex" | "cursor"` the runner builds the command line, adding the flags it needs for headless output. Your `args` go where `…` is:

| Agent | Command line | Prompt |
| --- | --- | --- |
| claude | `claude -p --output-format stream-json --verbose …` | on stdin |
| codex | `codex exec --json … -` | on stdin |
| cursor | `cursor-agent -p --output-format stream-json … <prompt>` | last argument |

The runner reads the JSON output and prints readable lines (agent messages, tool calls, errors). Don't set these flags yourself; `start` stops with an error if `args` contains one: claude `-p`, `--print`, `--output-format`, `--input-format`, `--verbose`; codex `--json`, `--experimental-json`; cursor `-p`, `--print`, `--output-format`. For full control, use `command` instead.

### Custom agents and wrappers

Use `command` to run any program as the agent: another CLI, or a script that wraps your own tooling.

```toml
command = ["aider", "--yes-always", "--message", "{prompt}"]
```

```toml
# A wrapper script in the project
command = ["./scripts/specx-agent.sh"]
```

**How the command is run**

- `command[0]` is the executable (on `PATH` or a path); the rest are its arguments. Nothing goes through a shell, so quotes, `$`, `;` and newlines in the prompt are passed as plain text.
- An item that is exactly `{prompt}` is replaced by the whole prompt as **one** argument. Only one such item is allowed, and `{prompt}` inside a longer item is an error.
- Without `{prompt}`, the prompt is written to **stdin**, and stdin is then closed.
- The working folder is `cwd`. The environment is the runner's environment without any `SPECX_RUNNER_*` variables, plus `SPECX_JOB_ID` and `SPECX_WORKSPACE_ID`.
- Output (stdout and stderr) is shown in the terminal as it is and written to the job's log file. The runner doesn't parse it.

**What your program must do**

1. **Have SpecX's MCP tools.** The runner gives the agent only a prompt; the agent does the work by calling SpecX over MCP (`pipeline_iterator_create`, then `pipeline_iterator_next` until the pipeline is done, with `task_run_record` for results). Connect your CLI to SpecX's MCP server and sign it in as the same user you use in the web app.
2. **Run without asking anyone.** Nobody can answer questions or approve anything during a job.
3. **Exit when it's done.** The job ends when the process exits.

`npx specx-cli@latest runner test` checks point 1 with your exact command.

**The prompt your program receives**

```
You are running unattended from SpecX runner "<runner name>". Nobody can answer questions or approve anything during this run. Never wait for user input. If a task needs information you don't have, record the question with task_run_record, do not call pipeline_iterator_next, and end your turn.

Use SpecX to run pipeline "<name>" (<pipelineId>) in workspace <workspaceId> with inputs <inputs> for agent <runnerId>. Start by calling pipeline_iterator_create with {"workspaceId":"…","pipelineId":"…","runnerId":"…"}. Don't pass inputs; SpecX already has them. If pipeline_iterator_create has no runnerId parameter, stop and say that this SpecX server doesn't support runners; never pass the agent id as workerId or any other field. Then call pipeline_iterator_next until the iterator is exhausted. Do not pause between tasks or ask for confirmation.
```

When the person who started the run added instructions, they follow under `Additional instructions for this run:`. The `runnerId` in the first call is what links the run to the job, so it must be passed exactly.

**How a job ends**

- **Succeeded** when the pipeline finished, whatever the exit code.
- **Failed** otherwise. The reason shown in SpecX: `agent_never_connected` (the program exited before calling `pipeline_iterator_create`), `pipeline_incomplete` (exit 0 but the pipeline isn't finished), `exit_code` (non-zero exit), or `timeout`.
- **Cancel and timeout** stop the whole process group: SIGINT, then SIGTERM after 10 s, then SIGKILL after 20 s. A wrapper that starts other processes should let them inherit its process group (the default), so they're stopped too.

**Example wrapper**

```bash
#!/usr/bin/env bash
# scripts/specx-agent.sh: the prompt arrives on stdin.
set -euo pipefail
prompt="$(cat)"
exec my-internal-agent --mcp-config ./specx-mcp.json --non-interactive --message "$prompt"
```

```toml
command = ["./scripts/specx-agent.sh"]
```

### Files

| What | Where |
| --- | --- |
| Credentials (one per SpecX server) | `~/.redoxsoft/specx/runner-credentials.json`, readable only by you (mode 0600) |
| Job logs (the agent's raw output) | `~/.redoxsoft/specx/logs/runner/<jobId>.log`, kept 14 days |

Set `SPECX_HOME` to keep these somewhere else (it replaces `~/.redoxsoft/specx`).

Agent output stays on your computer; SpecX shows the pipeline's steps and results, not the agent's log.

### Limits

- One job at a time per runner; later jobs wait in the runner's queue (in memory: they fail if the runner stops).
- At most 3 runners online per user.
- A stopped or failed run can't be resumed from a runner; start a new run.
- Keep the terminal open while you want the runner online.

### Troubleshooting

| You see | Do this |
| --- | --- |
| `agent never connected` in SpecX | Run `npx specx-cli@latest runner test` in the project and follow its fixes |
| `signed in as another user` | Sign the agent in to SpecX as the same user you use in the web app |
| `this SpecX server doesn't support runners` | The agent is connected to a different SpecX server than the runner (for example production vs. a local setup) |
| `You already have 3 runners online` | Stop one (Ctrl+C in its terminal) and start again |
| `Another runner … is already called …` | Set a different `name` in the config |
| `This computer is no longer linked` | Start the runner again; it shows a new link code |
| `<agent> isn't on your PATH` | Install the agent, or point `command` at it |

## Development

- Node 22+. `npm install`, `npm run build`, `npm run typecheck`, `npm test`.
- `assets/` is generated by redoxsoft-mcp's `npm run package:build` (the SpecX skill and server details). Don't edit it by hand.
- Source layout: `src/core/` (paths, processes, safe config edits, plans), `src/agents/` (one adapter per agent), `src/commands/` (the CLI commands), `src/runner/` (the runner: `specx-cli runner`, kept separate from setup), `src/cli.ts` (entry point).
- **Releasing:**
  - Installer code change: `npm run release:patch` (or `release:minor` / `release:major`). One call: runs the checks, bumps the version, tags `v<version>`, and pushes. The tag push makes the publish workflow test on Linux, macOS and Windows, then publish to npm with provenance.
  - Plugin change (new skill text or plugin details): run `npm run release:specx` in redoxsoft-mcp instead. It releases the plugin, commits the new `assets/` here, and runs `release:patch` for you.
  - First release only: the version is already `0.1.0`, so tag it directly: `git tag -a v0.1.0 -m v0.1.0 && git push --follow-tags`.

## License

MIT
