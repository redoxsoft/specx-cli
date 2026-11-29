import path from 'node:path';
import type { Ctx } from '../core/context.js';
import { checkAgentConfig, describeCommand } from './agents/index.js';
import { loadConfig } from './config.js';
import { dim, out, setVerbose } from './console.js';
import { getServer, removeServer } from './credentials.js';
import { discover } from './discovery.js';
import { ensureLinked } from './link.js';
import { cleanOldLogs, formatFolder, JobRunner } from './jobs.js';
import { RunnerSession } from './session.js';
import { RUNNER_VERSION } from './version.js';

export type StartOptions = {
  file?: string;
  server: string;
  verbose?: boolean;
};

export type LogoutOptions = {
  server: string;
};

export async function start(ctx: Ctx, opts: StartOptions): Promise<number> {
  if (opts.verbose) {
    setVerbose(true);
  }
  const config = loadConfig(opts.file, ctx.cwd);
  checkAgentConfig(ctx, config);

  const server = await discover(ctx, opts.server);

  const relConfigPath = path.relative(ctx.cwd, config.filePath) || config.filePath;
  out.line(`specx-cli runner ${RUNNER_VERSION} · config ${relConfigPath}`);

  await cleanOldLogs(ctx);

  let currentRunnerName = config.name;
  const makeSession = (credential: string): RunnerSession => {
    const created = new RunnerSession(
      server,
      credential,
      config,
      (api) => new JobRunner(api, config, () => currentRunnerName, ctx),
      ctx,
    );
    created.onRunnerName = (name) => {
      currentRunnerName = name;
    };
    return created;
  };

  let session = makeSession((await ensureLinked(ctx, server)).credential);
  let runner;
  try {
    runner = await session.register();
  } catch (err) {
    // A 401 while registering removes the saved link (the computer was revoked or expired).
    // Link again right away instead of making the user start a second time.
    if (getServer(ctx, server.apiBase)) throw err;
    out.warn('This computer is no longer linked to SpecX. Linking it again.');
    session = makeSession((await ensureLinked(ctx, server)).credential);
    runner = await session.register();
  }
  currentRunnerName = runner.name;

  out.line(`Runner   ${runner.name}`);
  out.line(`Folder   ${formatFolder(config.cwd, ctx.homeDir)}`);
  out.line(`Command  ${describeCommand(config)}`);
  out.line(dim('If jobs fail with "agent never connected", run: npx specx-cli runner test'));

  let signals = 0;
  const onSignal = (): void => {
    signals += 1;
    if (signals === 1) {
      out.line('Stopping… (Ctrl+C again to force)');
      void session.stop(false).then(
        () => {
          if (signals === 1) process.exit(0);
        },
        () => {
          if (signals === 1) process.exit(1);
        },
      );
      return;
    }
    void session.stop(true).then(
      () => {
        process.exit(130);
      },
      () => {
        process.exit(130);
      },
    );
  };

  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);

  try {
    await session.run();
    if (signals === 0) {
      return session.exitCode;
    }
  } finally {
    process.removeListener('SIGINT', onSignal);
    process.removeListener('SIGTERM', onSignal);
  }
  // A signal handler calls process.exit once the agent has stopped.
  return 0;
}

export async function logout(ctx: Ctx, opts: LogoutOptions): Promise<void> {
  const server = await discover(ctx, opts.server);
  const existing = getServer(ctx, server.apiBase);
  if (existing && existing.credential) {
    removeServer(ctx, server.apiBase);
    out.line(
      'Unlinked this computer. To revoke it in SpecX too: Settings → External agents → Runners → Linked computers.',
    );
  } else {
    out.line("This computer isn't linked.");
  }
}
