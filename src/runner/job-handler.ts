import type { JobOffer } from './types.js';

export interface JobHandler {
  /** Jobs the server still has as waiting (on every hello). Add unknown ones to the queue. */
  onPending(offers: JobOffer[]): void;
  onJobNew(offer: JobOffer): void;
  onJobCancel(jobId: string): void;
  onJobLinked(jobId: string, runId: string): void;
  /** What the heartbeat reports. */
  snapshot(): { currentJobId: string | null; waitingJobIds: string[] };
  /** Heartbeat reply: kill or drop these. */
  applyReconcile(reply: { cancel: string[]; unknown: string[] }): void;
  /** Stop accepting jobs and stop the current agent. force = kill now. Resolves when no agent is running. */
  shutdown(force: boolean): Promise<void>;
}
