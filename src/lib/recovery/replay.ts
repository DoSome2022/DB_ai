import { prisma } from '../db.js';
import { MAX_REPLAY_RETRY, PENDING_TIMEOUT_MS } from '../constants.js';
import { classifyError } from './errors.js';
import { getExecutor } from './registry.js';
import type { ReplayResult, WriteContext } from './types.js';

/**
 * pending 超時掃描：步驟 1 與 2 之間進程崩潰（或日誌狀態更新失敗）留下的 pending，
 * 超過 PENDING_TIMEOUT_MS 未確認 → 轉 failed（payload 不丟），交由重放任務處理。
 * 掃描走 idx_recovery_status_retry partial index。
 */
export async function sweepPending(now: Date = new Date()): Promise<number> {
  const timeoutAt = new Date(now.getTime() - PENDING_TIMEOUT_MS);
  const result = await prisma.writeRecoveryLog.updateMany({
    where: { status: 'pending', createdAt: { lt: timeoutAt } },
    data: {
      status: 'failed',
      errorCode: 'PENDING_TIMEOUT',
      errorMessage: '寫入超時未確認（可能崩潰於意圖記錄與業務寫入之間），payload 保留待重放',
      completedAt: now,
    },
  });
  return result.count;
}

/**
 * 重放掃描：status = 'failed' 且 retry_count < MAX_REPLAY_RETRY 的日誌逐一重放。
 * 超過上限的留待人工（掃描不再拾取）。
 */
export async function sweepReplay(now: Date = new Date()): Promise<ReplayResult[]> {
  const candidates = await prisma.writeRecoveryLog.findMany({
    where: { status: 'failed', retryCount: { lt: MAX_REPLAY_RETRY } },
    orderBy: { createdAt: 'asc' },
  });
  const results: ReplayResult[] = [];
  for (const log of candidates) {
    results.push(await replayLog(log.id, now));
  }
  return results;
}

/**
 * 重放單筆日誌：
 *   1. 冪等檢查：idempotency_key 在表上唯一，日誌自身狀態即該 key 的狀態 ——
 *      僅 failed 才重放（succeeded/recovered 跳過，pending 待超時掃描）
 *   2. 依 table_name 找回執行器，用 payload（原始輸入）重新執行轉換邏輯
 *   3. 成功 → recovered；失敗 → retry_count++
 * 重放寫入的資料：created_by 繼承原日誌 user_id，actor_type = 'system'
 */
export async function replayLog(logId: string, now: Date = new Date()): Promise<ReplayResult> {
  const log = await prisma.writeRecoveryLog.findUnique({ where: { id: logId } });
  if (!log) return { ok: false, reason: 'LOG_NOT_FOUND' };
  if (log.status !== 'failed') return { ok: false, logId, reason: `STATUS_${log.status.toUpperCase()}` };

  const executor = getExecutor(log.tableName, log.action as 'INSERT' | 'UPDATE' | 'DELETE');
  if (!executor) return { ok: false, logId, reason: 'NO_EXECUTOR' };

  // 重放：created_by 繼承原日誌 user_id（系統任務為 null → 執行器會拒絕，轉人工）
  const ctx: WriteContext = { userId: log.userId ?? '', actorType: 'system' };

  try {
    const result = await prisma.$transaction((tx) =>
      executor(tx, log.payload as Record<string, unknown>, ctx),
    );
    await prisma.writeRecoveryLog.update({
      where: { id: log.id },
      data: {
        status: 'recovered',
        completedAt: now,
        recordId: result.recordId ?? log.recordId,
        entityId: result.entityId ?? log.entityId,
      },
    });
    return { ok: true, logId };
  } catch (err) {
    const { errorCode, errorMessage } = classifyError(err);
    await prisma.writeRecoveryLog.update({
      where: { id: log.id },
      data: { retryCount: { increment: 1 }, errorCode, errorMessage },
    });
    return { ok: false, logId, reason: errorCode };
  }
}
