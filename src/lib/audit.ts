import { prisma } from './db';
import type { Prisma } from '../generated/prisma/client';
import { maskPii } from './ai/privacy';

// 審計日誌（T-039，SCHEMA.md）：統一審計「誰/何時/什麼操作/脫敏後內容」。
// 存 PostgreSQL（唔存 MongoDB，RECOVERY_LOG.md）；高頻記錄型寫入唔經
// write_recovery_logs（決策記 DEBUG_LOG）。
// detail 落庫前一律 PII 遮罩（禁止明文）。

export type AuditActor = 'user' | 'ai' | 'whatsapp' | 'system';

export async function recordAudit(input: {
  actorType: AuditActor;
  userId?: string | null;
  action: string;
  detail?: Record<string, unknown>;
  requestIp?: string | null;
}): Promise<void> {
  try {
    // 脫敏：detail JSON 字串化 → 遮罩 PII → 還原成 JSON（遮罩後安全落庫）
    let safeDetail: Prisma.InputJsonValue | null = null;
    if (input.detail) {
      const masked = maskPii(JSON.stringify(input.detail)).masked;
      try {
        safeDetail = JSON.parse(masked) as Prisma.InputJsonValue;
      } catch {
        safeDetail = { raw: masked } as Prisma.InputJsonValue; // 唔係合法 JSON 就存字串
      }
    }
    await prisma.auditLog.create({
      data: {
        actorType: input.actorType,
        userId: input.userId ?? null,
        action: input.action,
        ...(safeDetail !== null ? { detail: safeDetail } : {}),
        requestIp: input.requestIp ?? null,
      },
    });
  } catch (err) {
    // 審計失敗唔阻斷主流程
    console.warn('[audit] 記錄失敗：', err);
  }
}

export interface AuditFilter {
  action?: string;
  userId?: string;
  limit?: number;
}

/** 查詢審計（admin 用；最近優先） */
export async function listAudit(filter: AuditFilter = {}): Promise<Array<{
  id: string;
  actorType: string;
  userId: string | null;
  action: string;
  detail: unknown;
  requestIp: string | null;
  createdAt: Date;
}>> {
  const rows = await prisma.auditLog.findMany({
    where: {
      ...(filter.action ? { action: filter.action } : {}),
      ...(filter.userId ? { userId: filter.userId } : {}),
    },
    orderBy: { createdAt: 'desc' },
    take: filter.limit ?? 100,
  });
  return rows.map((r) => ({
    id: r.id,
    actorType: r.actorType,
    userId: r.userId,
    action: r.action,
    detail: r.detail,
    requestIp: r.requestIp,
    createdAt: r.createdAt,
  }));
}
