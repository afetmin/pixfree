<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import HeroSection from "./components/HeroSection.svelte";
  import GenerationForm from "./components/GenerationForm.svelte";
  import ResultPanel from "./components/ResultPanel.svelte";
  import type { ConfigResponse, JobResponse, Mode, QuotaResponse } from "./types";

  const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? "http://127.0.0.1:8787").replace(/\/$/, "");
  const STORAGE_KEYS = {
    clientId: "pixfree.client-id",
    visitorId: "pixfree.visitor-id"
  };
  const DEBUG_QUERY_KEY = "__DEBUG_UNLIMIT__";

  const MODES: Record<Mode, { label: string; steps: number; note: string }> = {
    preview: {
      label: "快速预览",
      steps: 4,
      note: "先看构图和主体位置。"
    },
    quality: {
      label: "高质量",
      steps: 9,
      note: "用于最终出图，细节更完整。"
    }
  };

  let clientId = "";
  let visitorId = "";
  let config: ConfigResponse | null = null;
  let quota: QuotaResponse | null = null;
  let job: JobResponse | null = null;
  let loading = true;
  let submitting = false;
  let statusText = "正在整理画纸和铅笔。";
  let errorMessage = "";
  let activeMode: Mode = "preview";
  let prompt =
    "A realistic ceramic mug on a wooden desk, warm natural window light, shallow depth of field, detailed texture, soft shadows, photorealistic, clean background";
  let width = 512;
  let height = 512;
  let steps = MODES.preview.steps;
  let seed = createSeed();
  let randomizeSeed = false;
  let pollTimer: number | undefined;
  let imageSrc = "";
  let imageCacheKey = "";
  let debugUnlimitedRequested = false;

  $: canDownload = Boolean(imageSrc);
  $: currentNote = debugUnlimitedRequested
    ? `${MODES[activeMode].note} 当前链接处于调试模式，可发起 50 个任务。`
    : MODES[activeMode].note;
  $: isGenerating = Boolean(job && (job.status === "queued" || job.status === "running"));
  $: loadingPreviewText =
    job?.status === "queued"
      ? `前面还有 ${job.queuePosition} 个任务，先排队。`
      : "正在铺底稿和阴影，预览图快出来了。";

  onMount(async () => {
    ensureIdentity();
    debugUnlimitedRequested = new URLSearchParams(window.location.search).has(DEBUG_QUERY_KEY);
    await Promise.all([loadConfig(), loadQuota()]);
    statusText = debugUnlimitedRequested
      ? "调试模式已开启，这个链接下最多可以连续提交 50 个任务。"
      : "刷新后不会保留上一次任务，直接从新的一张开始。";
    loading = false;
  });

  onDestroy(() => {
    stopPolling();
    clearImagePreview();
  });

  function ensureIdentity(): void {
    clientId = readOrCreateId(STORAGE_KEYS.clientId);
    visitorId = readOrCreateId(STORAGE_KEYS.visitorId);
  }

  function readOrCreateId(storageKey: string): string {
    const existing = localStorage.getItem(storageKey);
    if (existing) {
      return existing;
    }

    const next = crypto.randomUUID();
    localStorage.setItem(storageKey, next);
    return next;
  }

  function createSeed(): number {
    return Math.floor(Math.random() * 1_000_000_000);
  }

  function applyMode(mode: Mode): void {
    activeMode = mode;
    steps = MODES[mode].steps;
  }

  function toApiUrl(path: string): string {
    if (/^https?:\/\//.test(path)) {
      return path;
    }
    return `${API_BASE_URL}${path.startsWith("/") ? path : `/${path}`}`;
  }

  function buildHeaders(init?: HeadersInit): Headers {
    const headers = new Headers(init);
    headers.set("x-client-id", clientId);
    headers.set("x-visitor-id", visitorId);
    if (debugUnlimitedRequested) {
      headers.set("x-debug-unlimited", "1");
    }
    return headers;
  }

  async function api<T>(path: string, init?: RequestInit): Promise<T> {
    const headers = buildHeaders(init?.headers);
    if (init?.body) {
      headers.set("content-type", "application/json");
    }

    const response = await fetch(`${API_BASE_URL}${path}`, {
      ...init,
      headers
    });

    if (!response.ok) {
      const text = await response.text();
      throw new Error(text || `request failed: ${response.status}`);
    }

    return (await response.json()) as T;
  }

  async function loadConfig(): Promise<void> {
    config = await api<ConfigResponse>("/api/config", { method: "GET" });
    width = clampToStep(width, config.minSize, config.maxSize, config.sizeStep);
    height = clampToStep(height, config.minSize, config.maxSize, config.sizeStep);
    steps = clampToStep(steps, config.minSteps, config.maxSteps, 1);
  }

  async function loadQuota(): Promise<void> {
    quota = await api<QuotaResponse>("/api/quota", { method: "GET" });
  }

  async function submitJob(): Promise<void> {
    errorMessage = "";

    if (!prompt.trim()) {
      errorMessage = "先写一句提示词。";
      return;
    }

    if (config) {
      width = clampToStep(width, config.minSize, config.maxSize, config.sizeStep);
      height = clampToStep(height, config.minSize, config.maxSize, config.sizeStep);
      steps = clampToStep(steps, config.minSteps, config.maxSteps, 1);
    }

    clearImagePreview();
    job = null;
    submitting = true;
    statusText = "已经把草图递给队列，等它开始落笔。";

    const nextSeed = randomizeSeed ? createSeed() : Math.max(0, Math.floor(seed));
    seed = nextSeed;

    try {
      const created = await api<JobResponse>("/api/jobs", {
        method: "POST",
        body: JSON.stringify({
          prompt: prompt.trim(),
          width,
          height,
          steps,
          seed: nextSeed,
          randomizeSeed
        })
      });

      await applyJobState(created);
      await loadQuota();
    } catch (error) {
      errorMessage = error instanceof Error ? simplifyError(error.message) : "提交失败。";
      statusText = "这次没画成，检查一下参数。";
    } finally {
      submitting = false;
    }
  }

  async function loadJob(jobId: string, silent = false): Promise<void> {
    try {
      const nextJob = await api<JobResponse>(`/api/jobs/${encodeURIComponent(jobId)}`, {
        method: "GET"
      });

      await applyJobState(nextJob);

      if (nextJob.status === "done" || nextJob.status === "failed") {
        await loadQuota();
      }
    } catch (error) {
      stopPolling();
      if (!silent) {
        errorMessage = error instanceof Error ? simplifyError(error.message) : "读取任务失败。";
      }
    }
  }

  async function applyJobState(nextJob: JobResponse): Promise<void> {
    job = nextJob;
    syncStatusText(nextJob);

    if (nextJob.status === "queued" || nextJob.status === "running") {
      clearImagePreview();
      schedulePolling();
      return;
    }

    stopPolling();

    if (nextJob.status === "done" && nextJob.result?.imageUrl) {
      await loadImagePreview(nextJob.result.imageUrl);
      return;
    }

    clearImagePreview();
  }

  async function loadImagePreview(path: string): Promise<void> {
    const url = toApiUrl(path);
    if (imageCacheKey === url && imageSrc) {
      return;
    }

    clearImagePreview();

    const response = await fetch(url, {
      method: "GET",
      headers: buildHeaders()
    });

    if (!response.ok) {
      throw new Error(`image request failed: ${response.status}`);
    }

    imageSrc = URL.createObjectURL(await response.blob());
    imageCacheKey = url;
  }

  function clearImagePreview(): void {
    if (imageSrc) {
      URL.revokeObjectURL(imageSrc);
    }
    imageSrc = "";
    imageCacheKey = "";
  }

  function schedulePolling(): void {
    stopPolling();
    if (!job || (job.status !== "queued" && job.status !== "running")) {
      return;
    }

    pollTimer = window.setTimeout(() => {
      if (job) {
        void loadJob(job.jobId, true);
      }
    }, 2500);
  }

  function stopPolling(): void {
    if (pollTimer !== undefined) {
      window.clearTimeout(pollTimer);
      pollTimer = undefined;
    }
  }

  function syncStatusText(nextJob: JobResponse): void {
    if (nextJob.status === "queued") {
      statusText = `前面还有 ${nextJob.queuePosition} 个任务，先排队。`;
      return;
    }

    if (nextJob.status === "running") {
      statusText = "正在起稿和铺调子，稍等一会儿。";
      return;
    }

    if (nextJob.status === "done") {
      statusText = "这张已经好了，可以预览和下载。";
      return;
    }

    statusText = nextJob.errorMessage ? simplifyError(nextJob.errorMessage) : "这次生成失败了。";
  }

  function simplifyError(message: string): string {
    return message.replaceAll("\"", "").replace(/^error:/i, "").trim();
  }

  function clampToStep(value: number, min: number, max: number, step: number): number {
    const normalized = Number.isFinite(value) ? value : min;
    const clamped = Math.min(max, Math.max(min, normalized));
    const snapped = Math.round((clamped - min) / step) * step + min;
    return Math.min(max, Math.max(min, snapped));
  }

  function downloadImage(): void {
    if (!imageSrc || !job) {
      return;
    }

    const anchor = document.createElement("a");
    anchor.href = imageSrc;
    anchor.download = `${job.jobId}.png`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  }
</script>

<svelte:head>
  <title>Pixfree</title>
  <meta name="description" content="Pixfree 单页图像生成器，使用 Cloudflare Worker 队列和本地推理服务。" />
</svelte:head>

<main class="paper">
  <HeroSection {quota} />

  <section class="workspace">
    <GenerationForm
      bind:activeMode
      bind:prompt
      bind:width
      bind:height
      bind:steps
      bind:seed
      bind:randomizeSeed
      {config}
      {loading}
      {submitting}
      {errorMessage}
      {currentNote}
      modes={MODES}
      on:submit={submitJob}
      on:modechange={(event) => applyMode(event.detail.mode)}
    />

    <ResultPanel
      {job}
      {imageSrc}
      {canDownload}
      {isGenerating}
      {submitting}
      {statusText}
      {loadingPreviewText}
      on:download={downloadImage}
    />
  </section>
</main>
