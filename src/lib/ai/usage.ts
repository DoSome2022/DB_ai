import { prisma } from '../db';
import { getRedis } from '../redis';

// AI 用量與配額（T-038，docs/AI.md）：
//   - 配額主存儲喺 PostgreSQL ai_usage；Redis 只做每日計數加速（唔係主存儲）
//   - 超額策略：拒絕並回 quota 提示（AI_DAILY_TOKEN_LIMIT 未設 → 唔限）
//   - 高頻分析型寫入唔經 write_recovery_logs（可容忍偶發丟失，DEBUG_LOG 記錄）

/** 每次呼叫即時讀 env（部署切換唔使重啟；0 = 唔限） */
export function dailyTokenLimit(): number {
  return Number(process.env.AI_DAILY_TOKEN_LIMIT ?? 0);
}

/** 粗略 token 估算（中文約 1 char ≈ 1 token；英文 4 char ≈ 1 token——無 provider 回傳時用） */
export function estimateTokens(value: unknown): number {
  const text = typeof value === 'string' ? value : JSON.stringify(value ?? '');
  const cjk = (text.match(/[一-鿿]/g) ?? []).length;
  const other = text.length - cjk;
  return cjk + Math.ceil(other / 4);
}

function dayKey(userId: string): string {
  const d = new Date();
  const ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  return `ai:usage:day:${userId}:${ymd}`;
}

/** 記錄一筆用量（PG insert + Redis 日計數加速） */
export async function recordAiUsage(input: {
  userId?: string | null;
  role: string;
  provider: string;
  tokensIn: number;
  tokensOut: number;
}): Promise<void> {
  try {
    await prisma.aiUsage.create({
      data: {
        userId: input.userId ?? null,
        role: input.role,
        provider: input.provider,
        tokensIn: input.tokensIn,
        tokensOut: input.tokensOut,
      },
    });
    if (input.userId) {
      const redis = getRedis();
      if (redis) {
        const total = input.tokensIn + input.tokensOut;
        await redis
          .multi()
          .incrby(dayKey(input.userId), total)
          .expire(dayKey(input.userId), 48 * 60 * 60)
          .exec()
          .catch(() => {});
      }
    }
  } catch (err) {
    // 計費記錄失敗唔阻斷主流程
    console.warn('[ai-usage] 記錄失敗：', err);
  }
}

/** 今日用量（Redis 加速；未命中 → PG 計落 Redis） */
export async function todayUsage(userId: string): Promise<number> {
  const redis = getRedis();
  if (redis) {
    try {
      const cached = await redis.get(dayKey(userId));
      if (cached !== null) return Number(cached);
    } catch {
      // fallthrough
    }
  }
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const rows = await prisma.aiUsage.findMany({
    where: { userId, createdAt: { gte: start } },
    select: { tokensIn: true, tokensOut: true },
  });
  const total = rows.reduce<number>((acc: number, r: { tokensIn: number; tokensOut: number }) => acc + r.tokensIn + r.tokensOut, 0);
  if (redis) {
    await redis.set(dayKey(userId), String(total), 'EX', 48 * 60 * 60).catch(() => {});
  }
  return total;
}

export type QuotaCheck = { allowed: true } | { allowed: false; limit: number; used: number };

/** 配額檢查：今日用量 vs 上限（未設上限 → 放行） */
export async function checkAiQuota(userId: string): Promise<QuotaCheck> {
  const limit = dailyTokenLimit();
  if (limit <= 0) return { allowed: true };
  const used = await todayUsage(userId);
  if (used >= limit) {
    return { allowed: false, limit, used };
  }
  return { allowed: true };
}
