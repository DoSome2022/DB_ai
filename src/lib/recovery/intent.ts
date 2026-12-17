import { Prisma } from '../../generated/prisma/client.js';
import { prisma } from '../db.js';
import { classifyError, sanitizePayload } from './errors.js';
import type { WriteWithRecoveryInput, WriteWithRecoveryResult } from './types.js';

const IPV4_PATTERN = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;
const IPV6_PATTERN = /^[0-9a-fA-F:]+$/;

function isValidIp(value: string): boolean {
  return IPV4_PATTERN.test(value) || (value.includes(':') && IPV6_PATTERN.test(value));
}

/**
 * 先記意圖，再寫資料（harness 核心規則）：
 *
 *   1. 事務外插入 write_recovery_logs，status = 'pending'，payload 存用戶原始輸入（脫敏後）
 *   2. 事務內執行實際業務寫入（轉換邏輯在此執行，重放時重新執行）
 *   3. 成功 → succeeded + completedAt；失敗 → failed + errorCode/errorMessage
 *
 * 容錯：
 *   - 步驟 1 與 2 之間進程崩潰 → 殘留 pending，sweepPending 掃描超時轉 failed，payload 不丟
 *   - 步驟 2 成功、步驟 3 前崩潰 → 殘留 pending，轉 failed 後重放（執行器需冪等/收斂語意）
 *   - 連日誌狀態更新都失敗 → 保留 pending 交由掃描任務兜底
 */
export async function writeWithRecovery(input: WriteWithRecoveryInput): Promise<WriteWithRecoveryResult> {
  const { tableName, action, payload, ctx } = input;

  if ((action === 'UPDATE' || action === 'DELETE') && input.beforeSnapshot === undefined) {
    throw new Error(`writeWithRecovery: ${action} 必須提供 beforeSnapshot`);
  }
  if (!ctx.userId) {
    throw new Error('writeWithRecovery: 業務寫入必須提供 userId（取自服務端 session）');
  }
  if (ctx.requestIp !== undefined && !isValidIp(ctx.requestIp)) {
    throw new Error('writeWithRecovery: requestIp 不合法');
  }

  // idempotency_key 服務端生成（crypto.randomUUID()）；
  // 任務系統重投同一意圖時可傳入既有 key，靠唯一約束防止重複寫入
  const idempotencyKey = input.idempotencyKey ?? crypto.randomUUID();

  // 步驟 1：先記意圖（事務外）
  let log;
  try {
    log = await prisma.writeRecoveryLog.create({
      data: {
        idempotencyKey,
        tableName,
        action,
        recordId: input.recordId ?? null,
        entityId: input.entityId ?? null,
        payload: sanitizePayload(payload) as Prisma.InputJsonValue,
        beforeSnapshot:
          input.beforeSnapshot !== undefined
            ? (sanitizePayload(input.beforeSnapshot) as Prisma.InputJsonValue)
            : undefined,
        status: 'pending',
        shardKey: input.shardKey ?? null,
        userId: ctx.userId,
        actorType: ctx.actorType,
        requestIp: ctx.requestIp ?? null,
      },
    });
  } catch (err) {
    // 同 idempotency_key 重複提交（如佇列重投）：查既有日誌做冪等處理
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      const existing = await prisma.writeRecoveryLog.findUnique({ where: { idempotencyKey } });
      if (existing && (existing.status === 'succeeded' || existing.status === 'recovered')) {
        return {
          ok: true,
          logId: existing.id,
          idempotent: true,
          recordId: existing.recordId ?? undefined,
          entityId: existing.entityId ?? undefined,
        };
      }
      return {
        ok: false,
        logId: existing?.id ?? '',
        errorCode: 'IDEMPOTENCY_KEY_CONFLICT',
        errorMessage: '同 idempotency_key 已有未完成日誌，交由重放任務處理',
      };
    }
    throw err;
  }

  try {
    // 步驟 2：實際業務寫入（事務內）
    const result = await prisma.$transaction((tx) => input.execute(tx, payload, ctx));

    // 步驟 3：成功 → succeeded
    await prisma.writeRecoveryLog.update({
      where: { id: log.id },
      data: {
        status: 'succeeded',
        completedAt: new Date(),
        recordId: result.recordId ?? log.recordId,
        entityId: result.entityId ?? log.entityId,
      },
    });
    return { ok: true, logId: log.id, recordId: result.recordId, entityId: result.entityId };
  } catch (err) {
    // 寫入失敗 → failed（payload 完整保留，可重放）
    const { errorCode, errorMessage } = classifyError(err);
    try {
      await prisma.writeRecoveryLog.update({
        where: { id: log.id },
        data: { status: 'failed', errorCode, errorMessage, completedAt: new Date() },
      });
    } catch {
      // 連日誌更新都失敗（如 DB 短暫不可用）→ 保留 pending，由 sweepPending 轉 failed
    }
    return { ok: false, logId: log.id, errorCode, errorMessage };
  }
}
