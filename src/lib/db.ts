import './env';

import { PrismaPg } from '@prisma/adapter-pg';
import pg, { Client } from 'pg';
import { PrismaClient } from '../generated/prisma/client';

// 開發環境熱重載避免連線數爆炸；生產環境每次建立單例即可
const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

/** 查詢計數器：N+1 驗證與除錯用 */
export const queryCounter = { count: 0 };

// pg 沒有 query 事件：patch Client.prototype.query 統計所有查詢（pool.query 亦經此路徑）
const originalQuery = Client.prototype.query;
Client.prototype.query = function queryWithCount(this: Client, ...args: unknown[]) {
  queryCounter.count += 1;
  return (originalQuery as (...a: unknown[]) => unknown).apply(this, args);
} as unknown as typeof Client.prototype.query;

function createPrismaClient(): PrismaClient {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('DATABASE_URL 未設定（請檢查 .env.local）');
  }
  // Prisma 7：pg 驅動（driver adapter），與容器內 postgres:5432 同源。
  // 自建 Pool；idle client 錯誤不應打掛進程。
  const pool = new pg.Pool({ connectionString, max: 10 });
  pool.on('error', () => {});
  const adapter = new PrismaPg(pool);
  return new PrismaClient({ adapter });
}

function getClient(): PrismaClient {
  if (globalForPrisma.prisma === undefined) {
    globalForPrisma.prisma = createPrismaClient();
  }
  return globalForPrisma.prisma;
}

// 惰性建立：Next.js build 期會執行模組頂層（collect page data），
// 建置階段不得要求 DATABASE_URL —— 首次實際使用時才建立連線。
// Proxy 保持既有 `prisma.x.y()` 呼叫方式不變。
export const prisma: PrismaClient = new Proxy({} as PrismaClient, {
  get(_target, prop, receiver) {
    const client = getClient();
    const value = Reflect.get(client, prop, receiver);
    return typeof value === 'function' ? value.bind(client) : value;
  },
});
