import type { Env, QueueJob } from "../types";

type ImageResult = {
  imageBase64: string;
  byteLength: number;
  mimeType: string;
};

type InferenceErrorKind = "config" | "network" | "timeout" | "http" | "remote";

class InferenceError extends Error {
  constructor(
    message: string,
    readonly kind: InferenceErrorKind,
    readonly status?: number
  ) {
    super(message);
    this.name = "InferenceError";
  }
}

const DEFAULT_REMOTE_API_NAME = "generate_image";
const GRADIO_CALL_PREFIXES = ["gradio_api/call", "call"];

export async function fetchGeneratedImage(env: Env, job: QueueJob): Promise<ImageResult> {
  try {
    return await fetchLocalImage(env, job);
  } catch (error) {
    const localError = toInferenceError(error);
    if (!shouldFallbackToRemote(env, localError)) {
      throw localError;
    }

    console.warn(
      `Local inference failed for ${job.jobId}; falling back to remote API (${localError.kind}${localError.status ? ` ${localError.status}` : ""}).`
    );

    return fetchRemoteImage(env, job);
  }
}

async function fetchLocalImage(env: Env, job: QueueJob): Promise<ImageResult> {
  const localApiBaseUrl = env.LOCAL_API_BASE_URL?.trim();
  if (!localApiBaseUrl) {
    throw new InferenceError("LOCAL_API_BASE_URL is not configured", "config");
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), Number(env.INFERENCE_TIMEOUT_MS || "300000"));

  try {
    const response = await fetch(
      `${trimTrailingSlash(localApiBaseUrl)}/generate`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-local-api-secret": env.LOCAL_API_SHARED_SECRET
        },
        body: JSON.stringify({
          prompt: job.prompt,
          width: job.width,
          height: job.height,
          steps: job.steps,
          seed: job.seed,
          request_id: job.requestId,
          job_id: job.jobId
        }),
        signal: controller.signal
      }
    );

    if (!response.ok) {
      const message = await response.text();
      throw new InferenceError(`local api error ${response.status}: ${message}`, "http", response.status);
    }

    const buffer = await response.arrayBuffer();
    return {
      imageBase64: arrayBufferToBase64(buffer),
      byteLength: buffer.byteLength,
      mimeType: response.headers.get("content-type") ?? "image/png"
    };
  } catch (error) {
    throw toInferenceError(error, "local api request failed");
  } finally {
    clearTimeout(timeout);
  }
}

async function fetchRemoteImage(env: Env, job: QueueJob): Promise<ImageResult> {
  const baseUrl = env.REMOTE_API_BASE_URL?.trim();
  if (!baseUrl) {
    throw new InferenceError("REMOTE_API_BASE_URL is not configured", "config");
  }

  const timeoutMs = Number(env.INFERENCE_TIMEOUT_MS || "300000");
  const apiName = normalizeApiName(env.REMOTE_API_NAME || DEFAULT_REMOTE_API_NAME);
  const headers = buildRemoteHeaders(env);

  const { eventId, prefix } = await createRemotePrediction(baseUrl, apiName, headers, {
    data: [job.prompt, job.height, job.width, job.steps, job.seed, false]
  }, timeoutMs);

  const streamResponse = await fetchWithTimeout(
    `${trimTrailingSlash(baseUrl)}/${prefix}/${apiName}/${eventId}`,
    {
      method: "GET",
      headers
    },
    timeoutMs
  );

  if (!streamResponse.ok) {
    throw new InferenceError(
      `remote api stream error ${streamResponse.status}: ${await streamResponse.text()}`,
      "remote",
      streamResponse.status
    );
  }

  const output = parseGradioEventStream(await streamResponse.text());
  const fileData = extractFileData(output);
  const fileUrl = resolveRemoteFileUrl(baseUrl, fileData);
  const imageResponse = await fetchWithTimeout(fileUrl, { method: "GET", headers }, timeoutMs);

  if (!imageResponse.ok) {
    throw new InferenceError(
      `remote image download error ${imageResponse.status}: ${await imageResponse.text()}`,
      "remote",
      imageResponse.status
    );
  }

  const buffer = await imageResponse.arrayBuffer();
  return {
    imageBase64: arrayBufferToBase64(buffer),
    byteLength: buffer.byteLength,
    mimeType: imageResponse.headers.get("content-type") ?? "image/png"
  };
}

async function createRemotePrediction(
  baseUrl: string,
  apiName: string,
  headers: HeadersInit,
  payload: { data: unknown[] },
  timeoutMs: number
): Promise<{ eventId: string; prefix: string }> {
  let lastError: Error | null = null;

  for (const prefix of GRADIO_CALL_PREFIXES) {
    const endpoint = `${trimTrailingSlash(baseUrl)}/${prefix}/${apiName}`;
    try {
      const response = await fetchWithTimeout(
        endpoint,
        {
          method: "POST",
          headers,
          body: JSON.stringify(payload)
        },
        timeoutMs
      );

      if (response.status === 404) {
        lastError = new InferenceError(`remote endpoint not found: ${endpoint}`, "remote", 404);
        continue;
      }

      if (!response.ok) {
        throw new InferenceError(
          `remote api error ${response.status}: ${await response.text()}`,
          "remote",
          response.status
        );
      }

      const result = await response.json<{ event_id?: string }>();
      if (!result.event_id) {
        throw new InferenceError("remote api did not return an event_id", "remote");
      }

      return {
        eventId: result.event_id,
        prefix
      };
    } catch (error) {
      lastError = toInferenceError(error, `failed to call remote endpoint ${endpoint}`);
    }
  }

  throw lastError ?? new InferenceError("remote api call failed", "remote");
}

function parseGradioEventStream(streamText: string): unknown {
  let eventName = "";
  let dataLines: string[] = [];

  const flushEvent = () => {
    if (!eventName) {
      dataLines = [];
      return null;
    }

    const payloadText = dataLines.join("\n");
    dataLines = [];

    if (eventName === "heartbeat" || eventName === "generating") {
      eventName = "";
      return null;
    }

    if (eventName === "error") {
      eventName = "";
      throw new InferenceError(`remote api stream error: ${payloadText}`, "remote");
    }

    if (eventName === "complete") {
      eventName = "";
      return JSON.parse(payloadText);
    }

    eventName = "";
    return null;
  };

  for (const rawLine of streamText.split(/\r?\n/)) {
    const line = rawLine.trimEnd();
    if (!line) {
      const completed = flushEvent();
      if (completed !== null) {
        return completed;
      }
      continue;
    }

    if (line.startsWith("event:")) {
      eventName = line.slice("event:".length).trim();
      continue;
    }

    if (line.startsWith("data:")) {
      dataLines.push(line.slice("data:".length).trim());
    }
  }

  const completed = flushEvent();
  if (completed !== null) {
    return completed;
  }

  throw new InferenceError("remote api stream ended without a complete event", "remote");
}

function extractFileData(output: unknown): { url?: string; path?: string } {
  if (!Array.isArray(output)) {
    throw new InferenceError("remote api returned an unexpected payload shape", "remote");
  }

  const fileData = output.find(
    (item): item is { url?: string; path?: string } =>
      typeof item === "object" &&
      item !== null &&
      ("url" in item || "path" in item)
  );

  if (!fileData) {
    throw new InferenceError("remote api response did not include an image file", "remote");
  }

  return fileData;
}

function resolveRemoteFileUrl(baseUrl: string, fileData: { url?: string; path?: string }): string {
  if (fileData.url) {
    return new URL(fileData.url, ensureTrailingSlash(baseUrl)).toString();
  }

  if (fileData.path) {
    return new URL(`/gradio_api/file=${fileData.path}`, ensureTrailingSlash(baseUrl)).toString();
  }

  throw new InferenceError("remote file metadata is missing both url and path", "remote");
}

function buildRemoteHeaders(env: Env): HeadersInit {
  const headers: Record<string, string> = {
    "content-type": "application/json"
  };

  const bearerToken = env.REMOTE_API_BEARER_TOKEN?.trim();
  if (bearerToken) {
    headers.authorization = `Bearer ${bearerToken}`;
  }

  return headers;
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    return await fetch(url, {
      ...init,
      signal: controller.signal
    });
  } catch (error) {
    throw toInferenceError(error, `request failed: ${url}`);
  } finally {
    clearTimeout(timeout);
  }
}

function shouldFallbackToRemote(env: Env, error: InferenceError): boolean {
  if (env.REMOTE_FALLBACK_ENABLED !== "true") {
    return false;
  }

  if (!env.REMOTE_API_BASE_URL?.trim()) {
    return false;
  }

  return (
    error.kind === "config" ||
    error.kind === "network" ||
    error.kind === "timeout" ||
    (error.kind === "http" && (error.status ?? 0) >= 500)
  );
}

function toInferenceError(error: unknown, fallbackMessage = "inference request failed"): InferenceError {
  if (error instanceof InferenceError) {
    return error;
  }

  if (error instanceof Error && error.name === "AbortError") {
    return new InferenceError("inference request timed out", "timeout");
  }

  if (error instanceof Error) {
    return new InferenceError(`${fallbackMessage}: ${error.message}`, "network");
  }

  return new InferenceError(fallbackMessage, "network");
}

function normalizeApiName(apiName: string): string {
  return apiName.replace(/^\/+/, "");
}

function trimTrailingSlash(value: string): string {
  return value.replace(/\/+$/, "");
}

function ensureTrailingSlash(value: string): string {
  return `${trimTrailingSlash(value)}/`;
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  let binary = "";
  const bytes = new Uint8Array(buffer);
  for (let index = 0; index < bytes.length; index += 1) {
    binary += String.fromCharCode(bytes[index]);
  }
  return btoa(binary);
}
