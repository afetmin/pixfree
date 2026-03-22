import type { Env, QuotaSnapshot } from "../types";

interface DailyEntry {
  count: number;
  lastSeenAt: string;
}

function dateKey(now: Date): string {
  return now.toISOString().slice(0, 10);
}

function dailyQuotaKey(day: string, identityHash: string): string {
  return `quota:${day}:${identityHash}`;
}

function lifetimeKey(identityHash: string): string {
  return `user-total:${identityHash}`;
}

const GLOBAL_TOTAL_KEY = "global-total";

async function readDailyEntry(env: Env, day: string, identityHash: string): Promise<DailyEntry> {
  const raw = await env.QUOTA_KV.get(dailyQuotaKey(day, identityHash), "json");
  if (!raw || typeof raw !== "object") {
    return {
      count: 0,
      lastSeenAt: new Date(0).toISOString()
    };
  }

  return {
    count: Number((raw as Record<string, unknown>).count ?? 0),
    lastSeenAt: String((raw as Record<string, unknown>).lastSeenAt ?? new Date(0).toISOString())
  };
}

async function readNumber(env: Env, key: string): Promise<number> {
  return Number((await env.QUOTA_KV.get(key)) ?? "0");
}

export async function getQuotaSnapshot(env: Env, identityHash: string, now = new Date()): Promise<QuotaSnapshot> {
  const dailyLimit = Number(env.DAILY_LIMIT || "3");
  const day = dateKey(now);
  const dailyEntry = await readDailyEntry(env, day, identityHash);
  const lifetimeCount = await readNumber(env, lifetimeKey(identityHash));
  const globalTotalCount = await readNumber(env, GLOBAL_TOTAL_KEY);
  const remainingToday = Math.max(dailyLimit - dailyEntry.count, 0);

  return {
    dailyLimit,
    remainingToday,
    dailyCount: dailyEntry.count,
    lifetimeCount,
    globalTotalCount
  };
}

export async function consumeAcceptedJobQuota(env: Env, identityHash: string, now = new Date()): Promise<QuotaSnapshot> {
  const snapshot = await getQuotaSnapshot(env, identityHash, now);
  if (snapshot.remainingToday <= 0) {
    throw new Error("daily quota exceeded");
  }

  const day = dateKey(now);
  const nextDailyCount = snapshot.dailyCount + 1;
  const nextLifetime = snapshot.lifetimeCount + 1;
  const nextGlobalTotal = snapshot.globalTotalCount + 1;

  await env.QUOTA_KV.put(
    dailyQuotaKey(day, identityHash),
    JSON.stringify({
      count: nextDailyCount,
      lastSeenAt: now.toISOString()
    }),
    {
      expirationTtl: 60 * 60 * 24 * 3
    }
  );
  await env.QUOTA_KV.put(lifetimeKey(identityHash), String(nextLifetime));
  await env.QUOTA_KV.put(GLOBAL_TOTAL_KEY, String(nextGlobalTotal));

  return {
    dailyLimit: snapshot.dailyLimit,
    remainingToday: Math.max(snapshot.dailyLimit - nextDailyCount, 0),
    dailyCount: nextDailyCount,
    lifetimeCount: nextLifetime,
    globalTotalCount: nextGlobalTotal
  };
}

export function toUnlimitedQuotaSnapshot(snapshot: QuotaSnapshot): QuotaSnapshot {
  return {
    ...snapshot,
    dailyLimit: 50,
    remainingToday: 50,
    debugUnlimitedActive: true
  };
}
