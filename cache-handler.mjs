// Next.js 自訂快取處理器：Redis 共享快取（多實例自託管，docs/INFRA.md）
// 規則（harness）：
//   - 單條命令超時 ≤ 2s（withTimeout）
//   - Redis 故障降級：任何錯誤都不拋給 Next → 視為無快取（重建/直查），應用不 500
//   - 快取僅加速讀取；revalidateTag 以 Redis SET 維護 tag → keys 索引
// 檔案位於專案根：next.config 的 cacheHandler 指向 './cache-handler.mjs'，
// Dockerfile 將其複製進 standalone 映像（standalone 追蹤不到 config 引用的檔案）。

import { Redis } from 'ioredis';

const PREFIX = 'nc:';
const TTL_SECONDS = 24 * 60 * 60;
const CMD_TIMEOUT_MS = 2000;

let client = null;
let connectPromise = null;
let warned = false;

function getClient() {
  if (!client) {
    const url = process.env.REDIS_URL;
    if (!url) return null;
    client = new Redis(url, {
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
      connectTimeout: CMD_TIMEOUT_MS,
      lazyConnect: true,
      retryStrategy: (times) => Math.min(times * 500, CMD_TIMEOUT_MS),
    });
    client.on('error', () => {});
    // lazyConnect：首次觸發連線；之後的呼叫共用已完成的 promise
    connectPromise = client.connect().catch((err) => {
      warnOnce(err);
      return null;
    });
  }
  return client;
}

function warnOnce(err) {
  if (!warned) {
    console.warn('[cache-handler] Redis 不可用，快取降級：', err?.message ?? err);
    warned = true;
  }
}

function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`redis timeout ${ms}ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

export default class CacheHandler {
  async get(key) {
    const c = getClient();
    if (!c) return null;
    try {
      await connectPromise;
      const raw = await withTimeout(c.get(PREFIX + key), CMD_TIMEOUT_MS);
      return raw ? JSON.parse(raw) : null;
    } catch (err) {
      warnOnce(err);
      return null;
    }
  }

  async set(key, data, ctx) {
    const c = getClient();
    if (!c) return;
    try {
      await connectPromise;
      const tags = Array.isArray(ctx?.tags) ? ctx.tags : Array.isArray(data?.tags) ? data.tags : [];
      const pipeline = c.multi();
      pipeline.set(PREFIX + key, JSON.stringify(data), 'EX', TTL_SECONDS);
      for (const tag of tags) {
        pipeline.sadd(PREFIX + 'tag:' + tag, key);
      }
      await withTimeout(pipeline.exec(), CMD_TIMEOUT_MS);
    } catch (err) {
      warnOnce(err);
    }
  }

  async revalidateTag(tags) {
    const c = getClient();
    if (!c) return;
    try {
      await connectPromise;
      const tagList = Array.isArray(tags) ? tags : [tags];
      for (const tag of tagList) {
        const tagKey = PREFIX + 'tag:' + tag;
        const keys = await withTimeout(c.smembers(tagKey), CMD_TIMEOUT_MS);
        if (keys.length > 0) {
          await withTimeout(c.del(...keys.map((k) => PREFIX + k)), CMD_TIMEOUT_MS);
        }
        await withTimeout(c.del(tagKey), CMD_TIMEOUT_MS);
      }
    } catch (err) {
      warnOnce(err);
    }
  }
}
