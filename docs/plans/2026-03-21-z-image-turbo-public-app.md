# Z-Image-Turbo Public App Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Build a public Cloudflare-hosted web app that queues anonymous image-generation requests and sends them to a Windows-hosted `Tongyi-MAI/Z-Image-Turbo` FastAPI service.

**Architecture:** Use a small monorepo with three apps: `apps/worker` for the Cloudflare Worker and Durable Object, `apps/web` for the Cloudflare Pages frontend, and `apps/local-api` for the Windows FastAPI inference service. The Worker owns validation, anonymous identity, quota enforcement, counters, and queue submission, while the Durable Object serializes jobs and the local API runs the GPU model and writes `jsonl` request logs.

**Tech Stack:** TypeScript, Cloudflare Workers, Durable Objects, Workers KV, React, Vite, FingerprintJS, Python 3.11, FastAPI, diffusers, torch, pytest, Vitest

---

### Task 1: Scaffold the Monorepo and Shared Config

**Files:**
- Create: `package.json`
- Create: `.gitignore`
- Create: `README.md`
- Create: `apps/worker/package.json`
- Create: `apps/worker/tsconfig.json`
- Create: `apps/worker/vitest.config.ts`
- Create: `apps/worker/wrangler.jsonc`
- Create: `apps/web/package.json`
- Create: `apps/web/tsconfig.json`
- Create: `apps/web/vite.config.ts`
- Create: `apps/local-api/pyproject.toml`
- Create: `apps/local-api/pytest.ini`

**Step 1: Write the failing test**

Create `apps/worker/test/env.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import workerConfig from "../wrangler.jsonc";

describe("worker config", () => {
  it("declares KV and Durable Object bindings", () => {
    expect(workerConfig.kv_namespaces).toBeTruthy();
    expect(workerConfig.durable_objects.bindings[0].class_name).toBe("GenerationQueue");
  });
});
```

**Step 2: Run test to verify it fails**

Run: `npm run test --workspace apps/worker -- env.test.ts`
Expected: FAIL with missing workspace files or missing config import.

**Step 3: Write minimal implementation**

Create the workspace manifests and config files:

```json
{
  "name": "z-image-turbo-public",
  "private": true,
  "workspaces": ["apps/*"],
  "scripts": {
    "test:worker": "npm run test --workspace apps/worker",
    "test:web": "npm run test --workspace apps/web",
    "test:local-api": "python -m pytest apps/local-api/tests -q"
  }
}
```

`apps/worker/wrangler.jsonc` should define:

```json
{
  "name": "z-image-turbo-api",
  "main": "src/index.ts",
  "compatibility_date": "2026-03-21",
  "kv_namespaces": [{ "binding": "QUOTA_KV", "id": "replace-in-cloudflare" }],
  "durable_objects": {
    "bindings": [{ "name": "GENERATION_QUEUE", "class_name": "GenerationQueue" }]
  }
}
```

**Step 4: Run test to verify it passes**

Run: `npm run test --workspace apps/worker -- env.test.ts`
Expected: PASS

**Step 5: Commit**

```bash
git add package.json .gitignore README.md apps/worker apps/web apps/local-api
git commit -m "chore: scaffold z-image-turbo monorepo"
```

### Task 2: Implement Worker Identity, Validation, Quota, and Counters

**Files:**
- Create: `apps/worker/src/index.ts`
- Create: `apps/worker/src/lib/identity.ts`
- Create: `apps/worker/src/lib/validation.ts`
- Create: `apps/worker/src/lib/quota.ts`
- Create: `apps/worker/src/lib/response.ts`
- Create: `apps/worker/src/types.ts`
- Create: `apps/worker/test/identity.test.ts`
- Create: `apps/worker/test/validation.test.ts`
- Create: `apps/worker/test/quota.test.ts`

**Step 1: Write the failing test**

Create `apps/worker/test/identity.test.ts` and `apps/worker/test/validation.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { buildIdentityHash } from "../src/lib/identity";
import { validateCreateJobInput } from "../src/lib/validation";

describe("buildIdentityHash", () => {
  it("produces a stable hash for the same inputs", async () => {
    const first = await buildIdentityHash("1.2.3.4", "client-a", "visitor-a");
    const second = await buildIdentityHash("1.2.3.4", "client-a", "visitor-a");
    expect(first).toBe(second);
  });
});

describe("validateCreateJobInput", () => {
  it("accepts valid prompt and dimensions", () => {
    const result = validateCreateJobInput({
      prompt: "a cat astronaut",
      width: 1024,
      height: 1024,
      steps: 9,
      seed: 42,
      randomizeSeed: false
    });

    expect(result.width).toBe(1024);
  });
});
```

Create `apps/worker/test/quota.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { applyAcceptedJobCounters } from "../src/lib/quota";

describe("applyAcceptedJobCounters", () => {
  it("increments daily, user, and global counters together", async () => {
    const store = new Map<string, string>();
    const result = await applyAcceptedJobCounters(store, "2026-03-21", "abc123", 3);
    expect(result.remainingToday).toBe(2);
    expect(result.lifetimeCount).toBe(1);
    expect(result.globalTotalCount).toBe(1);
  });
});
```

**Step 2: Run test to verify it fails**

Run: `npm run test --workspace apps/worker -- identity.test.ts validation.test.ts quota.test.ts`
Expected: FAIL with missing modules.

**Step 3: Write minimal implementation**

`apps/worker/src/lib/identity.ts`:

```ts
export async function buildIdentityHash(ip: string, clientId: string, visitorId: string) {
  const payload = new TextEncoder().encode(`${ip}|${clientId}|${visitorId}`);
  const digest = await crypto.subtle.digest("SHA-256", payload);
  return [...new Uint8Array(digest)].map((value) => value.toString(16).padStart(2, "0")).join("");
}
```

`apps/worker/src/lib/validation.ts`:

```ts
export function validateCreateJobInput(input: Record<string, unknown>) {
  if (typeof input.prompt !== "string" || input.prompt.trim().length === 0) {
    throw new Error("prompt is required");
  }
  const width = Number(input.width);
  const height = Number(input.height);
  const steps = Number(input.steps);
  if (width < 512 || width > 2048 || width % 64 !== 0) throw new Error("invalid width");
  if (height < 512 || height > 2048 || height % 64 !== 0) throw new Error("invalid height");
  if (steps < 1 || steps > 20) throw new Error("invalid steps");
  return {
    prompt: input.prompt.trim(),
    width,
    height,
    steps,
    seed: Number(input.seed ?? 42),
    randomizeSeed: Boolean(input.randomizeSeed)
  };
}
```

`apps/worker/src/lib/quota.ts` should expose a pure helper for tests plus a KV-backed wrapper for runtime:

```ts
export async function applyAcceptedJobCounters(store: Map<string, string>, dateKey: string, identityHash: string, dailyLimit: number) {
  const dailyKey = `quota:${dateKey}:${identityHash}`;
  const userKey = `user-total:${identityHash}`;
  const globalKey = "global-total";
  const dailyCount = Number(store.get(dailyKey) ?? "0") + 1;
  if (dailyCount > dailyLimit) throw new Error("daily quota exceeded");
  store.set(dailyKey, String(dailyCount));
  const lifetimeCount = Number(store.get(userKey) ?? "0") + 1;
  store.set(userKey, String(lifetimeCount));
  const globalTotalCount = Number(store.get(globalKey) ?? "0") + 1;
  store.set(globalKey, String(globalTotalCount));
  return { remainingToday: dailyLimit - dailyCount, lifetimeCount, globalTotalCount };
}
```

**Step 4: Run test to verify it passes**

Run: `npm run test --workspace apps/worker -- identity.test.ts validation.test.ts quota.test.ts`
Expected: PASS

**Step 5: Commit**

```bash
git add apps/worker/src apps/worker/test
git commit -m "feat: add worker identity and quota helpers"
```

### Task 3: Implement the Durable Object Queue and Worker API Routes

**Files:**
- Modify: `apps/worker/src/index.ts`
- Create: `apps/worker/src/queue.ts`
- Create: `apps/worker/src/lib/local-api.ts`
- Create: `apps/worker/test/queue.test.ts`
- Create: `apps/worker/test/routes.test.ts`

**Step 1: Write the failing test**

Create `apps/worker/test/queue.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { GenerationQueueState } from "../src/queue";

describe("GenerationQueueState", () => {
  it("runs only one job at a time and queues the second", () => {
    const state = new GenerationQueueState();
    const first = state.enqueue({ jobId: "job-1" });
    const second = state.enqueue({ jobId: "job-2" });
    expect(first.status).toBe("running");
    expect(second.status).toBe("queued");
    expect(second.queuePosition).toBe(1);
  });
});
```

Create `apps/worker/test/routes.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import worker from "../src/index";

describe("worker routes", () => {
  it("returns config data", async () => {
    const response = await worker.fetch(new Request("https://example.com/api/config"), {} as never, {} as never);
    const body = await response.json();
    expect(body.defaultSteps).toBe(9);
  });
});
```

**Step 2: Run test to verify it fails**

Run: `npm run test --workspace apps/worker -- queue.test.ts routes.test.ts`
Expected: FAIL with missing queue class and fetch handler behavior.

**Step 3: Write minimal implementation**

`apps/worker/src/queue.ts` should contain a pure queue state helper plus the Durable Object class:

```ts
export class GenerationQueueState {
  currentJob: { jobId: string } | null = null;
  waitingJobs: { jobId: string }[] = [];

  enqueue(job: { jobId: string }) {
    if (!this.currentJob) {
      this.currentJob = job;
      return { status: "running", queuePosition: 0 };
    }
    this.waitingJobs.push(job);
    return { status: "queued", queuePosition: this.waitingJobs.length };
  }
}
```

`apps/worker/src/index.ts` should implement:

- `GET /api/config`
- `GET /api/quota`
- `POST /api/jobs`
- `GET /api/jobs/:id`

with the queue submission flow:

```ts
if (pathname === "/api/config") {
  return json({ minSize: 512, maxSize: 2048, sizeStep: 64, minSteps: 1, maxSteps: 20, defaultSteps: 9 });
}
```

The Durable Object runtime method should:

- persist `queued`, `running`, `done`, `failed`
- call `fetchLocalImage`
- automatically start the next job after finishing the current one

**Step 4: Run test to verify it passes**

Run: `npm run test --workspace apps/worker -- queue.test.ts routes.test.ts`
Expected: PASS

**Step 5: Commit**

```bash
git add apps/worker/src apps/worker/test
git commit -m "feat: add worker routes and queue durable object"
```

### Task 4: Implement the Windows FastAPI Inference Service and JSONL Logging

**Files:**
- Create: `apps/local-api/app/__init__.py`
- Create: `apps/local-api/app/main.py`
- Create: `apps/local-api/app/model.py`
- Create: `apps/local-api/app/logging_utils.py`
- Create: `apps/local-api/app/schemas.py`
- Create: `apps/local-api/tests/test_validation.py`
- Create: `apps/local-api/tests/test_logging_utils.py`
- Create: `apps/local-api/tests/test_main.py`

**Step 1: Write the failing test**

Create `apps/local-api/tests/test_logging_utils.py`:

```python
import json
from pathlib import Path

from app.logging_utils import write_request_log


def test_write_request_log_appends_jsonl(tmp_path: Path) -> None:
    log_path = tmp_path / "requests-2026-03-21.jsonl"
    write_request_log(
        log_path,
        {
            "request_id": "req-1",
            "job_id": "job-1",
            "prompt": "a cat astronaut",
            "status": "running",
        },
    )
    lines = log_path.read_text().strip().splitlines()
    payload = json.loads(lines[0])
    assert payload["job_id"] == "job-1"
```

Create `apps/local-api/tests/test_main.py`:

```python
from fastapi.testclient import TestClient

from app.main import app


def test_healthcheck() -> None:
    client = TestClient(app)
    response = client.get("/health")
    assert response.status_code == 200
    assert response.json()["status"] == "ok"
```

**Step 2: Run test to verify it fails**

Run: `python -m pytest apps/local-api/tests -q`
Expected: FAIL with missing package imports.

**Step 3: Write minimal implementation**

`apps/local-api/app/logging_utils.py`:

```python
import json
from pathlib import Path


def write_request_log(path: Path, payload: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("a", encoding="utf-8") as handle:
        handle.write(json.dumps(payload, ensure_ascii=False) + "\n")
```

`apps/local-api/app/main.py`:

```python
from fastapi import FastAPI

app = FastAPI()


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}
```

Then extend `main.py` with `POST /generate` that:

- authenticates the shared secret header
- validates prompt and dimensions
- records `received_at`
- loads the pipeline through `app.model`
- returns PNG bytes
- writes one `jsonl` record per request with `request_id`, `job_id`, full `prompt`, dimensions, steps, seed, status, duration, and errors

`apps/local-api/app/model.py` should wrap pipeline loading:

```python
from diffusers import DiffusionPipeline
import torch


def load_pipeline(model_id: str) -> DiffusionPipeline:
    pipe = DiffusionPipeline.from_pretrained(model_id, torch_dtype=torch.bfloat16, low_cpu_mem_usage=False)
    pipe.to("cuda")
    return pipe
```

**Step 4: Run test to verify it passes**

Run: `python -m pytest apps/local-api/tests -q`
Expected: PASS

**Step 5: Commit**

```bash
git add apps/local-api
git commit -m "feat: add local fastapi inference service"
```

### Task 5: Build the Cloudflare Pages Frontend with FingerprintJS and Job Polling

**Files:**
- Create: `apps/web/index.html`
- Create: `apps/web/src/main.tsx`
- Create: `apps/web/src/App.tsx`
- Create: `apps/web/src/api.ts`
- Create: `apps/web/src/identity.ts`
- Create: `apps/web/src/storage.ts`
- Create: `apps/web/src/types.ts`
- Create: `apps/web/src/styles.css`
- Create: `apps/web/src/__tests__/App.test.tsx`

**Step 1: Write the failing test**

Create `apps/web/src/__tests__/App.test.tsx`:

```tsx
import { render, screen } from "@testing-library/react";
import App from "../App";

it("renders generation controls", () => {
  render(<App />);
  expect(screen.getByLabelText(/prompt/i)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /generate/i })).toBeInTheDocument();
});
```

**Step 2: Run test to verify it fails**

Run: `npm run test --workspace apps/web -- App.test.tsx`
Expected: FAIL with missing app files.

**Step 3: Write minimal implementation**

`apps/web/src/identity.ts` should initialize FingerprintJS:

```ts
import FingerprintJS from "@fingerprintjs/fingerprintjs";

export async function getVisitorId() {
  const fp = await FingerprintJS.load();
  const result = await fp.get();
  return result.visitorId;
}
```

`apps/web/src/App.tsx` should:

- render prompt, width, height, steps, seed, and random seed toggle
- fetch `/api/config` and `/api/quota`
- create or reuse `client_id`
- request `visitorId`
- submit `POST /api/jobs`
- poll `GET /api/jobs/:id`
- show:
  - remaining daily quota
  - lifetime user count
  - global total count
  - queue position
  - image preview and download

The initial JSX can start as:

```tsx
export default function App() {
  return (
    <main>
      <label>
        Prompt
        <textarea aria-label="Prompt" />
      </label>
      <button type="button">Generate</button>
    </main>
  );
}
```

**Step 4: Run test to verify it passes**

Run: `npm run test --workspace apps/web -- App.test.tsx`
Expected: PASS

**Step 5: Commit**

```bash
git add apps/web
git commit -m "feat: add pages frontend for queued generation"
```

### Task 6: Wire Cloudflare Bindings, Local Secrets, and Deployment Docs

**Files:**
- Modify: `apps/worker/wrangler.jsonc`
- Create: `apps/worker/.dev.vars.example`
- Create: `apps/local-api/.env.example`
- Modify: `README.md`
- Create: `docs/deployment.md`
- Create: `docs/runbooks/local-debugging.md`

**Step 1: Write the failing test**

Create `apps/worker/test/bindings.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import workerConfig from "../wrangler.jsonc";

describe("bindings", () => {
  it("declares the local api secret and host vars", () => {
    expect(workerConfig.vars.LOCAL_API_BASE_URL).toContain("https://");
  });
});
```

**Step 2: Run test to verify it fails**

Run: `npm run test --workspace apps/worker -- bindings.test.ts`
Expected: FAIL because runtime vars are missing.

**Step 3: Write minimal implementation**

Update `apps/worker/wrangler.jsonc` and add examples:

```json
{
  "vars": {
    "LOCAL_API_BASE_URL": "https://local-api.example.com",
    "DAILY_LIMIT": "3"
  }
}
```

`apps/worker/.dev.vars.example`:

```env
LOCAL_API_SHARED_SECRET=replace-me
```

`apps/local-api/.env.example`:

```env
MODEL_ID=Tongyi-MAI/Z-Image-Turbo
LOCAL_API_SHARED_SECRET=replace-me
LOG_DIR=./logs
```

`docs/deployment.md` should document:

- Cloudflare Pages deployment
- Worker deployment and KV/DO bindings
- Cloudflare Tunnel hostname setup
- Windows FastAPI startup
- required DNS names

**Step 4: Run test to verify it passes**

Run: `npm run test --workspace apps/worker -- bindings.test.ts`
Expected: PASS

**Step 5: Commit**

```bash
git add apps/worker/wrangler.jsonc apps/worker/.dev.vars.example apps/local-api/.env.example README.md docs
git commit -m "docs: add deployment and runtime configuration"
```

### Task 7: Verify End-to-End Behavior Before Deploying

**Files:**
- Modify: `README.md`
- Modify: `docs/runbooks/local-debugging.md`

**Step 1: Write the failing test**

Add a manual verification checklist to `docs/runbooks/local-debugging.md` that is initially incomplete, including these acceptance checks:

```md
- [ ] `GET /api/config` returns generation bounds
- [ ] `GET /api/quota` shows remaining quota and counters
- [ ] First job starts immediately
- [ ] Second simultaneous job is queued
- [ ] Completed jobs return PNG output
- [ ] Local JSONL logs contain full prompt text
- [ ] Fourth job in the same day returns 429
```

**Step 2: Run test to verify it fails**

Run:

```bash
npm run test:worker
npm run test:web
python -m pytest apps/local-api/tests -q
```

Expected: At least one failing area or missing documentation until the checklist and runtime wiring are complete.

**Step 3: Write minimal implementation**

Complete the verification runbook with exact commands:

```bash
npm install
npm run test:worker
npm run test:web
python -m pytest apps/local-api/tests -q
npm run build --workspace apps/web
npm run deploy --workspace apps/worker
```

Also add local manual checks:

```bash
curl http://127.0.0.1:8000/health
curl https://api.example.com/api/config
```

Include the expected outcomes for queueing, quota exhaustion, and log inspection.

**Step 4: Run test to verify it passes**

Run:

```bash
npm run test:worker
npm run test:web
python -m pytest apps/local-api/tests -q
```

Expected: PASS

**Step 5: Commit**

```bash
git add README.md docs/runbooks/local-debugging.md
git commit -m "docs: add verification checklist"
```
