import { buildIdentityHash, readIdentityHeaders } from "./lib/identity";
import { consumeAcceptedJobQuota, getQuotaSnapshot, toUnlimitedQuotaSnapshot } from "./lib/quota";
import { errorResponse, json, optionsResponse } from "./lib/response";
import { validateCreateJobInput } from "./lib/validation";
import { GenerationQueue } from "./queue";
import type { Env, QueueJob } from "./types";

function getQueueStub(env: Env): DurableObjectStub {
  return env.GENERATION_QUEUE.get(env.GENERATION_QUEUE.idFromName("global"));
}

function createId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID()}`;
}

function configResponse() {
  return {
    minSize: 256,
    maxSize: 1024,
    sizeStep: 64,
    minSteps: 1,
    maxSteps: 9,
    defaultSteps: 9,
    dailyLimitDefault: 3,
    debugUnlimitedEnabled: false
  };
}

function isDebugUnlimitedEnabled(env: Env): boolean {
  return env.DEBUG_ALLOW_UNLIMITED === "true";
}

function isDebugUnlimitedRequest(request: Request, env: Env): boolean {
  return isDebugUnlimitedEnabled(env) && request.headers.get("x-debug-unlimited") === "1";
}

async function resolveIdentityHash(request: Request): Promise<string> {
  const { ip, clientId, visitorId } = readIdentityHeaders(request);
  if (!clientId || !visitorId) {
    throw new Error("missing identity headers");
  }
  return buildIdentityHash(ip, clientId, visitorId);
}

export { GenerationQueue };

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    try {
      if (request.method === "OPTIONS") {
        return optionsResponse();
      }

      const url = new URL(request.url);

      if (request.method === "GET" && url.pathname === "/api/config") {
        return json({
          ...configResponse(),
          debugUnlimitedEnabled: isDebugUnlimitedEnabled(env)
        });
      }

      if (request.method === "GET" && url.pathname === "/api/quota") {
        const identityHash = await resolveIdentityHash(request);
        const snapshot = await getQuotaSnapshot(env, identityHash);
        return json(isDebugUnlimitedRequest(request, env) ? toUnlimitedQuotaSnapshot(snapshot) : snapshot);
      }

      if (request.method === "POST" && url.pathname === "/api/jobs") {
        const identityHash = await resolveIdentityHash(request);
        const payload = validateCreateJobInput(await request.json());
        const debugUnlimited = isDebugUnlimitedRequest(request, env);
        const quota = debugUnlimited
          ? toUnlimitedQuotaSnapshot(await getQuotaSnapshot(env, identityHash))
          : await consumeAcceptedJobQuota(env, identityHash);
        const queueJob: QueueJob = {
          jobId: createId("job"),
          requestId: createId("req"),
          identityHash,
          prompt: payload.prompt,
          width: payload.width,
          height: payload.height,
          steps: payload.steps,
          seed: payload.seed,
          createdAt: new Date().toISOString()
        };

        const response = await getQueueStub(env).fetch("https://queue/jobs", {
          method: "POST",
          headers: {
            "content-type": "application/json"
          },
          body: JSON.stringify(queueJob)
        });

        if (!response.ok) {
          return errorResponse(response.status, "queue enqueue failed", await response.text());
        }

        const job = (await response.json()) as Record<string, unknown>;
        return json({
          ...job,
          remainingToday: quota.remainingToday,
          lifetimeCount: quota.lifetimeCount,
          globalTotalCount: quota.globalTotalCount,
          debugUnlimitedActive: quota.debugUnlimitedActive ?? false
        });
      }

      if (request.method === "GET" && url.pathname.startsWith("/api/jobs/")) {
        const queuePath = url.pathname.replace(/^\/api/, "");
        const response = await getQueueStub(env).fetch(`https://queue${queuePath}`);
        const body = await response.arrayBuffer();
        return new Response(body, {
          status: response.status,
          headers: {
            "content-type": response.headers.get("content-type") ?? "application/json; charset=utf-8",
            "cache-control": response.headers.get("cache-control") ?? "no-store",
            "access-control-allow-origin": "*",
            "access-control-allow-methods": "GET,POST,OPTIONS",
            "access-control-allow-headers": "content-type,x-client-id,x-visitor-id"
          }
        });
      }

      return errorResponse(404, "route not found");
    } catch (error) {
      if (error instanceof Error && error.message === "daily quota exceeded") {
        return errorResponse(429, error.message);
      }
      if (error instanceof Error && error.message === "missing identity headers") {
        return errorResponse(400, error.message);
      }
      if (error instanceof Error) {
        return errorResponse(400, error.message);
      }
      return errorResponse(500, "unexpected error");
    }
  }
};
