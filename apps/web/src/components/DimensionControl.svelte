<script lang="ts">
  export let label = "";
  export let value = 512;
  export let min = 256;
  export let max = 1024;
  export let step = 64;

  let rangeValue = value;
  let inputValue = String(value);

  function normalize(next: number): number {
    const fallback = Number.isFinite(value) ? value : min;
    const candidate = Number.isFinite(next) ? next : fallback;
    const clamped = Math.min(max, Math.max(min, candidate));
    const snapped = Math.round((clamped - min) / step) * step + min;
    return Math.min(max, Math.max(min, snapped));
  }

  $: normalizedValue = normalize(value);
  $: progress = max > min ? ((normalizedValue - min) / (max - min)) * 100 : 0;
  $: rangeValue = normalizedValue;
  $: if (inputValue === "" || Number(inputValue) !== normalizedValue) {
    inputValue = String(normalizedValue);
  }

  function handleRangeInput(event: Event): void {
    const next = Number((event.currentTarget as HTMLInputElement).value);
    value = normalize(next);
  }

  function handleNumberInput(event: Event): void {
    inputValue = (event.currentTarget as HTMLInputElement).value;
    const next = Number(inputValue);
    if (Number.isFinite(next)) {
      value = next;
    }
  }

  function commitNumberInput(): void {
    value = normalize(Number(inputValue));
    inputValue = String(value);
  }
</script>

<label class="field dimension-row">
  <span class="field-label">{label}</span>
  <div class="dimension-controls">
    <input
      class="range-input"
      type="range"
      bind:value={rangeValue}
      style={`--range-progress: ${progress}%`}
      {min}
      {max}
      {step}
      on:input={handleRangeInput}
    />
    <input
      class="number-input compact"
      type="number"
      value={inputValue}
      {min}
      {max}
      {step}
      on:input={handleNumberInput}
      on:change={commitNumberInput}
      on:blur={commitNumberInput}
    />
  </div>
</label>

<style>
  .dimension-row {
    gap: 4px;
  }

  .dimension-controls {
    display: grid;
    gap: 10px;
    grid-template-columns: minmax(0, 1fr) 104px;
    align-items: center;
  }

  .range-input {
    width: 100%;
    margin: 0;
    padding: 0;
    height: 20px;
    appearance: none;
    background: transparent;
    box-shadow: none;
  }

  .range-input::-webkit-slider-runnable-track {
    height: 6px;
    border-radius: 999px;
    border: 1px solid rgba(44, 44, 44, 0.28);
    background:
      linear-gradient(
        to right,
        #2c2c2c 0%,
        #2c2c2c var(--range-progress),
        rgba(44, 44, 44, 0.12) var(--range-progress),
        rgba(44, 44, 44, 0.12) 100%
      );
  }

  .range-input::-webkit-slider-thumb {
    appearance: none;
    width: 18px;
    height: 18px;
    margin-top: -7px;
    border: 2px solid #2c2c2c;
    border-radius: 999px;
    background: #f5f0e8;
    box-shadow: 1px 1px 0 rgba(44, 44, 44, 0.3);
  }

  .range-input::-moz-range-track {
    height: 6px;
    border-radius: 999px;
    border: 1px solid rgba(44, 44, 44, 0.28);
    background: rgba(44, 44, 44, 0.12);
  }

  .range-input::-moz-range-progress {
    height: 6px;
    border-radius: 999px;
    background: #2c2c2c;
  }

  .range-input::-moz-range-thumb {
    width: 18px;
    height: 18px;
    border: 2px solid #2c2c2c;
    border-radius: 999px;
    background: #f5f0e8;
    box-shadow: 1px 1px 0 rgba(44, 44, 44, 0.3);
  }

  .compact {
    padding: 8px 10px;
    text-align: center;
  }

  @media (max-width: 640px) {
    .dimension-controls {
      grid-template-columns: 1fr 92px;
    }
  }
</style>
