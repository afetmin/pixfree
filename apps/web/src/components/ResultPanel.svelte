<script lang="ts">
  import { createEventDispatcher } from "svelte";
  import type { JobResponse } from "../types";

  export let job: JobResponse | null = null;
  export let imageSrc = "";
  export let canDownload = false;
  export let isGenerating = false;
  export let submitting = false;
  export let statusText = "";
  export let loadingPreviewText = "";

  const dispatch = createEventDispatcher<{ download: void }>();

  function download(): void {
    dispatch("download");
  }
</script>

<section class="card panel">
  <div class="section-head">
    <div>
      <p class="eyebrow">当前任务</p>
      <h2 class="panel-title">排队、落笔、收稿都在这里看。</h2>
    </div>
    <p class="scratch-note">{statusText}</p>
  </div>

  <div class="status-grid">
    <div class="status-card">
      <span>状态</span>
      <strong>{job ? job.status : "idle"}</strong>
    </div>
    <div class="status-card">
      <span>队列位置</span>
      <strong>{job ? job.queuePosition : "-"}</strong>
    </div>
    <div class="status-card">
      <span>尺寸</span>
      <strong>{job ? `${job.width} × ${job.height}` : "-"}</strong>
    </div>
    <div class="status-card">
      <span>步数</span>
      <strong>{job ? job.steps : "-"}</strong>
    </div>
  </div>

  {#if imageSrc}
    <div class="preview-frame">
      <img alt="生成结果预览" class="preview-image" src={imageSrc} />
    </div>
  {:else if isGenerating || submitting}
    <div class="preview-frame loading">
      <div class="loading-sheet">
        <div class="loading-sketch">
          <span></span>
          <span></span>
          <span></span>
        </div>
        <strong>正在生成预览</strong>
        <p>{loadingPreviewText}</p>
      </div>
    </div>
  {:else}
    <div class="preview-frame empty">
      <p>结果会贴在这里，像一张夹在素描本里的照片。</p>
    </div>
  {/if}

  <div class="button-row actions">
    <button class="button primary" disabled={!canDownload} on:click={download} type="button">
      下载 PNG
    </button>
  </div>

  {#if job}
    <dl class="meta-grid">
      <div>
        <dt>Job ID</dt>
        <dd>{job.jobId}</dd>
      </div>
      <div>
        <dt>Request ID</dt>
        <dd>{job.requestId}</dd>
      </div>
      <div>
        <dt>Seed</dt>
        <dd>{job.seed}</dd>
      </div>
      <div>
        <dt>输出大小</dt>
        <dd>{job.result ? `${Math.round(job.result.byteLength / 1024)} KB` : "-"}</dd>
      </div>
    </dl>
  {/if}
</section>

<style>
  .status-grid {
    display: grid;
    gap: 8px;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    margin-bottom: 12px;
  }

  .status-card {
    background: #faf5ed;
    border: 2px dashed #2c2c2c;
    box-shadow: 1px 1px 0 rgba(44, 44, 44, 0.2);
    padding: 10px;
  }

  .status-card span {
    display: block;
    font-size: 0.78rem;
  }

  .status-card strong {
    display: block;
    margin-top: 4px;
    font-size: 0.94rem;
  }

  .preview-frame {
    min-height: 320px;
    display: grid;
    place-items: center;
    border: 2px dashed #2c2c2c;
    background:
      linear-gradient(rgba(255, 255, 255, 0.35), rgba(255, 255, 255, 0.35)),
      #faf5ed;
    padding: 12px;
  }

  .preview-frame.empty {
    text-align: center;
    color: rgba(44, 44, 44, 0.72);
  }

  .preview-frame.loading {
    background:
      repeating-linear-gradient(
        -14deg,
        rgba(44, 44, 44, 0.03) 0,
        rgba(44, 44, 44, 0.03) 6px,
        rgba(255, 255, 255, 0.22) 6px,
        rgba(255, 255, 255, 0.22) 18px
      ),
      #f7f1e7;
  }

  .loading-sheet {
    width: min(100%, 380px);
    padding: 22px 18px;
    border: 2px dashed #2c2c2c;
    background: rgba(255, 255, 255, 0.52);
    text-align: center;
    box-shadow: 2px 2px 0 rgba(44, 44, 44, 0.18);
  }

  .loading-sheet strong {
    display: block;
    margin: 0 0 6px;
    font-family: "Segoe Print", "Bradley Hand", cursive;
    font-size: 1.05rem;
  }

  .loading-sheet p {
    margin: 0;
    font-size: 0.8rem;
    line-height: 1.45;
  }

  .loading-sketch {
    display: grid;
    gap: 8px;
    margin-bottom: 14px;
  }

  .loading-sketch span {
    display: block;
    height: 8px;
    border-radius: 2px;
    background:
      linear-gradient(
        90deg,
        rgba(44, 44, 44, 0.12) 0%,
        rgba(44, 44, 44, 0.36) 45%,
        rgba(44, 44, 44, 0.12) 100%
      );
    background-size: 220% 100%;
    animation: pencil-shimmer 1.4s linear infinite;
  }

  .loading-sketch span:nth-child(1) {
    width: 88%;
  }

  .loading-sketch span:nth-child(2) {
    width: 74%;
    animation-delay: 0.15s;
  }

  .loading-sketch span:nth-child(3) {
    width: 92%;
    animation-delay: 0.3s;
  }

  .preview-image {
    display: block;
    max-width: 100%;
    max-height: 520px;
    border: 2px solid rgba(44, 44, 44, 0.6);
    box-shadow: 3px 3px 0 rgba(44, 44, 44, 0.2);
    background: white;
  }

  .actions {
    margin-top: 12px;
  }

  .meta-grid {
    display: grid;
    gap: 10px;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    margin: 14px 0 0;
  }

  .meta-grid div {
    padding-top: 8px;
    border-top: 1px dashed rgba(44, 44, 44, 0.45);
  }

  .meta-grid dt {
    font-size: 0.76rem;
    opacity: 0.7;
  }

  .meta-grid dd {
    margin: 3px 0 0;
    font-size: 0.82rem;
    font-weight: 700;
    word-break: break-all;
  }

  @keyframes pencil-shimmer {
    from {
      background-position: 200% 0;
    }
    to {
      background-position: 0 0;
    }
  }

  @media (max-width: 920px) {
    .status-grid,
    .meta-grid {
      grid-template-columns: 1fr 1fr;
    }
  }

  @media (max-width: 640px) {
    .status-grid,
    .meta-grid {
      grid-template-columns: 1fr;
    }

    .preview-frame {
      min-height: 260px;
    }
  }
</style>
