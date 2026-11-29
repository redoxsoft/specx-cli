import { parseArgs } from 'node:util';
import type { IO } from '../commands/io.js';
import type { Ctx } from '../core/context.js';
import { runAgentTest } from './agent-test.js';
import { ConfigError, ConfigMissingError } from './config.js';
import { bindConsole, out, redactSecrets, setVerbose } from './console.js';
import { offerToCreateConfig } from './create-config.js';
import { logout, start } from './start.js';
import { STARTER_FILES } from './templates.js';
import { RUNNER_VERSION } from './version.js';

function printHelp(): void {
  out.line(`specx-cli runner [file]

Run SpecX pipelines from the web app on your own agent CLI.

Commands:
  specx-cli runner [file]        Start the runner (default config: .specx/runner.toml)
  specx-cli runner test [file]   Check that your agent can use SpecX from this folder
  specx-cli runner logout        Unlink this computer

Docs: https://specx.redoxsoft.com/docs/runners

Options:
  --server <url>        SpecX server URL (default: https://specx.redoxsoft.com)
  --verbose             Also show the agent's error output
  -h, --help            Show help
  --version             Show version
`);
}

export async function runRunnerCommand(args: string[], ctx: Ctx, io: IO): Promise<number> {
  if (ctx.platform === 'win32') {
    io.err('specx-cli runner works on macOS and Linux only for now.');
    return 1;
  }

  bindConsole(io, ctx.isTTY);
  try {
    return await dispatchRunner(args, ctx, io);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    out.error(redactSecrets(msg));
    return 1;
  }
}

async function dispatchRunner(args: string[], ctx: Ctx, io: IO): Promise<number> {
  let parsed: ReturnType<typeof parseArgs>;
  try {
    parsed = parseArgs({
      args,
      allowPositionals: true,
      options: {
        server: {
          type: 'string',
          default: 'https://specx.redoxsoft.com',
        },
        // No -v: in specx-cli, -v means --version.
        verbose: {
          type: 'boolean',
          default: false,
        },
        help: {
          type: 'boolean',
          short: 'h',
          default: false,
        },
        version: {
          type: 'boolean',
          default: false,
        },
      },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    out.error(msg);
    return 1;
  }

  const { values, positionals } = parsed;

  const isVerbose = Boolean(values.verbose);
  if (isVerbose) {
    setVerbose(true);
  }

  if (values.help) {
    printHelp();
    return 0;
  }

  if (values.version) {
    out.line(RUNNER_VERSION);
    return 0;
  }

  const server = typeof values.server === 'string' ? values.server : 'https://specx.redoxsoft.com';

  const isTest = positionals[0] === 'test';
  const file = isTest ? positionals[1] : positionals[0];
  const run = (): Promise<number> =>
    isTest
      ? runAgentTest(ctx, { file, verbose: isVerbose })
      : start(ctx, { file, server, verbose: isVerbose });

  try {
    if (positionals[0] === 'logout') {
      await logout(ctx, { server });
      return 0;
    }
    try {
      return await run();
    } catch (err) {
      if (!(err instanceof ConfigMissingError)) throw err;
      const result = await offerToCreateConfig(ctx, io, err.filePath);
      if (result === 'not-offered') throw err;
      // The command that was asked for continues with the new file.
      return result === 'created' ? await run() : 1;
    }
  } catch (err) {
    if (err instanceof Error && err.name === 'ExitPromptError') {
      out.line('Cancelled.');
      return 130;
    }
    if (err instanceof ConfigMissingError) {
      if (!err.filePath.endsWith('.toml')) {
        out.error(`Unknown command or config file: ${err.filePath}`);
        out.line('A config file ends in .toml. See: npx specx-cli runner --help');
        return 1;
      }
      const claudeEdit = STARTER_FILES.find((f) => f.id === 'claude-edit')?.toml ?? '';
      out.line(`No ${err.filePath} here.\n`);
      out.line(claudeEdit);
      out.line(`Save it as ${err.filePath}. For other agents, see SpecX → Settings → External agents → Runners.`);
      out.line('Then check your agent can use SpecX from this folder: npx specx-cli runner test');
      out.line('and start the runner: npx specx-cli runner');
      return 1;
    } else if (err instanceof ConfigError) {
      out.error(err.message);
      return 1;
    } else {
      const msg = err instanceof Error ? err.message : String(err);
      out.error(redactSecrets(msg));
      if (values.verbose && err instanceof Error && err.stack) {
        io.err(redactSecrets(err.stack));
      }
      return 1;
    }
  }
}
