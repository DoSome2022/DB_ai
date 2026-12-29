import { Redis } from 'ioredis';

// AI 結果快取（docs/AI.md 即時性設計）：Redis 只做結果快取（只讀加速）。
// 硬約束：禁止 Redis 當隊列 / 任務狀態 / 恢復日誌 —— 狀態一律喺 ai_jobs 表。
// 單條命令超時 ≤2s；Redis 唔可用一律降級（回 null，唔拋錯）。

const CMD_TIMEOUT_MS = 2_000;
const RESULT_TTL_SECONDS = 24 * 60 * 60; // 24h
const KEY_PREFIX = 'ai:result:';

let client: Redis | null = null;
let connectPromise: Promise<Redis | null> | null = null;
let warned = false;

function getClient(): Redis | null {
  const url = process.env.REDIS_URL;
  if (!url) return null;
  if (!client) {
    client = new Redis(url, {
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
      connectTimeout: CMD_TIMEOUT_MS,
      lazyConnect: true,
      retryStrategy: (times) => Math.min(times * 500, CMD_TIMEOUT_MS),
    });
    client.on('error', () => {});
    connectPromise = client
      .connect()
      .then(() => client)
      .catch((err) => {
        if (!warned) {
          console.warn('[ai/redis-cache] Redis 不可用，結果快取降級：', err?.message ?? err);
          warned = true;
        }
        return null;
      });
  }
  return client;
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`redis timeout ${ms}ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/** 讀結果快取；miss / 降級一律回 null（唔拋錯） */
export async function getCachedResult(key: string): Promise<unknown | null> {
  try {
    const c = getClient();
    if (!c) return null;
    const raw = await withTimeout(c.get(`${KEY_PREFIX}${key}`), CMD_TIMEOUT_MS);
    if (!raw) return null;
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
}

/** 寫結果快取（best-effort；失敗唔影響 job 狀態） */
export async function setCachedResult(key: string, value: unknown): Promise<void> {
  try {
    const c = getClient();
    if (!c) return;
    await withTimeout(
      c.set(`${KEY_PREFIX}${key}`, JSON.stringify(value), 'EX', RESULT_TTL_SECONDS),
      CMD_TIMEOUT_MS,
    );
  } catch {
    // 降級：快取寫唔入唔影響正確性
  }
}
