import type { Prisma } from '../../generated/prisma/client.js';
import type { ActorType, WriteAction } from '../constants.js';

/** Prisma 互動式事務客戶端（業務寫入在事務內執行） */
export type Tx = Prisma.TransactionClient;

/** 寫入上下文：userId 一律取自服務端 session（禁止信任客戶端傳入） */
export interface WriteContext {
  userId: string;
  actorType: ActorType;
  requestIp?: string;
}

export interface WriteExecutionResult {
  recordId?: string;
  entityId?: string;
}

/**
 * 業務寫入執行器：payload 為用戶原始輸入，轉換邏輯在此執行。
 * 同一執行器同時服務「正常寫入」與「重放」，重放時重新執行轉換（不存轉換後物件）。
 */
export type WriteExecutor = (
  tx: Tx,
  payload: Record<string, unknown>,
  ctx: WriteContext,
) => Promise<WriteExecutionResult>;

export interface WriteWithRecoveryInput {
  tableName: string;
  action: WriteAction;
  recordId?: string;
  entityId?: string;
  /** 用戶原始輸入（完整、未轉換），恢復核心。儲存前會脫敏。 */
  payload: Record<string, unknown>;
  /** 寫入前行快照，UPDATE/DELETE 必需 */
  beforeSnapshot?: Record<string, unknown>;
  shardKey?: string;
  /**
   * 冪等鍵。一般呼叫留空由服務端生成（crypto.randomUUID()）；
   * 任務系統重投同一意圖時傳入先前生成的值，重複提交不會產生重複業務資料。
   */
  idempotencyKey?: string;
  ctx: WriteContext;
  execute: WriteExecutor;
}

export interface WriteWithRecoveryResult {
  ok: boolean;
  logId: string;
  /** 同 idempotency_key 已有成功記錄，本次未實際寫入 */
  idempotent?: boolean;
  recordId?: string;
  entityId?: string;
  errorCode?: string;
  errorMessage?: string;
}

export interface ReplayResult {
  ok: boolean;
  logId?: string;
  /** 未重放的原因（LOG_NOT_FOUND / STATUS_* / NO_EXECUTOR / 冪等命中 / 失敗錯誤碼） */
  reason?: string;
}
