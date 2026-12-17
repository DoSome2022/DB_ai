import { TABLE_FIELD_VALUES } from '../constants.js';
import type { WriteAction } from '../constants.js';
import { executeFieldValuesWrite } from '../field-values/write.js';
import type { WriteExecutor } from './types.js';

/**
 * 重放執行器註冊表：依 table_name + action 找回轉換邏輯。
 * payload 只存用戶原始輸入，轉換邏輯在重放時重新執行 —— 因此執行器必須在此註冊。
 *
 * 新增業務表時：實作 executor 後於下方註冊，重放任務即可覆蓋該表。
 */
const registry = new Map<string, WriteExecutor>();

export function registerExecutor(tableName: string, action: WriteAction, executor: WriteExecutor): void {
  registry.set(`${tableName}:${action}`, executor);
}

export function getExecutor(tableName: string, action: WriteAction): WriteExecutor | undefined {
  return registry.get(`${tableName}:${action}`);
}

// ─── 已接入寫入恢復的表 ──────────────────────────────────────────
for (const action of ['INSERT', 'UPDATE', 'DELETE'] as const) {
  registerExecutor(TABLE_FIELD_VALUES, action, (tx, payload, ctx) =>
    executeFieldValuesWrite(tx, payload, ctx, action),
  );
}
