<script lang="ts">
  import { createEventDispatcher } from "svelte";
  import DimensionControl from "./DimensionControl.svelte";
  import type { ConfigResponse, Mode } from "../types";

  export let config: ConfigResponse | null = null;
  export let loading = true;
  export let submitting = false;
  export let errorMessage = "";
  export let currentNote = "";
  export let activeMode: Mode = "preview";
  export let prompt = "";
  export let width = 512;
  export let height = 512;
  export let steps = 4;
  export let seed = 0;
  export let randomizeSeed = false;
  export let modes: Record<Mode, { label: string; steps: number; note: string }> = {
    preview: { label: "快速预览", steps: 4, note: "" },
    quality: { label: "高质量", steps: 9, note: "" }
  };

  const dispatch = createEventDispatcher<{
    submit: void;
    modechange: { mode: Mode };
  }>();

  function normalize(value: number, min: number, max: number, step = 1): number {
    const fallback = Number.isFinite(value) ? value : min;
    const clamped = Math.min(max, Math.max(min, fallback));
    const snapped = Math.round((clamped - min) / step) * step + min;
    return Math.min(max, Math.max(min, snapped));
  }

  function submit(): void {
    steps = normalize(steps, config?.minSteps ?? 1, config?.maxSteps ?? 9, 1);
    seed = Math.max(0, Math.floor(Number.isFinite(seed) ? seed : 0));
    dispatch("submit");
  }

  function switchMode(mode: Mode): void {
    dispatch("modechange", { mode });
  }

  function handleStepsInput(event: Event): void {
    const next = Number((event.currentTarget as HTMLInputElement).value);
    steps = Number.isFinite(next) ? next : config?.minSteps ?? 1;
  }

  function commitSteps(): void {
    steps = normalize(steps, config?.minSteps ?? 1, config?.maxSteps ?? 9, 1);
  }

  function handleSeedInput(event: Event): void {
    const next = Number((event.currentTarget as HTMLInputElement).value);
    seed = Number.isFinite(next) ? next : 0;
  }

  function commitSeed(): void {
    seed = Math.max(0, Math.floor(Number.isFinite(seed) ? seed : 0));
  }
</script>

<form class="card panel" on:submit|preventDefault={submit}>
  <div class="section-head">
    <div>
      <p class="eyebrow">提示词与参数</p>
      <h2 class="panel-title">先定风格，再下笔。</h2>
    </div>
    <p class="scratch-note">{currentNote}</p>
  </div>

  <div class="button-row mode-row">
    {#each Object.entries(modes) as [mode, preset]}
      <button
        type="button"
        class:selected={activeMode === mode}
        class="button mode-button"
        on:click={() => switchMode(mode as Mode)}
      >
        {preset.label}
      </button>
    {/each}
  </div>

  <label class="field">
    <span class="field-label">提示词</span>
    <textarea
      class="textarea"
      bind:value={prompt}
      rows="5"
      placeholder="描述主体、光线、材质、镜头感和背景。"
    ></textarea>
  </label>

  <div class="controls-grid">
    <DimensionControl
      bind:value={width}
      label="宽度"
      min={config?.minSize ?? 256}
      max={config?.maxSize ?? 1024}
      step={config?.sizeStep ?? 64}
    />
    <DimensionControl
      bind:value={height}
      label="高度"
      min={config?.minSize ?? 256}
      max={config?.maxSize ?? 1024}
      step={config?.sizeStep ?? 64}
    />
    <label class="field">
      <span class="field-label">步数</span>
      <input
        class="number-input"
        type="number"
        bind:value={steps}
        min={config?.minSteps ?? 1}
        max={config?.maxSteps ?? 9}
        step="1"
        on:input={handleStepsInput}
        on:change={commitSteps}
        on:blur={commitSteps}
      />
    </label>
    <label class="field">
      <span class="field-label">Seed</span>
      <input
        class="number-input"
        type="number"
        bind:value={seed}
        min="0"
        step="1"
        on:input={handleSeedInput}
        on:change={commitSeed}
        on:blur={commitSeed}
      />
    </label>
  </div>

  <label class="toggle-row">
    <input bind:checked={randomizeSeed} type="checkbox" />
    <span>每次提交都随机换一个 seed</span>
  </label>

  <div class="button-row actions">
    <button class="button primary" disabled={submitting || loading} type="submit">
      {#if submitting}正在送去排队{:else}开始生成{/if}
    </button>
  </div>

  {#if errorMessage}
    <p class="error-note">{errorMessage}</p>
  {/if}
</form>

<style>
  .mode-row {
    margin-bottom: 12px;
  }

  .mode-button {
    padding: 8px 12px;
    font-size: 0.84rem;
  }

  .controls-grid {
    display: grid;
    gap: 10px 12px;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    margin-top: 12px;
  }

  .toggle-row {
    display: flex;
    gap: 10px;
    align-items: center;
    margin-top: 14px;
    font-size: 0.82rem;
  }

  .toggle-row input {
    width: 16px;
    height: 16px;
    margin: 0;
  }

  .actions {
    margin-top: 14px;
  }

  @media (max-width: 640px) {
    .controls-grid {
      grid-template-columns: 1fr;
    }
  }
</style>
