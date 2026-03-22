import { fetchGeneratedImage } from "./lib/local-api";
import { errorResponse, json } from "./lib/response";
import type { Env, JobRecord, PublicJobResult, QueueJob } from "./types";

const QUEUE_KEY = "queue";
const CURRENT_JOB_KEY = "current-job-id";
const JOB_PREFIX = "job:";

export class GenerationQueue {
  private jobs = new Map<string, JobRecord>();
  private queue: string[] = [];
  private currentJobId: string | null = null;
  private processing = false;

  constructor(
    private readonly ctx: DurableObjectState,
    private readonly env: Env
  ) {
    ctx.blockConcurrencyWhile(async () => {
      this.queue = (await ctx.storage.get<string[]>(QUEUE_KEY)) ?? [];
      this.currentJobId = (await ctx.storage.get<string | null>(CURRENT_JOB_KEY)) ?? null;

      const storedJobs = await ctx.storage.list<JobRecord | number>({ prefix: JOB_PREFIX });
      for (const [key, value] of storedJobs) {
        if (key.endsWith(":expires-at")) {
          continue;
        }
        if (typeof value !== "object" || value === null) {
          continue;
        }
        this.jobs.set(key.slice(JOB_PREFIX.length), value as JobRecord);
      }

      if (this.currentJobId) {
        const currentJob = this.jobs.get(this.currentJobId);
        if (currentJob?.status === "running") {
          currentJob.status = "failed";
          currentJob.errorMessage = "queue restarted during generation";
          currentJob.finishedAt = new Date().toISOString();
          await this.persistJob(currentJob);
        }
        this.currentJobId = null;
        await this.persistState();
      }
    });
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === "POST" && url.pathname === "/jobs") {
      const payload = await request.json<QueueJob>();
      return json(await this.enqueue(payload));
    }

    if (request.method === "GET" && url.pathname.endsWith("/image")) {
      const jobId = decodeURIComponent(url.pathname.slice("/jobs/".length, -"/image".length));
      return this.getJobImageResponse(jobId);
    }

    if (request.method === "GET" && url.pathname.startsWith("/jobs/")) {
      const jobId = decodeURIComponent(url.pathname.slice("/jobs/".length));
      const job = await this.getJob(jobId);
      if (!job) {
        return errorResponse(404, "job not found");
      }
      return json(this.toPublicJob(job));
    }

    return errorResponse(404, "not found");
  }

  private async enqueue(job: QueueJob): Promise<JobRecord> {
    const record: JobRecord = {
      ...job,
      status: this.currentJobId ? "queued" : "running",
      queuePosition: this.currentJobId ? this.queue.length + 1 : 0,
      startedAt: this.currentJobId ? undefined : new Date().toISOString()
    };

    this.jobs.set(job.jobId, record);
    if (this.currentJobId) {
      this.queue.push(job.jobId);
    } else {
      this.currentJobId = job.jobId;
      record.startedAt = new Date().toISOString();
    }

    await this.persistJob(record);
    await this.persistState();
    if (!this.processing) {
      this.processing = true;
      this.ctx.waitUntil(this.processLoop());
    }
    return record;
  }

  private async getJob(jobId: string): Promise<JobRecord | null> {
    const inMemory = this.jobs.get(jobId);
    if (inMemory) {
      return inMemory;
    }

    const stored = await this.ctx.storage.get<JobRecord>(`${JOB_PREFIX}${jobId}`);
    if (!stored) {
      return null;
    }
    this.jobs.set(jobId, stored);
    return stored;
  }

  private async getJobImageResponse(jobId: string): Promise<Response> {
    const job = await this.getJob(jobId);
    if (!job) {
      return errorResponse(404, "job not found");
    }
    if (!job.result) {
      return errorResponse(409, "job image is not available");
    }

    return new Response(base64ToArrayBuffer(job.result.imageBase64), {
      status: 200,
      headers: {
        "content-type": job.result.mimeType,
        "cache-control": "private, max-age=3600"
      }
    });
  }

  private toPublicJob(job: JobRecord): Omit<JobRecord, "result"> & { result?: PublicJobResult } {
    const { result, ...rest } = job;
    return {
      ...rest,
      result: result
        ? {
            mimeType: result.mimeType,
            byteLength: result.byteLength,
            imageUrl: `/api/jobs/${job.jobId}/image`
          }
        : undefined
    };
  }

  private async processLoop(): Promise<void> {
    try {
      while (this.queue.length > 0 || this.currentJobId !== null) {
        if (!this.currentJobId) {
          this.currentJobId = this.queue.shift() ?? null;
          if (!this.currentJobId) {
            break;
          }

          const queuedJob = this.jobs.get(this.currentJobId);
          if (!queuedJob) {
            this.currentJobId = null;
            continue;
          }

          queuedJob.status = "running";
          queuedJob.queuePosition = 0;
          queuedJob.startedAt = new Date().toISOString();
          await this.persistJob(queuedJob);
          await this.rewriteQueuedPositions();
          await this.persistState();
        }

        const activeJob = this.currentJobId ? this.jobs.get(this.currentJobId) : null;
        if (!activeJob) {
          this.currentJobId = null;
          await this.persistState();
          continue;
        }

        try {
          const image = await fetchGeneratedImage(this.env, activeJob);
          activeJob.status = "done";
          activeJob.finishedAt = new Date().toISOString();
          activeJob.result = image;
        } catch (error) {
          activeJob.status = "failed";
          activeJob.finishedAt = new Date().toISOString();
          activeJob.errorMessage = error instanceof Error ? error.message : "unknown queue error";
        }

        await this.persistJob(activeJob);
        const finishedJobId = activeJob.jobId;
        this.currentJobId = null;
        await this.persistState();
        this.ctx.waitUntil(this.expireJobLater(finishedJobId));
      }
    } finally {
      this.processing = false;
    }
  }

  private async rewriteQueuedPositions(): Promise<void> {
    for (let index = 0; index < this.queue.length; index += 1) {
      const queuedJobId = this.queue[index];
      const queuedJob = this.jobs.get(queuedJobId);
      if (!queuedJob) {
        continue;
      }
      queuedJob.queuePosition = index + 1;
      await this.persistJob(queuedJob);
    }
  }

  private async expireJobLater(jobId: string): Promise<void> {
    const ttlSeconds = Number(this.env.JOB_RETENTION_SECONDS || "21600");
    const expiresAt = Date.now() + ttlSeconds * 1000;
    await this.ctx.storage.put(`${JOB_PREFIX}${jobId}:expires-at`, expiresAt);
    await this.ctx.storage.setAlarm(expiresAt);
  }

  async alarm(): Promise<void> {
    const now = Date.now();
    const expirations = await this.ctx.storage.list<number>({ prefix: `${JOB_PREFIX}`, end: `${JOB_PREFIX}\uffff` });
    let nextAlarm: number | null = null;
    for (const [key, value] of expirations) {
      if (!key.endsWith(":expires-at")) {
        continue;
      }
      if (value > now) {
        nextAlarm = nextAlarm === null ? value : Math.min(nextAlarm, value);
        continue;
      }
      const jobId = key.slice(JOB_PREFIX.length, -":expires-at".length);
      this.jobs.delete(jobId);
      await this.ctx.storage.delete(`${JOB_PREFIX}${jobId}`);
      await this.ctx.storage.delete(key);
    }
    if (nextAlarm !== null) {
      await this.ctx.storage.setAlarm(nextAlarm);
    }
  }

  private async persistJob(job: JobRecord): Promise<void> {
    this.jobs.set(job.jobId, job);
    await this.ctx.storage.put(`${JOB_PREFIX}${job.jobId}`, job);
  }

  private async persistState(): Promise<void> {
    await this.ctx.storage.put(QUEUE_KEY, this.queue);
    await this.ctx.storage.put(CURRENT_JOB_KEY, this.currentJobId);
  }
}

function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes.buffer;
}
