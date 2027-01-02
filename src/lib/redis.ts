import { createHash } from 'node:crypto';
import { Redis } from 'ioredis';

// Redis 共用入口（只讀快取 + 計數器，docs/INFRA.md）：
//   - 單條命令超時 ≤2s；失敗降級唔拋錯（fail-open）
//   - 禁止存任務狀態/隊列/恢復日誌（ai_jobs 狀態喺 PG）
// 快取 handler 另見 cache-handler.mjs（production-only）。

const CMD_TIMEOUT_MS = 2_000;

let client: Redis | null = null;
let connectPromise: Promise<Redis | null> | null = null;
let warned = false;

export function getRedis(): Redis | null {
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
          console.warn('[redis] 不可用，功能降級：', err?.message ?? err);
          warned = true;
        }
        client = null;
        connectPromise = null;
        return null;
      });
  }
  return client;
}

/** sha256 前 32 位（IP 假名化入 key） */
export function hashToken(value: string): string {
  return createHash('sha256').update(value).digest('hex').slice(0, 32);
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`redis timeout ${ms}ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

export interface FixedWindowLimitResult {
  allowed: boolean;
  retryAfter: number;
}

/**
 * 固定視窗限流（per-IP + 全域，單一 Lua 原子 INCR+EXPIRE）。
 * Redis 唔可用回 null（caller 決定 fail-open）。
 */
export async function fixedWindowLimit(opts: {
  ipKey: string;
  globalKey: string;
  ipLimit: number;
  ipWindowSeconds: number;
  globalLimit: number;
  globalWindowSeconds: number;
}): Promise<FixedWindowLimitResult | null> {
  const redis = getRedis();
  if (!redis) return null;
  try {
    const script = `
      local ip = redis.call('INCR', KEYS[1])
      if ip == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
      local g = redis.call('INCR', KEYS[2])
      if g == 1 then redis.call('EXPIRE', KEYS[2], ARGV[2]) end
      return {ip, redis.call('TTL', KEYS[1]), g, redis.call('TTL', KEYS[2])}
    `;
    const [ip, ipTtl, g, gTtl] = (await withTimeout(
      redis.eval(script, 2, opts.ipKey, opts.globalKey, opts.ipWindowSeconds, opts.globalWindowSeconds),
      CMD_TIMEOUT_MS,
    )) as [number, number, number, number];
    const allowed = ip <= opts.ipLimit && g <= opts.globalLimit;
    return { allowed, retryAfter: Math.max(Number(ipTtl), Number(gTtl)) };
  } catch {
    return null; // fail-open
  }
}
