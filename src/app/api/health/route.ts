import { Redis } from 'ioredis';
import { NextResponse } from 'next/server';
import { prisma } from '../../../lib/db';
import { pingMongo } from '../../../lib/mongo';
import { aiStatus } from '../../../lib/ai/health';

// 健康檢查：PostgreSQL / Redis / MongoDB 即時狀態（T-006 接入 Mongo）。
// 語意：Postgres 可用 → 200（Redis/Mongo 斷線為「降級」，唔 500）；Postgres 不可用 → 503。

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const REDIS_TIMEOUT_MS = 2000; // 單條命令超時 ≤ 2s（harness 規則）

let redis: Redis | null = null;

function getRedis(): Redis | null {
  const url = process.env.REDIS_URL;
  if (!url) return null;
  if (redis === null) {
    redis = new Redis(url, {
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
      connectTimeout: REDIS_TIMEOUT_MS,
      lazyConnect: true,
    });
    // ping 失敗以狀態呈現，避免 unhandled error 打掛進程
    redis.on('error', () => {});
  }
  return redis;
}

async function checkDb(): Promise<string> {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return 'connected';
  } catch {
    return 'disconnected';
  }
}

/** 等待 client 就緒（首次呼叫由本函式觸發連線）；連線中/重連中的並發請求共用同一過程 */
function waitForReady(client: Redis, timeoutMs: number): Promise<'ready' | 'timeout'> {
  if (client.status === 'ready') return Promise.resolve('ready');
  return new Promise((resolve) => {
    const done = (result: 'ready' | 'timeout'): void => {
      clearTimeout(timer);
      client.removeListener('ready', onReady);
      client.removeListener('close', onClose);
      client.removeListener('error', onError);
      resolve(result);
    };
    const timer = setTimeout(() => done('timeout'), timeoutMs);
    const onReady = (): void => done('ready');
    const onClose = (): void => done('timeout');
    const onError = (): void => {}; // 連線錯誤由 timeout/ready 收斂，避免 unhandled error
    client.once('ready', onReady);
    client.once('close', onClose);
    client.on('error', onError);
  });
}

async function checkRedis(): Promise<string> {
  const client = getRedis();
  if (client === null) return 'not_configured';
  try {
    // 首次呼叫觸發連線（lazyConnect）；connect() 拋錯交由下方 waitForReady 以 timeout 收斂
    if (client.status === 'wait') {
      client.connect().catch(() => {});
    }
    if ((await waitForReady(client, REDIS_TIMEOUT_MS)) !== 'ready') {
      return 'disconnected';
    }
    const pong = await Promise.race([
      client.ping(),
      new Promise<'timeout'>((resolve) => setTimeout(() => resolve('timeout'), REDIS_TIMEOUT_MS)),
    ]);
    return pong === 'PONG' ? 'connected' : 'disconnected';
  } catch (err) {
    const detail = err instanceof Error ? err.message.slice(0, 120) : String(err).slice(0, 120);
    return `disconnected: ${detail}`;
  }
}

async function checkMongo(): Promise<string> {
  if (!process.env.MONGODB_URI) return 'not_configured';
  try {
    const ok = await Promise.race([
      pingMongo(),
      new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 5000)),
    ]);
    return ok ? 'connected' : 'disconnected';
  } catch {
    return 'disconnected';
  }
}

export async function GET() {
  const [db, redis, mongo, ai] = await Promise.all([checkDb(), checkRedis(), checkMongo(), aiStatus()]);
  const ok = db === 'connected';
  const degraded =
    db === 'connected' && (redis !== 'connected' || mongo !== 'connected' || ai.allDown);
  return NextResponse.json(
    { status: ok ? (degraded ? 'degraded' : 'ok') : 'degraded', db, redis, mongo, ai },
    { status: ok ? 200 : 503 },
  );
}
