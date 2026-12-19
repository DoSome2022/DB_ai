import { WriteError } from '../recovery/errors';
import type { Tx, WriteContext, WriteExecutionResult } from '../recovery/types';

// 實體刪除執行器（payload 原始輸入：{ entityId }），同時服務正常刪除與重放。
// on_delete 在應用層執行（harness 規則）：刪除前查 relation_index 的入向引用，依
// field_relations.on_delete 處理：
//   restrict → 阻斷刪除（WriteError，恢復日誌記 failed）
//   set_null → 清掉引用方 value_reference_id 與 relation_index 行
//   cascade  → 刪除引用方的欄位值與 relation_index 行
// 冪等：實體已無任何欄位值 → 視為成功（重放收斂）。

export async function executeEntityDelete(
  tx: Tx,
  payload: Record<string, unknown>,
  _ctx: WriteContext,
): Promise<WriteExecutionResult> {
  const entityId = typeof payload.entityId === 'string' ? payload.entityId : '';
  if (!entityId) {
    throw new WriteError('INVALID_PAYLOAD', 'entity delete payload 必須含 entityId');
  }

  const values = await tx.fieldValue.findMany({ where: { entityId } });
  if (values.length === 0) {
    return { entityId }; // 已刪除（或從未存在）——重放收斂
  }

  // 入向引用：誰引用了我
  const incoming = await tx.relationIndex.findMany({ where: { targetEntityId: entityId } });
  for (const ref of incoming) {
    const relation = await tx.fieldRelation.findFirst({ where: { sourceFieldId: ref.sourceFieldId } });
    const onDelete = relation?.onDelete ?? 'restrict';

    if (onDelete === 'restrict') {
      throw new WriteError(
        'ENTITY_REFERENCED_RESTRICT',
        `實體被引用（來源實體 ${ref.sourceEntityId}、欄位 ${ref.sourceFieldId}），on_delete=restrict 阻斷刪除`,
      );
    }
    if (onDelete === 'set_null') {
      await tx.fieldValue.updateMany({
        where: { entityId: ref.sourceEntityId, fieldId: ref.sourceFieldId },
        data: { valueReferenceId: null },
      });
      await tx.relationIndex.deleteMany({
        where: { sourceEntityId: ref.sourceEntityId, sourceFieldId: ref.sourceFieldId },
      });
    }
    if (onDelete === 'cascade') {
      const row = await tx.fieldValue.findUnique({
        where: { entityId_fieldId: { entityId: ref.sourceEntityId, fieldId: ref.sourceFieldId } },
      });
      if (row) {
        await tx.fieldValue.delete({ where: { id: row.id } });
        await tx.relationIndex.deleteMany({
          where: { sourceEntityId: ref.sourceEntityId, sourceFieldId: ref.sourceFieldId },
        });
      }
    }
  }

  // 刪除實體本身的全部欄位值與出向 relation_index
  await tx.fieldValue.deleteMany({ where: { entityId } });
  await tx.relationIndex.deleteMany({ where: { sourceEntityId: entityId } });
  return { entityId };
}
