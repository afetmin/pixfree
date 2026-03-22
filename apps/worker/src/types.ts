export interface Env {
  QUOTA_KV: KVNamespace;
  GENERATION_QUEUE: DurableObjectNamespace;
  LOCAL_API_BASE_URL: string;
  LOCAL_API_SHARED_SECRET: string;
  REMOTE_FALLBACK_ENABLED?: string;
  REMOTE_API_BASE_URL?: string;
  REMOTE_API_NAME?: string;
  REMOTE_API_BEARER_TOKEN?: string;
  DAILY_LIMIT: string;
  DEBUG_ALLOW_UNLIMITED?: string;
  JOB_RETENTION_SECONDS?: string;
  INFERENCE_TIMEOUT_MS?: string;
}

export interface CreateJobInput {
  prompt: string;
  width: number;
  height: number;
  steps: number;
  seed: number;
  randomizeSeed: boolean;
}

export interface QueueJob {
  jobId: string;
  requestId: string;
  identityHash: string;
  prompt: string;
  width: number;
  height: number;
  steps: number;
  seed: number;
  createdAt: string;
}

export type JobStatus = "queued" | "running" | "done" | "failed" | "expired";

export interface StoredJobResult {
  mimeType: string;
  imageBase64: string;
  byteLength: number;
}

export interface PublicJobResult {
  mimeType: string;
  byteLength: number;
  imageUrl: string;
}

export interface JobRecord extends QueueJob {
  status: JobStatus;
  queuePosition: number;
  startedAt?: string;
  finishedAt?: string;
  errorMessage?: string;
  result?: StoredJobResult;
}

export interface QuotaSnapshot {
  dailyLimit: number;
  remainingToday: number;
  dailyCount: number;
  lifetimeCount: number;
  globalTotalCount: number;
  debugUnlimitedActive?: boolean;
}
