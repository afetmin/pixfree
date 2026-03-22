<script lang="ts">
  import type { QuotaResponse } from "../types";

  export let quota: QuotaResponse | null = null;

  const stats = [
    {
      label: "今日剩余",
      read: (value: QuotaResponse | null) => (value ? String(value.remainingToday) : "...")
    },
    {
      label: "累计提交",
      read: (value: QuotaResponse | null) => (value ? String(value.lifetimeCount) : "...")
    },
    {
      label: "全局请求",
      read: (value: QuotaResponse | null) => (value ? String(value.globalTotalCount) : "...")
    }
  ];
</script>

<section class="card hero">
  <div class="hero-copy">
    <p class="eyebrow">PIXFREE</p>
    <h1>本地优先，完全免费</h1>
  </div>

  <div class="stats-strip" aria-label="使用统计">
    {#each stats as stat}
      <div class="stat-item">
        <span>{stat.label}</span>
        <strong>{stat.read(quota)}</strong>
      </div>
    {/each}
  </div>
</section>

<style>
  .hero {
    display: grid;
    gap: 12px;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    padding: 14px 16px;
    margin-bottom: 12px;
  }

  .hero-copy {
    min-width: 0;
  }

  .hero-copy h1 {
    margin: 0;
    font-family: "Segoe Print", "Bradley Hand", cursive;
    font-size: clamp(1.6rem, 2.3vw, 2.5rem);
    font-weight: 700;
    line-height: 1.04;
    white-space: nowrap;
  }

  .stats-strip {
    display: grid;
    grid-template-columns: repeat(3, minmax(92px, 1fr));
    gap: 8px;
    min-width: 330px;
    padding: 8px 10px;
    background: #faf5ed;
    border: 2px dashed #2c2c2c;
    border-radius: 2px;
    box-shadow: 1px 1px 0 rgba(44, 44, 44, 0.25);
  }

  .stat-item {
    display: grid;
    gap: 2px;
    min-width: 0;
  }

  .stat-item span {
    font-size: 0.76rem;
    opacity: 0.82;
    white-space: nowrap;
  }

  .stat-item strong {
    font-family: "Segoe Print", "Bradley Hand", cursive;
    font-size: 1.05rem;
    line-height: 1.1;
  }

  @media (max-width: 920px) {
    .hero {
      grid-template-columns: 1fr;
      align-items: start;
    }

    .stats-strip {
      min-width: 0;
      width: 100%;
    }
  }

  @media (max-width: 640px) {
    .stats-strip {
      grid-template-columns: repeat(3, minmax(0, 1fr));
    }

    .hero-copy h1 {
      white-space: normal;
    }
  }
</style>
