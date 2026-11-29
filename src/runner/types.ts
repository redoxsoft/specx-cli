export type RunnerHost = {
  hostname: string;
  os: string;
  arch: string;
};

export type RunnerStatus = 'online' | 'busy' | 'offline';

export type RunnerView = {
  id: string;
  name: string;
  status: RunnerStatus;
  agentLabel: string;
  commandName: string;
  host: RunnerHost;
  folderLabel: string;
  labels: string[];
  runnerVersion: string;
  timeoutMinutes: number;
  lastSeenAt: string | null;
  currentJobId: string | null;
  waitingCount: number;
  createdAt: string;
};

export type RunnerComputerView = {
  id: string;
  host: RunnerHost;
  createdAt: string;
  lastUsedAt: string | null;
};

export type JobStatus = 'waiting' | 'starting' | 'running' | 'succeeded' | 'failed' | 'cancelled';

export type JobView = {
  id: string;
  runnerId: string;
  runnerName: string;
  workspaceId: string;
  pipelineId: string;
  title: string;
  status: JobStatus;
  reason: string | null;
  exitCode: number | null;
  pipelineProgress: { done: number; total: number } | null;
  runId: string | null;
  createdAt: string;
  startedAt: string | null;
  linkedAt: string | null;
  endedAt: string | null;
};

export type JobOffer = {
  jobId: string;
  runnerId: string;
  title: string;
  workspace: { id: string };
  pipeline: { id: string; name: string };
  inputs: Record<string, unknown>;
  instructions: string | null;
  runsUrl: string;
};

export type RegisterBody = {
  name: string;
  agentLabel: string;
  commandName: string;
  host: RunnerHost;
  folderLabel: string;
  labels: string[];
  timeoutMinutes: number;
  runnerVersion: string;
  protocolVersion: number;
};
