import { createHash } from 'node:crypto';
import { z } from 'zod';
import { Prisma } from '../../generated/prisma/client';
import { prisma } from '../db';
import type { AiRole } from './provider';
import { AiProviderError } from './provider';
import { processAiJob } from './worker';
import { getCachedResult, setCachedResult } from './redis-cache';
import { checkAiQuota, estimateTokens, recordAiUsage } from './usage';
import { resolveProvider } from './router';
import { recordEvent } from '../observability';

// ai_jobs 隊列（T-015，docs/AI.md 即時性設計 + SCHEMA.md 第 8 節）：
//   相同輸入 → Redis 結果快取命中直接返回；
//   未命中 → 插 ai_jobs（pending）→ worker 處理 → 結果寫回 Redis + succeeded。
// 硬約束：Redis 只做結果快取；狀態機只喺 ai_jobs 表。
// 冪等：idempotency_key = sha256(role + 正規化輸入)；重複提交唔產生重複任務。

export const AI_JOB_MAX_RETRY = 3;

export type AiJobStatus = 'pending' | 'running' | 'succeeded' | 'failed';

export interface AiJobView {
  id: string;
  role: AiRole;
  status: AiJobStatus;
  result: unknown;
  errorCode: string | null;
  errorMessage: string | null;
  retryCount: number;
  cached: boolean;
}

const roleSchema = z.enum(['maintainer', 'extractor', 'retriever', 'conversational']);

/** 穩定字串化（key 排序）：相同語意輸入 → 相同指紋 */
function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(',')}}`;
}

export function aiJobFingerprint(role: AiRole, input: unknown): string {
  return createHash('sha256').update(`${role}\n${stableStringify(input)}`).digest('hex');
}

function toView(row: {
  id: string;
  role: string;
  status: string;
  result: unknown;
  errorCode: string | null;
  errorMessage: string | null;
  retryCount: number;
}, cached: boolean): AiJobView {
  return {
    id: row.id,
    role: row.role as AiRole,
    status: row.status as AiJobStatus,
    result: row.result,
    errorCode: row.errorCode,
    errorMessage: row.errorMessage,
    retryCount: row.retryCount,
    cached,
  };
}

/**
 * 提交任務：Redis 命中 → 直接回結果；否則冪等入隊（pending）。
 * 相同輸入重複提交 → 回既有任務（唔會產生重複資料）。
 * 配額超限（T-038）→ 回 quotaExceeded 標記（唔入隊）。
 */
export async function submitAiJob({
  role,
  input,
  userId,
}: {
  role: AiRole;
  input: unknown;
  userId: string;
}): Promise<AiJobView | { quotaExceeded: true; limit: number; used: number }> {
  const parsedRole = roleSchema.parse(role);

  // 配額檢查（AI.md：超額降級=拒絕；未設上限放行）
  const quota = await checkAiQuota(userId);
  if (!quota.allowed) {
    return { quotaExceeded: true, limit: quota.limit, used: quota.used };
  }

  const fingerprint = aiJobFingerprint(parsedRole, input);

  // 1. Redis 結果快取（只讀加速；miss/降級照行）
  const cached = await getCachedResult(fingerprint);
  if (cached !== null) {
    const existing = await prisma.aiJob.findUnique({ where: { idempotencyKey: fingerprint } });
    if (existing) {
      return toView(existing, true);
    }
    return {
      id: '',
      role: parsedRole,
      status: 'succeeded',
      result: cached,
      errorCode: null,
      errorMessage: null,
      retryCount: 0,
      cached: true,
    };
  }

  // 2. 冪等入隊：先查後插（P2002 競態兜底）
  const existing = await prisma.aiJob.findUnique({ where: { idempotencyKey: fingerprint } });
  if (existing) {
    return toView(existing, false);
  }
  try {
    const row = await prisma.aiJob.create({
      data: {
        idempotencyKey: fingerprint,
        role: parsedRole,
        input: input as Prisma.InputJsonValue,
        status: 'pending',
        userId,
        actorType: 'user',
      },
    });
    return toView(row, false);
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      const raced = await prisma.aiJob.findUnique({ where: { idempotencyKey: fingerprint } });
      if (raced) return toView(raced, false);
    }
    throw error;
  }
}

/**
 * Worker 消費（階段一 Route Handler 輪詢 / 階段二獨立容器共用）：
 * FOR UPDATE SKIP LOCKED 搶 pending + failed（retry < 上限），
 * 逐個跑 role 管線 → succeeded（結果寫回 Redis）/ failed（retry_count++）。
 */
export async function processPendingJobs(limit = 5): Promise<{
  processed: number;
  succeeded: number;
  failed: number;
  details: Array<{ id: string; status: string; errorCode?: string | null }>;
}> {
  const claimed: Array<{ id: string; role: string; input: unknown; userId: string | null }> = [];
  await prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM ai_jobs
      WHERE status IN ('pending', 'failed') AND retry_count < ${AI_JOB_MAX_RETRY}
      ORDER BY created_at ASC
      LIMIT ${limit}
      FOR UPDATE SKIP LOCKED
    `;
    for (const { id } of rows) {
      const job = await tx.aiJob.update({
        where: { id },
        data: { status: 'running' },
        select: { id: true, role: true, input: true, userId: true },
      });
      claimed.push(job);
    }
  });

  const details: Array<{ id: string; status: string; errorCode?: string | null }> = [];
  let succeeded = 0;
  let failed = 0;

  for (const job of claimed) {
    const fingerprint = aiJobFingerprint(job.role as AiRole, job.input);
    const providerName = (await resolveProvider(job.role as AiRole))?.provider.name ?? job.role;
    try {
      const result = await processAiJob({
        role: job.role as AiRole,
        input: job.input,
        userId: job.userId ?? undefined,
      });
      await prisma.aiJob.update({
        where: { id: job.id },
        data: {
          status: 'succeeded',
          result: result as Prisma.InputJsonValue,
          completedAt: new Date(),
        },
      });
      await setCachedResult(fingerprint, result); // best-effort
      // 成本追蹤（T-038）：成功記 in+out（估算）
      void recordAiUsage({
        userId: job.userId,
        role: job.role,
        provider: providerName,
        tokensIn: estimateTokens(job.input),
        tokensOut: estimateTokens(result),
      });
      succeeded += 1;
      details.push({ id: job.id, status: 'succeeded' });
    } catch (error) {
      const code = error instanceof AiProviderError ? 'AI_UNAVAILABLE' : 'PROCESS_FAILED';
      await prisma.aiJob.update({
        where: { id: job.id },
        data: {
          status: 'failed',
          errorCode: code,
          errorMessage: String(error instanceof Error ? error.message : error).slice(0, 500),
          retryCount: { increment: 1 },
          completedAt: new Date(),
        },
      });
      // 成本追蹤：失敗記 in（attempt 成本）
      void recordAiUsage({
        userId: job.userId,
        role: job.role,
        provider: providerName,
        tokensIn: estimateTokens(job.input),
        tokensOut: 0,
      });
      failed += 1;
      details.push({ id: job.id, status: 'failed', errorCode: code });
      recordEvent('queue.consume_failed', { jobId: job.id, role: job.role, code });
    }
  }

  return { processed: claimed.length, succeeded, failed, details };
}
