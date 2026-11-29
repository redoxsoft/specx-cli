import os from 'node:os';
import path from 'node:path';
import type { Ctx } from '../core/context.js';
import { ConfigError, type ResolvedConfig } from './config.js';
import { out, redactSecrets } from './console.js';
import { getRunner, removeRunner, removeServer, runnerKey, setRunner } from './credentials.js';
import { ApiClient, RunnerApiError } from './http.js';
import type { JobHandler } from './job-handler.js';
import { iterateSseFrames, type SseFrame } from './sse.js';
import type { JobOffer, RegisterBody, RunnerHost, RunnerView } from './types.js';
import { PROTOCOL_VERSION, RUNNER_VERSION } from './version.js';

const HEARTBEAT_MS = 15_000;
const WATCHDOG_MS = 60_000;
const BACKOFF_START_MS = 1_000;
const BACKOFF_MAX_MS = 60_000;
const BACKOFF_RESET_AFTER_MS = 60_000;
const DELETE_TIMEOUT_MS = 5_000;

const UNLINKED = 'This computer is no longer linked. Run npx specx-cli runner again to link it.';
const DELETED = 'This runner was deleted in SpecX.';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseData(raw: string): unknown {
  if (!raw) return {};
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return undefined;
  }
}

function runnerFrom(payload: unknown): RunnerView {
  if (!isRecord(payload) || !isRecord(payload['runner'])) {
    throw new ConfigError('SpecX returned an unexpected runner response.');
  }
  const runner = payload['runner'];
  if (typeof runner['id'] !== 'string' || typeof runner['name'] !== 'string') {
    throw new ConfigError('SpecX returned an unexpected runner response.');
  }
  return runner as RunnerView;
}

export class RunnerSession {
  private readonly server: { apiBase: string; appUrl: string };
  private readonly credential: string;
  private readonly config: ResolvedConfig;
  private readonly ctx: Ctx;
  private readonly jobs: JobHandler;
  readonly client: ApiClient;
  onRunnerName?: (name: string) => void;

  private runnerId: string | null = null;
  private currentRunnerName: string | null = null;
  private stopped = false;
  private resolveRun: (() => void) | null = null;
  private runPromise: Promise<void> | null = null;
  private stopPromise: Promise<void> | null = null;
  private forceStop = false;
  private shutdownFinished = false;
  private failurePrinted = false;
  private streamDeleted = false;

  private heartbeatTimer: NodeJS.Timeout | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private reconnectResolve: (() => void) | null = null;
  private watchdogTimer: NodeJS.Timeout | null = null;
  private deleteTimer: NodeJS.Timeout | null = null;
  private deleteAbort: AbortController | null = null;
  private currentStreamAbortController: AbortController | null = null;
  private streamBody: ReadableStream<Uint8Array> | null = null;

  exitCode = 0;

  constructor(
    server: { apiBase: string; appUrl: string },
    credential: string,
    config: ResolvedConfig,
    jobs: JobHandler | ((api: ApiClient) => JobHandler),
    ctx: Ctx,
  ) {
    this.server = server;
    this.credential = credential;
    this.config = config;
    this.ctx = ctx;
    this.client = new ApiClient(server.apiBase, credential, ctx.fetch);
    this.jobs = typeof jobs === 'function' ? jobs(this.client) : jobs;
  }

  get api(): ApiClient {
    return this.client;
  }

  get runnerName(): string {
    return this.currentRunnerName ?? this.config.name;
  }

  async register(): Promise<RunnerView> {
    const runner = await this.registerOnce(this.machineHost(), path.basename(this.config.cwd));
    setRunner(this.ctx, this.server.apiBase, runnerKey(this.config), {
      runnerId: runner.id,
      configName: this.config.name,
    });
    this.runnerId = runner.id;
    this.noteRunnerName(runner.name);
    return runner;
  }

  async run(): Promise<void> {
    if (this.runPromise) return this.runPromise;
    if (!this.runnerId) {
      throw new ConfigError('Runner is not registered');
    }

    this.runPromise = new Promise<void>((resolve) => {
      this.resolveRun = resolve;
      if (this.stopped) {
        this.resolveRunNow();
        return;
      }
      // Heartbeats run for the whole session, including while the stream is down.
      this.startHeartbeat();
      void this.streamLoop().finally(() => {
        this.resolveRunNow();
      });
    });
    return this.runPromise;
  }

  /**
   * Shut the job handler down, then drop the stream. A second call with
   * force kills the agent even if a graceful shutdown is still in progress.
   */
  async stop(force: boolean): Promise<void> {
    if (force) this.forceStop = true;
    if (this.stopPromise) {
      if (force && !this.shutdownFinished) {
        try {
          await this.jobs.shutdown(true);
        } catch {
          // The in-flight stop still closes the stream.
        }
      }
      if (force) this.deleteAbort?.abort();
      return this.stopPromise;
    }

    this.stopped = true;
    this.stopPromise = this.performStop();
    return this.stopPromise;
  }

  private async performStop(): Promise<void> {
    try {
      await this.jobs.shutdown(this.forceStop);
    } catch {
      // Still close the stream if the handler fails.
    }
    this.shutdownFinished = true;
    this.abortActiveStream();
    await this.deleteStream();
    this.clearTimers();
    this.resolveRunNow();
  }

  private async registerOnce(host: RunnerHost, folderLabel: string): Promise<RunnerView> {
    const key = runnerKey(this.config);
    const entry = getRunner(this.ctx, this.server.apiBase, key);
    if (!entry) return this.registerNew(host, folderLabel);

    try {
      const body: Partial<RegisterBody> = this.description(host, folderLabel);
      // A rename made in the web app must survive the next start.
      if (this.config.name !== entry.configName) body.name = this.config.name;
      const res = await this.client.request<unknown>('PATCH', `/runner/runners/${entry.runnerId}`, body);
      return runnerFrom(res);
    } catch (err) {
      if (err instanceof RunnerApiError && err.status === 404) {
        removeRunner(this.ctx, this.server.apiBase, key);
        return this.registerNew(host, folderLabel);
      }
      if (err instanceof RunnerApiError) this.handleRegisterError(err);
      throw err;
    }
  }

  private async registerNew(host: RunnerHost, folderLabel: string): Promise<RunnerView> {
    const body: RegisterBody = { name: this.config.name, ...this.description(host, folderLabel) };
    try {
      const res = await this.client.request<unknown>('POST', '/runner/runners', body);
      return runnerFrom(res);
    } catch (err) {
      if (err instanceof RunnerApiError) this.handleRegisterError(err);
      throw err;
    }
  }

  private description(host: RunnerHost, folderLabel: string): Omit<RegisterBody, 'name'> {
    return {
      agentLabel: this.config.agentLabel,
      commandName: this.config.commandName,
      host,
      folderLabel,
      labels: [...this.config.labels],
      timeoutMinutes: this.config.timeoutMinutes,
      runnerVersion: RUNNER_VERSION,
      protocolVersion: PROTOCOL_VERSION,
    };
  }

  private handleRegisterError(err: RunnerApiError): never {
    const relPath = this.configLabel();
    if (err.status === 409 && err.code === 'name_in_use') {
      throw new ConfigError(
        `Another runner of yours is already called "${this.config.name}". Set a different name in ${relPath}.`,
      );
    }
    if (err.status === 409 && err.code === 'already_online') {
      throw new ConfigError(redactSecrets(err.message, [this.credential]));
    }
    if (err.status === 401) {
      removeServer(this.ctx, this.server.apiBase);
      throw new ConfigError(UNLINKED);
    }
    throw new ConfigError(redactSecrets(err.message, [this.credential]));
  }

  private machineHost(): RunnerHost {
    return {
      hostname: os.hostname(),
      os: process.platform,
      arch: process.arch,
    };
  }

  private configLabel(): string {
    return path.relative(this.ctx.cwd, this.config.filePath) || this.config.filePath;
  }

  private noteRunnerName(name: string): void {
    if (name === this.currentRunnerName) return;
    this.currentRunnerName = name;
    this.onRunnerName?.(name);
    if (name !== this.config.name) {
      out.warn(
        `This runner is called "${name}" in SpecX. Change name in ${this.configLabel()} to match, or keep it; both work.`,
      );
    }
  }

  private startHeartbeat(): void {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = setInterval(() => {
      void this.tickHeartbeat().catch(() => {
        // The next tick tries again.
      });
    }, HEARTBEAT_MS);
  }

  private async tickHeartbeat(): Promise<void> {
    if (this.stopped || !this.runnerId) return;
    const runnerId = this.runnerId;
    let reply: { cancel: string[]; unknown: string[] };
    try {
      reply = await this.client.request<{ cancel: string[]; unknown: string[] }>(
        'POST',
        `/runner/runners/${runnerId}/heartbeat`,
        this.jobs.snapshot(),
      );
    } catch (err) {
      if (this.stopped) return;
      if (!(err instanceof RunnerApiError)) return;
      if (err.status === 401) {
        removeServer(this.ctx, this.server.apiBase);
        await this.endSession(UNLINKED);
        return;
      }
      if (err.status === 404) {
        removeRunner(this.ctx, this.server.apiBase, runnerKey(this.config));
        await this.endSession(DELETED);
      }
      return;
    }
    if (!this.stopped) this.jobs.applyReconcile(reply);
  }

  private async streamLoop(): Promise<void> {
    try {
      await this.pumpStream();
    } catch {
      if (!this.stopped) {
        this.exitCode = 1;
        await this.stop(true);
      }
    }
  }

  private async pumpStream(): Promise<void> {
    const runnerId = this.runnerId;
    if (!runnerId) return;

    let backoffMs = BACKOFF_START_MS;
    let inOutage = false;
    let announcedListening = false;

    while (!this.stopped) {
      const controller = new AbortController();
      this.currentStreamAbortController = controller;
      let connectedAt: number | null = null;
      let body: ReadableStream<Uint8Array> | null = null;

      const armWatchdog = (): void => {
        if (this.watchdogTimer) clearTimeout(this.watchdogTimer);
        this.watchdogTimer = null;
        if (this.stopped) return;
        const timer = setTimeout(() => {
          if (this.watchdogTimer === timer) this.watchdogTimer = null;
          if (this.stopped) return;
          if (this.currentStreamAbortController === controller) this.abortActiveStream();
        }, WATCHDOG_MS);
        this.watchdogTimer = timer;
      };

      try {
        const res = await this.client.openStream(`/runner/runners/${runnerId}/stream`, controller.signal);
        connectedAt = Date.now();
        armWatchdog();

        if (!res.body) throw new Error('No stream body received');
        body = res.body;
        this.streamBody = body;

        if (inOutage) {
          out.ok('Reconnected');
          inOutage = false;
        }

        for await (const frame of iterateSseFrames(body, { signal: controller.signal })) {
          if (this.stopped) return;
          armWatchdog();
          const fatal = await this.handleFrame(frame, () => {
            if (announcedListening) return;
            announcedListening = true;
            out.listening();
          });
          if (fatal || this.stopped) return;
        }
      } catch (err) {
        if (this.stopped) return;
        if (await this.terminalStreamError(err)) return;
      } finally {
        if (this.watchdogTimer) {
          clearTimeout(this.watchdogTimer);
          this.watchdogTimer = null;
        }
        if (this.currentStreamAbortController === controller) this.currentStreamAbortController = null;
        if (this.streamBody === body) this.streamBody = null;
      }

      if (this.stopped) return;

      const upMs = connectedAt === null ? null : Date.now() - connectedAt;
      const base = upMs !== null && upMs >= BACKOFF_RESET_AFTER_MS ? BACKOFF_START_MS : backoffMs;
      const jitter = 1 + (Math.random() * 0.4 - 0.2);
      const waitMs = Math.round(base * jitter);
      backoffMs = Math.min(BACKOFF_MAX_MS, base * 2);

      if (!inOutage) {
        out.warn('Connection lost; reconnecting…');
        inOutage = true;
      }

      await this.waitForReconnect(waitMs);
    }
  }

  private async handleFrame(frame: SseFrame, onFirstHello: () => void): Promise<boolean> {
    const event = frame.event;
    // ping has no payload; any frame, including ping, already reset the watchdog.
    if (!event || event === 'ping') return false;

    const data = parseData(frame.data);
    if (data === undefined) {
      if (event === 'hello') {
        this.jobs.onPending([]);
        onFirstHello();
      } else if (event === 'runner.deleted') {
        removeRunner(this.ctx, this.server.apiBase, runnerKey(this.config));
        await this.endSession(DELETED);
        return true;
      }
      return false;
    }

    switch (event) {
      case 'hello': {
        if (isRecord(data)) {
          const runner = data['runner'];
          if (isRecord(runner) && typeof runner['name'] === 'string') this.noteRunnerName(runner['name']);
          const pending = Array.isArray(data['pendingJobs']) ? (data['pendingJobs'] as JobOffer[]) : [];
          this.jobs.onPending(pending);
        } else {
          this.jobs.onPending([]);
        }
        onFirstHello();
        return false;
      }
      case 'job.new': {
        if (isRecord(data)) this.jobs.onJobNew(data as JobOffer);
        return false;
      }
      case 'job.cancel': {
        if (isRecord(data) && typeof data['jobId'] === 'string') this.jobs.onJobCancel(data['jobId']);
        return false;
      }
      case 'job.linked': {
        if (isRecord(data) && typeof data['jobId'] === 'string' && typeof data['runId'] === 'string') {
          this.jobs.onJobLinked(data['jobId'], data['runId']);
        }
        return false;
      }
      case 'runner.updated': {
        if (isRecord(data)) {
          const runner = data['runner'];
          if (isRecord(runner) && typeof runner['name'] === 'string') this.noteRunnerName(runner['name']);
        }
        return false;
      }
      case 'runner.deleted': {
        removeRunner(this.ctx, this.server.apiBase, runnerKey(this.config));
        await this.endSession(DELETED);
        return true;
      }
      default:
        return false;
    }
  }

  private async terminalStreamError(err: unknown): Promise<boolean> {
    if (!(err instanceof RunnerApiError)) return false;
    if (err.status === 401 || err.status === 403) {
      removeServer(this.ctx, this.server.apiBase);
      await this.endSession(UNLINKED);
      return true;
    }
    if (err.status === 404) {
      removeRunner(this.ctx, this.server.apiBase, runnerKey(this.config));
      await this.endSession(DELETED);
      return true;
    }
    if (err.status === 426) {
      const message = redactSecrets(err.message, [this.credential])
        .replaceAll('npx specx-runner@latest', 'npx specx-cli@latest')
        .replaceAll('npx specx-runner', 'npx specx-cli runner');
      await this.endSession(message);
      return true;
    }
    if (err.status === 409 && err.code === 'too_many_runners') {
      // Retrying wouldn't help until the user stops another runner.
      await this.endSession(redactSecrets(err.message, [this.credential]));
      return true;
    }
    return false;
  }

  private async endSession(message: string): Promise<void> {
    this.exitCode = 1;
    if (!this.failurePrinted) {
      this.failurePrinted = true;
      out.error(message);
    }
    await this.stop(true);
  }

  private waitForReconnect(ms: number): Promise<void> {
    return new Promise((resolve) => {
      let settled = false;
      const finish = (): void => {
        if (settled) return;
        settled = true;
        if (this.reconnectTimer) {
          clearTimeout(this.reconnectTimer);
          this.reconnectTimer = null;
        }
        if (this.reconnectResolve === finish) this.reconnectResolve = null;
        resolve();
      };
      this.reconnectResolve = finish;
      this.reconnectTimer = setTimeout(finish, ms);
    });
  }

  private abortActiveStream(): void {
    // A watchdog tick must not drop the stream while the agent is still shutting down.
    if (this.stopped && !this.shutdownFinished) return;
    const controller = this.currentStreamAbortController;
    const body = this.streamBody;
    this.streamBody = null;
    if (controller && !controller.signal.aborted) controller.abort();
    if (body) void body.cancel().catch(() => undefined);
  }

  private async deleteStream(): Promise<void> {
    const runnerId = this.runnerId;
    if (!runnerId || this.streamDeleted) return;
    this.streamDeleted = true;
    const controller = new AbortController();
    this.deleteAbort = controller;
    this.deleteTimer = setTimeout(() => controller.abort(), DELETE_TIMEOUT_MS);
    try {
      await this.client.request('DELETE', `/runner/runners/${runnerId}/stream`, undefined, controller.signal);
    } catch {
      // Ignore errors and the 5 s timeout.
    } finally {
      if (this.deleteTimer) {
        clearTimeout(this.deleteTimer);
        this.deleteTimer = null;
      }
      if (this.deleteAbort === controller) this.deleteAbort = null;
    }
  }

  private clearTimers(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.watchdogTimer) {
      clearTimeout(this.watchdogTimer);
      this.watchdogTimer = null;
    }
    if (this.deleteTimer) {
      clearTimeout(this.deleteTimer);
      this.deleteTimer = null;
    }
    if (this.reconnectResolve) this.reconnectResolve();
  }

  private resolveRunNow(): void {
    if (!this.resolveRun) return;
    const resolve = this.resolveRun;
    this.resolveRun = null;
    resolve();
  }
}
