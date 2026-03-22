export type Mode = "preview" | "quality";

export interface ConfigResponse {
  minSize: number;
  maxSize: number;
  sizeStep: number;
  minSteps: number;
  maxSteps: number;
  defaultSteps: number;
  dailyLimitDefault: number;
  debugUnlimitedEnabled?: boolean;
}

export interface QuotaResponse {
  dailyLimit: number;
  remainingToday: number;
  dailyCount: number;
  lifetimeCount: number;
  globalTotalCount: number;
  debugUnlimitedActive?: boolean;
}

export interface JobResult {
  mimeType: string;
  byteLength: number;
  imageUrl: string;
}

export interface JobResponse {
  jobId: string;
  requestId: string;
  prompt: string;
  width: number;
  height: number;
  steps: number;
  seed: number;
  status: "queued" | "running" | "done" | "failed";
  queuePosition: number;
  errorMessage?: string;
  result?: JobResult;
  remainingToday?: number;
  lifetimeCount?: number;
  globalTotalCount?: number;
  debugUnlimitedActive?: boolean;
}
