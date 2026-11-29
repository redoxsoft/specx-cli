import { once } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import type { AgentChild, Ctx } from '../core/context.js';
import { buildInvocation, describeCommand } from './agents/index.js';
import type { ResolvedConfig } from './config.js';
import { isVerbose, out, redactSecrets, time } from './console.js';
import { ApiClient, RunnerApiError } from './http.js';
import type { JobHandler } from './job-handler.js';
import { logsDir } from './paths.js';
import { buildPrompt } from './prompt.js';
import type { JobOffer, JobView } from './types.js';

export function shortId(id: string): string {
  return id.slice(0, 8);
}

export function formatFolder(filePath: string, homeDir: string): string {
  if (filePath === homeDir) {
    return '~';
  }
  if (filePath.startsWith(homeDir + path.sep)) {
    return '~' + filePath.slice(homeDir.length);
  }
  return filePath;
}

export function formatInputs(inputs: Record<string, unknown> | null | undefined): string {
  if (!inputs) return 'none';
  const entries = Object.entries(inputs);
  if (entries.length === 0) return 'none';
  return entries
    .map(([key, val]) => {
      const raw = typeof val === 'string' ? val : JSON.stringify(val);
      const str = raw !== undefined ? raw : '';
      const formattedVal = str.length > 40 ? str.slice(0, 39) + '…' : str;
      return `${key}=${formattedVal}`;
    })
    .join(', ');
}

export function formatDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) {
    return `${hours}h${minutes}m${seconds}s`;
  }
  if (minutes > 0) {
    return `${minutes}m${seconds}s`;
  }
  return `${seconds}s`;
}

export function signalProcessGroup(ctx: Ctx, pid: number, signal: NodeJS.Signals): void {
  const kill = ctx.killProcessGroup;
  if (!kill) {
    throw new Error('specx-cli runner requires ctx.killProcessGroup');
  }
  const warning = kill(pid, signal);
  if (warning) out.warn(warning);
}

export function spawnAgentProcess(
  ctx: Ctx,
  command: string,
  args: readonly string[],
  opts: { cwd: string; env: NodeJS.ProcessEnv; detached: true },
): AgentChild {
  const spawnAgent = ctx.spawnAgent;
  if (!spawnAgent) {
    throw new Error('specx-cli runner requires ctx.spawnAgent');
  }
  return spawnAgent(command, args, opts);
}

export function startProcessGroupStop(
  ctx: Ctx,
  pid: number,
  signalPlan: 'graceful' | 'force',
  onSignal?: (sig: NodeJS.Signals) => void,
  stillAlive: () => boolean = () => true,
): { timers: NodeJS.Timeout[]; cancel: () => void } {
  const send = (sig: NodeJS.Signals): void => {
    if (!stillAlive()) return;
    signalProcessGroup(ctx, pid, sig);
    onSignal?.(sig);
  };

  if (signalPlan === 'force') {
    send('SIGKILL');
    return { timers: [], cancel: () => undefined };
  }

  send('SIGINT');

  const timers: NodeJS.Timeout[] = [];
  const t1 = setTimeout(() => {
    send('SIGTERM');
  }, 10_000);
  timers.push(t1);

  const t2 = setTimeout(() => {
    send('SIGKILL');
  }, 20_000);
  timers.push(t2);

  const cancel = (): void => {
    for (const t of timers) {
      clearTimeout(t);
    }
  };

  return { timers, cancel };
}

export async function cleanOldLogs(ctx: Ctx): Promise<void> {
  const dir = logsDir(ctx);
  let entries: fs.Dirent[];
  try {
    entries = await fs.promises.readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  const cutoff = Date.now() - 14 * 24 * 60 * 60 * 1000;
  for (const entry of entries) {
    if (entry.isFile() && entry.name.endsWith('.log')) {
      const fullPath = path.join(dir, entry.name);
      try {
        const stat = await fs.promises.stat(fullPath);
        if (stat.mtimeMs < cutoff) {
          await fs.promises.unlink(fullPath);
        }
      } catch {
        // Ignore errors
      }
    }
  }
}

type StopPlan = 'graceful' | 'force';

type StopControl = { timers: NodeJS.Timeout[]; cancel: () => void };

type CurrentJob = {
  offer: JobOffer;
  child: AgentChild | null;
  startedAt: number;
  logStream: fs.WriteStream | null;
  cancelRequested: boolean;
  timedOut: boolean;
  /** `starting` was accepted. The exit POST is required exactly once. */
  started: boolean;
  /** Child has exited, or the job was dropped before spawn. No further signals. */
  exited: boolean;
  finishing: boolean;
  released: boolean;
  /** Pid must not be signalled again (exit, or the final shutdown signal). */
  signallingClosed: boolean;
  gracefulArmed: boolean;
  stopPlan: StopPlan | null;
  signalPid: number | null;
  timers: Set<NodeJS.Timeout>;
  sleepers: Array<() => void>;
  stopControl: StopControl | null;
  done: Promise<void>;
  resolveDone: () => void;
  finishTask: Promise<void> | null;
};

export class JobRunner implements JobHandler {
  private readonly api: ApiClient;
  private readonly config: ResolvedConfig;
  private readonly runnerName: () => string;
  private readonly ctx: Ctx;

  private queue: JobOffer[] = [];
  private known: Set<string> = new Set();
  private current: CurrentJob | null = null;
  private accepting = true;
  private isPumping = false;
  private shutdownForced = false;
  private retryStopped = false;
  private readonly activeTimers: Set<NodeJS.Timeout> = new Set();
  private readonly stopAbort = new AbortController();
  private shutdownPromise: Promise<void> | null = null;
  private capTimer: NodeJS.Timeout | null = null;
  private capResolve: (() => void) | null = null;

  constructor(api: ApiClient, config: ResolvedConfig, runnerName: () => string, ctx: Ctx) {
    this.api = api;
    this.config = config;
    this.runnerName = runnerName;
    this.ctx = ctx;
  }

  onPending(offers: JobOffer[]): void {
    for (const offer of offers) this.handleOffer(offer);
  }

  onJobNew(offer: JobOffer): void {
    this.handleOffer(offer);
  }

  private handleOffer(offer: JobOffer): void {
    if (!this.accepting || this.known.has(offer.jobId)) return;
    this.known.add(offer.jobId);
    // Queue first, then tell the server. Heartbeats must already list the job.
    this.queue.push(offer);
    void this.api
      .request('POST', `/runner/jobs/${offer.jobId}/received`, undefined, this.stopAbort.signal)
      .catch(() => undefined);

    if (this.current !== null && this.queue.length > 0) {
      out.line(this.redact(`  waiting: ${this.queue.length} (job ${shortId(offer.jobId)} · ${offer.title})`));
    }
    this.pump();
  }

  private pump(): void {
    if (this.isPumping || this.current !== null || !this.accepting || this.queue.length === 0) return;
    const offer = this.queue.shift();
    if (!offer) return;
    const job = this.createJob(offer);
    // Claim current before execute can re-enter, so a second job cannot start.
    this.current = job;
    this.isPumping = true;
    try {
      void this.execute(job).catch((err: unknown) => {
        if (job.released || job.finishing) return;
        const message = err instanceof Error ? err.message : String(err);
        out.error(this.redact(message));
        this.release(job);
        this.pump();
      });
    } finally {
      this.isPumping = false;
    }
  }

  private createJob(offer: JobOffer): CurrentJob {
    let resolveDone: () => void = () => undefined;
    const done = new Promise<void>((resolve) => {
      resolveDone = resolve;
    });
    return {
      offer,
      child: null,
      startedAt: Date.now(),
      logStream: null,
      cancelRequested: false,
      timedOut: false,
      started: false,
      exited: false,
      finishing: false,
      released: false,
      signallingClosed: false,
      gracefulArmed: false,
      stopPlan: null,
      signalPid: null,
      timers: new Set(),
      sleepers: [],
      stopControl: null,
      done,
      resolveDone,
      finishTask: null,
    };
  }

  private createTimer(fn: () => void, ms: number): NodeJS.Timeout {
    const timer = setTimeout(() => {
      this.activeTimers.delete(timer);
      fn();
    }, ms);
    this.activeTimers.add(timer);
    return timer;
  }

  private clearTrackedTimer(timer: NodeJS.Timeout): void {
    clearTimeout(timer);
    this.activeTimers.delete(timer);
  }

  private sleep(ms: number, job: CurrentJob): Promise<void> {
    return new Promise((resolve) => {
      let settled = false;
      const finish = (): void => {
        if (settled) return;
        settled = true;
        resolve();
      };
      const timer = this.createTimer(() => {
        job.timers.delete(timer);
        finish();
      }, ms);
      job.timers.add(timer);
      job.sleepers.push(() => {
        this.clearTrackedTimer(timer);
        job.timers.delete(timer);
        finish();
      });
    });
  }

  private wakeSleepers(job: CurrentJob): void {
    const sleepers = job.sleepers.splice(0, job.sleepers.length);
    for (const cancel of sleepers) cancel();
  }

  private canSignal(job: CurrentJob, pid: number): boolean {
    return job.signalPid === pid && !job.exited && !job.signallingClosed && !job.released;
  }

  private sendSignal(job: CurrentJob, sig: NodeJS.Signals): void {
    if (!job.signalPid || job.exited || job.signallingClosed || job.released) return;
    signalProcessGroup(this.ctx, job.signalPid, sig);
  }

  private disarmStop(job: CurrentJob): void {
    const control = job.stopControl;
    if (!control) return;
    control.cancel();
    for (const timer of control.timers) {
      this.clearTrackedTimer(timer);
      job.timers.delete(timer);
    }
    job.stopControl = null;
    job.gracefulArmed = false;
  }

  /** Forget the pid and drop escalation timers so a recycled pid is never signalled. */
  private sealSignals(job: CurrentJob): void {
    job.signallingClosed = true;
    job.signalPid = null;
    this.disarmStop(job);
    this.wakeSleepers(job);
    const timers = [...job.timers];
    job.timers.clear();
    for (const timer of timers) this.clearTrackedTimer(timer);
  }

  private requestStop(job: CurrentJob, plan: StopPlan): void {
    job.stopPlan = plan === 'force' ? 'force' : (job.stopPlan ?? 'graceful');
    if (job.exited || job.signallingClosed || job.released) return;
    const pid = job.signalPid;
    if (!pid) {
      this.wakeSleepers(job);
      return;
    }
    if (job.stopPlan === 'force') {
      this.disarmStop(job);
      job.stopControl = startProcessGroupStop(this.ctx, pid, 'force', undefined, () => this.canSignal(job, pid));
      return;
    }
    if (job.gracefulArmed) return;
    job.gracefulArmed = true;
    const control = startProcessGroupStop(this.ctx, pid, 'graceful', undefined, () => this.canSignal(job, pid));
    job.stopControl = control;
    for (const timer of control.timers) {
      this.activeTimers.add(timer);
      job.timers.add(timer);
    }
  }

  private shouldStop(job: CurrentJob): boolean {
    return (
      job.cancelRequested ||
      job.stopPlan !== null ||
      !this.accepting ||
      job.signallingClosed ||
      this.stopAbort.signal.aborted
    );
  }

  private redact(text: string): string {
    const secret = this.api.credential;
    return redactSecrets(text, secret ? [secret] : []);
  }

  private childEnv(offer: JobOffer): NodeJS.ProcessEnv {
    const env: NodeJS.ProcessEnv = {};
    const secret = this.api.credential;
    for (const [key, value] of Object.entries(this.ctx.env)) {
      if (key.startsWith('SPECX_RUNNER_')) continue;
      if (typeof value !== 'string') continue;
      if (secret && secret.length > 0 && value.includes(secret)) continue;
      env[key] = value;
    }
    env['SPECX_JOB_ID'] = offer.jobId;
    env['SPECX_WORKSPACE_ID'] = offer.workspace.id;
    return env;
  }

  private async execute(job: CurrentJob): Promise<void> {
    try {
      const accepted = await this.postStarting(job);
      if (job.released || job.finishing) return;
      if (!accepted) {
        this.release(job);
        this.pump();
        return;
      }
      if (this.shouldStop(job)) {
        await this.finishNow(job, null);
        return;
      }
      this.printHeader(job);
      await this.openLog(job);
      if (job.released || job.finishing) return;
      if (this.shouldStop(job)) {
        await this.finishNow(job, null);
        return;
      }
      this.spawnAgent(job);
    } catch (err) {
      if (job.released || job.finishing) return;
      const message = err instanceof Error ? err.message : String(err);
      out.error(this.redact(message));
      if (job.started) await this.finishNow(job, null);
      else {
        this.release(job);
        this.pump();
      }
    }
  }

  private async postStarting(job: CurrentJob): Promise<boolean> {
    const statusPath = `/runner/jobs/${job.offer.jobId}/status`;
    let attempts = 0;
    while (attempts < 4) {
      if (job.released || job.finishing || this.shouldStop(job)) return false;
      try {
        await this.api.request('POST', statusPath, { status: 'starting' }, this.stopAbort.signal);
        job.started = true;
        return true;
      } catch (err) {
        if (job.released || job.finishing || this.shouldStop(job)) return false;
        const message = err instanceof Error ? err.message : String(err);
        if (err instanceof RunnerApiError && (err.status === 409 || err.status === 404)) {
          out.warn(`job ${shortId(job.offer.jobId)} skipped: ${this.redact(message)}`);
          return false;
        }
        const retryable =
          !(err instanceof RunnerApiError) || err.status === 0 || err.code === 'network' || err.status >= 500;
        if (!retryable || this.retryStopped) {
          out.warn(`job ${shortId(job.offer.jobId)} skipped: ${this.redact(message)}`);
          return false;
        }
        attempts += 1;
        if (attempts >= 4) {
          out.warn(`job ${shortId(job.offer.jobId)} skipped: ${this.redact(message)}`);
          return false;
        }
        await this.sleep(2_000, job);
      }
    }
    return false;
  }

  private printHeader(job: CurrentJob): void {
    const offer = job.offer;
    const logPath = path.join(logsDir(this.ctx), `${offer.jobId}.log`);
    const line = `${time()} ▶ job ${shortId(offer.jobId)} · ${offer.title} · inputs: ${formatInputs(offer.inputs)} · log ${formatFolder(logPath, this.ctx.homeDir)}`;
    out.line(this.redact(line));
    out.line(this.redact(`           ${offer.runsUrl}`));
  }

  private async openLog(job: CurrentJob): Promise<void> {
    let stream: fs.WriteStream | null = null;
    try {
      const dir = logsDir(this.ctx);
      await fs.promises.mkdir(dir, { recursive: true, mode: 0o700 });
      await fs.promises.chmod(dir, 0o700);
      if (job.released || job.finishing) return;
      const logPath = path.join(dir, `${job.offer.jobId}.log`);
      stream = fs.createWriteStream(logPath, { flags: 'a', mode: 0o600 });
      stream.on('error', () => undefined);
      await once(stream, 'open');
      await fs.promises.chmod(logPath, 0o600);
      if (job.released || job.finishing) {
        stream.end();
        return;
      }
      job.logStream = stream;
      const header = `# ${new Date().toISOString()} job ${job.offer.jobId} · ${describeCommand(this.config)}\n`;
      stream.write(this.redact(header));
    } catch (err) {
      stream?.destroy();
      const message = err instanceof Error ? err.message : String(err);
      out.error(this.redact(`failed to create log file: ${message}`));
    }
  }

  private spawnAgent(job: CurrentJob): void {
    let command = 'agent';
    try {
      const prompt = buildPrompt(job.offer, this.runnerName());
      const inv = buildInvocation(this.config, prompt);
      command = inv.command;
      const child = spawnAgentProcess(this.ctx, command, inv.args, {
        cwd: this.config.cwd,
        env: this.childEnv(job.offer),
        detached: true,
      });
      job.child = child;
      const pid = child.pid;
      job.signalPid = typeof pid === 'number' && pid > 0 ? pid : null;

      child.on('exit', () => {
        job.exited = true;
        job.signalPid = null;
        this.sealSignals(job);
      });
      child.on('error', (err: Error) => {
        out.error(this.redact(`couldn't start ${command}: ${err.message}`));
        if (job.signalPid && !job.exited) this.sendSignal(job, 'SIGKILL');
        void this.finishNow(job, null);
      });
      child.on('close', (code: number | null) => {
        void this.finishNow(job, code);
      });

      if (child.stdin) {
        child.stdin.on('error', () => undefined);
        if (inv.stdin !== null) child.stdin.write(inv.stdin);
        child.stdin.end();
      }
      this.pipeLines(job, child.stdout, (line) => {
        for (const printed of inv.printable(line)) out.agent(this.redact(printed));
      });
      this.pipeLines(job, child.stderr, (line) => {
        if (isVerbose()) out.agent(this.redact(`stderr ${line}`));
      });

      const timeoutMs = this.config.timeoutMinutes * 60 * 1000;
      if (Number.isFinite(timeoutMs) && timeoutMs > 0) {
        const timer = this.createTimer(() => {
          if (job.exited || job.signallingClosed || job.released || this.current !== job) return;
          job.timedOut = true;
          this.requestStop(job, 'graceful');
        }, timeoutMs);
        job.timers.add(timer);
      }

      if (job.stopPlan !== null && !job.exited) this.requestStop(job, job.stopPlan);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      out.error(this.redact(`couldn't start ${command}: ${message}`));
      void this.finishNow(job, null);
    }
  }

  private pipeLines(
    job: CurrentJob,
    input: NodeJS.ReadableStream | null,
    onLine: (line: string) => void,
  ): void {
    if (!input) return;
    input.on('error', () => undefined);
    const lines = readline.createInterface({ input, crlfDelay: Infinity });
    lines.on('error', () => undefined);
    lines.on('line', (line) => {
      this.writeLog(job, `${line}\n`);
      onLine(line);
    });
  }

  private writeLog(job: CurrentJob, text: string): void {
    if (!job.logStream || job.released) return;
    job.logStream.write(this.redact(text));
  }

  private finishNow(job: CurrentJob, exitCode: number | null): Promise<void> {
    if (job.finishTask) return job.finishTask;
    job.finishing = true;
    let resolveTask: () => void = () => undefined;
    let rejectTask: (err: unknown) => void = () => undefined;
    const task = new Promise<void>((resolve, reject) => {
      resolveTask = resolve;
      rejectTask = reject;
    });
    job.finishTask = task;
    job.exited = true;
    this.sealSignals(job);
    void this.finishBody(job, exitCode).then(resolveTask, rejectTask);
    return task;
  }

  private async finishBody(job: CurrentJob, exitCode: number | null): Promise<void> {
    try {
      // The child is done producing output. Flush and close its log before
      // retrying the status request, which may take up to two minutes.
      await this.closeLog(job);
      const view = job.started ? await this.postExited(job, exitCode) : null;
      if (job.started) this.printSummary(job, exitCode, view);
    } finally {
      this.release(job);
      this.pump();
    }
  }

  private async closeLog(job: CurrentJob): Promise<void> {
    const stream = job.logStream;
    job.logStream = null;
    if (!stream || stream.writableFinished || stream.destroyed) return;
    await new Promise<void>((resolve) => {
      // A filesystem error also closes the stream; don't leave job completion
      // waiting forever for the finish callback in that case.
      stream.once('error', () => resolve());
      stream.end(() => resolve());
    });
  }

  private async postExited(job: CurrentJob, exitCode: number | null): Promise<JobView | null> {
    const postStart = Date.now();
    const maxMs = 120_000;
    let backoff = 2_000;
    while (Date.now() - postStart < maxMs) {
      try {
        const res = await this.api.request<{ job: JobView }>(
          'POST',
          `/runner/jobs/${job.offer.jobId}/status`,
          { status: 'exited', exitCode, timedOut: job.timedOut },
          this.stopAbort.signal,
        );
        return res?.job ?? null;
      } catch (err) {
        if (err instanceof RunnerApiError && err.status >= 400 && err.status < 500) return null;
        // Force-stop still attempts the POST once, then stops retrying.
        if (this.shutdownForced || this.retryStopped) return null;
        const remaining = maxMs - (Date.now() - postStart);
        if (remaining <= 0) return null;
        const wait = Math.min(backoff, remaining);
        backoff *= 2;
        await this.sleep(wait, job);
        if (this.shutdownForced || this.retryStopped) return null;
      }
    }
    return null;
  }

  private printSummary(job: CurrentJob, exitCode: number | null, jobView: JobView | null): void {
    const short = shortId(job.offer.jobId);
    const duration = formatDuration(Date.now() - job.startedAt);
    if (jobView) {
      const progress = jobView.pipelineProgress
        ? ` · ${jobView.pipelineProgress.done}/${jobView.pipelineProgress.total}`
        : '';
      if (jobView.status === 'succeeded') {
        out.ok(this.redact(`job ${short} · succeeded${progress} · ${duration}`));
      } else if (jobView.status === 'cancelled') {
        out.error(this.redact(`job ${short} · cancelled · ${duration}`));
      } else {
        const reason = jobView.reason ?? (job.timedOut ? 'timeout' : 'exit_code');
        const code = jobView.exitCode !== null && jobView.exitCode !== undefined ? jobView.exitCode : exitCode;
        out.error(
          this.redact(
            `job ${short} · failed (${reason})${progress} · exit ${code !== null && code !== undefined ? code : 'null'} · ${duration}`,
          ),
        );
      }
      return;
    }
    if (job.cancelRequested) {
      out.error(this.redact(`job ${short} · cancelled · ${duration}`));
    } else if (exitCode === 0 && !job.timedOut) {
      out.ok(this.redact(`job ${short} · succeeded · ${duration}`));
    } else {
      const reason = job.timedOut ? 'timeout' : 'exit_code';
      out.error(
        this.redact(`job ${short} · failed (${reason}) · exit ${exitCode !== null ? exitCode : 'null'} · ${duration}`),
      );
    }
  }

  private release(job: CurrentJob): void {
    if (job.released) return;
    job.released = true;
    job.exited = true;
    this.sealSignals(job);
    const stream = job.logStream;
    job.logStream = null;
    if (stream) stream.end();
    if (this.current === job) this.current = null;
    job.resolveDone();
  }


  onJobCancel(jobId: string): void {
    const index = this.queue.findIndex((offer) => offer.jobId === jobId);
    if (index !== -1) {
      this.queue.splice(index, 1);
      out.error(`job ${shortId(jobId)} cancelled (was waiting)`);
      return;
    }
    const job = this.current;
    if (job && job.offer.jobId === jobId) {
      job.cancelRequested = true;
      out.error('cancel requested…');
      this.requestStop(job, 'graceful');
    }
  }

  onJobLinked(jobId: string, runId: string): void {
    if (this.current && this.current.offer.jobId === jobId) {
      out.ok(`run ${runId.slice(0, 8)} linked`);
    }
  }

  snapshot(): { currentJobId: string | null; waitingJobIds: string[] } {
    return {
      currentJobId: this.current?.offer.jobId ?? null,
      waitingJobIds: this.queue.map((o) => o.jobId),
    };
  }

  applyReconcile(reply: { cancel: string[]; unknown: string[] }): void {
    for (const id of reply.cancel) this.onJobCancel(id);
    for (const id of reply.unknown) this.dropUnknown(id);
  }

  private dropUnknown(jobId: string): void {
    const index = this.queue.findIndex((offer) => offer.jobId === jobId);
    if (index !== -1) {
      this.queue.splice(index, 1);
      out.warn(`job ${shortId(jobId)} dropped: SpecX no longer has it`);
      return;
    }
    const job = this.current;
    if (!job || job.offer.jobId !== jobId) return;
    job.cancelRequested = true;
    out.warn(`job ${shortId(jobId)} dropped: SpecX no longer has it`);
    this.requestStop(job, 'graceful');
  }

  async shutdown(force: boolean): Promise<void> {
    this.accepting = false;
    this.queue = [];
    if (force) this.shutdownForced = true;

    const job = this.current;
    if (!job) {
      this.retryStopped = true;
      this.stopAbort.abort();
      this.cleanupAllTimers();
      return;
    }

    this.requestStop(job, force ? 'force' : 'graceful');
    if (!this.shutdownPromise) {
      const cap = force ? 3_000 : 25_000;
      this.shutdownPromise = this.waitForShutdown(job, cap);
    } else if (force) {
      this.tightenCap(3_000);
    }
    return this.shutdownPromise;
  }

  private async waitForShutdown(job: CurrentJob, capMs: number): Promise<void> {
    try {
      await Promise.race([job.done, this.capAfter(capMs)]);
    } finally {
      this.retryStopped = true;
      if (!job.exited && !job.signallingClosed) this.sendSignal(job, 'SIGKILL');
      this.sealSignals(job);
      this.stopAbort.abort();
      this.capResolve = null;
      this.clearCapTimer();
      if (job.finishing && job.finishTask && !job.released) {
        await job.finishTask;
      } else if (!job.released && !job.finishing) {
        if (job.started) await this.finishNow(job, null);
        else this.release(job);
      }
      this.cleanupAllTimers();
    }
  }

  private capAfter(ms: number): Promise<void> {
    return new Promise((resolve) => {
      this.capResolve = () => {
        this.capResolve = null;
        resolve();
      };
      this.capTimer = this.createTimer(() => {
        this.capTimer = null;
        this.capResolve?.();
      }, ms);
    });
  }

  private tightenCap(ms: number): void {
    if (!this.capResolve) return;
    this.clearCapTimer();
    this.capTimer = this.createTimer(() => {
      this.capTimer = null;
      this.capResolve?.();
    }, ms);
  }

  private clearCapTimer(): void {
    if (!this.capTimer) return;
    this.clearTrackedTimer(this.capTimer);
    this.capTimer = null;
  }

  private cleanupAllTimers(): void {
    for (const timer of this.activeTimers) {
      clearTimeout(timer);
    }
    this.activeTimers.clear();
  }
}
