import { TABLE_ENTITY, TABLE_FIELD_VALUES } from '../constants';
import type { WriteAction } from '../constants';
import { executeFieldValuesWrite } from '../field-values/write';
import { executeEntityDelete } from '../entities/delete';
import { executeSchemaWrite } from '../schema/write';
import { executeDocumentWrite } from '../documents/write';
import { executeMediaAssetWrite } from '../media/write';
import type { WriteExecutor } from './types';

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

// 實體刪除（on_delete 應用層執行）
registerExecutor(TABLE_ENTITY, 'DELETE', executeEntityDelete);

// Schema 管理（entity_types / field_definitions / field_relations）
for (const table of ['entity_types', 'field_definitions', 'field_relations'] as const) {
  for (const action of ['INSERT', 'UPDATE', 'DELETE'] as const) {
    registerExecutor(table, action, (tx, payload, ctx) => executeSchemaWrite(tx, payload, ctx, table, action));
  }
}

// 媒體資產（T-035/T-040）：INSERT 冪等（重放補 DB 唔重傳 OSS）；DELETE 生命週期清理
registerExecutor('media_assets', 'INSERT', (tx, payload, ctx) => executeMediaAssetWrite(tx, payload, ctx, 'INSERT'));
registerExecutor('media_assets', 'DELETE', (tx, payload, ctx) => executeMediaAssetWrite(tx, payload, ctx, 'DELETE'));

// 文件系統（T-023 / T-026）
for (const table of ['documents', 'document_entities', 'document_records'] as const) {
  for (const action of ['INSERT', 'UPDATE', 'DELETE'] as const) {
    registerExecutor(table, action, (tx, payload, ctx) => executeDocumentWrite(tx, payload, ctx, table, action));
  }
}
