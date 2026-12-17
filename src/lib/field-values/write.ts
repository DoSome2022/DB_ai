import { z } from 'zod';
import type { WriteAction } from '../constants.js';
import { WriteError } from '../recovery/errors.js';
import { formatZodIssues, validateValue } from '../validation/field-config.js';
import type { Tx, WriteContext, WriteExecutionResult } from '../recovery/types.js';
import { Prisma } from '../../generated/prisma/client.js';

// field_values 寫入執行器（同時服務正常寫入與重放）。
// 規則（harness）：
//   - entityTypeId 冗餘欄位隨 entityId 同步寫入 —— 以 payload.entityTypeId 必須等於
//     field.entityTypeId 保證一致
//   - dataType = reference：valueReferenceId 必須非空，寫入前校驗目標實體存在
//     （實體記錄 = field_values 中已有該 entity_id 的值），並同步 relation_index
//   - INSERT 採 upsert 語意：崩潰在「寫入成功、日誌未確認」之間時，
//     重放不會撞 (entity_id, field_id) 唯一約束 → 重放收斂、不產生重複資料
//   - created_by 必須非空（重放時繼承原日誌 user_id，系統任務為 null → 拒絕轉人工）

const insertPayloadSchema = z.object({
  entityId: z.uuid(),
  entityTypeId: z.uuid(),
  fieldId: z.uuid(),
  value: z.unknown(),
});

const deletePayloadSchema = z.object({
  entityId: z.uuid(),
  entityTypeId: z.uuid(),
  fieldId: z.uuid(),
});

/** 載入欄位定義並驗證 entityTypeId 冗餘欄位與欄位定義一致 */
async function requireField(tx: Tx, fieldId: string, entityTypeId: string) {
  const field = await tx.fieldDefinition.findUnique({ where: { id: fieldId } });
  if (!field) {
    throw new WriteError('FIELD_NOT_FOUND', `欄位定義不存在: ${fieldId}`);
  }
  if (field.entityTypeId !== entityTypeId) {
    throw new WriteError('FIELD_ENTITY_TYPE_MISMATCH', `欄位 ${fieldId} 不屬於實體類型 ${entityTypeId}`);
  }
  return field;
}

export async function executeFieldValuesWrite(
  tx: Tx,
  payload: Record<string, unknown>,
  ctx: WriteContext,
  action: WriteAction,
): Promise<WriteExecutionResult> {
  if (!ctx.userId) {
    throw new WriteError(
      'CREATED_BY_REQUIRED',
      'field_values.created_by 必須非空；重放時需繼承原日誌 user_id（系統任務寫入不支援）',
    );
  }

  // ── DELETE：payload 不需 value ──────────────────────────────────
  if (action === 'DELETE') {
    const parsed = deletePayloadSchema.safeParse(payload);
    if (!parsed.success) {
      throw new WriteError('INVALID_PAYLOAD', formatZodIssues(parsed.error));
    }
    const { entityId, entityTypeId, fieldId } = parsed.data;
    await requireField(tx, fieldId, entityTypeId);

    const existing = await tx.fieldValue.findUnique({
      where: { entityId_fieldId: { entityId, fieldId } },
    });
    if (!existing) {
      throw new WriteError('RECORD_NOT_FOUND', '要刪除的欄位值不存在');
    }
    await tx.fieldValue.delete({ where: { id: existing.id } });
    await tx.relationIndex.deleteMany({ where: { sourceEntityId: entityId, sourceFieldId: fieldId } });
    return { recordId: existing.id, entityId };
  }

  // ── INSERT / UPDATE：轉換邏輯（重放時重新執行；payload 只存原始輸入）──
  const parsed = insertPayloadSchema.safeParse(payload);
  if (!parsed.success) {
    throw new WriteError('INVALID_PAYLOAD', formatZodIssues(parsed.error));
  }
  const { entityId, entityTypeId, fieldId, value } = parsed.data;
  const field = await requireField(tx, fieldId, entityTypeId);

  // 依 dataType 分支校驗值並正規化
  const normalized = validateValue(field.dataType, field.config ?? null, value);

  // reference：校驗目標實體存在 + 記錄 relation_index
  let referenceTargetTypeId: string | null = null;
  if (normalized.kind === 'reference') {
    const relation = await tx.fieldRelation.findFirst({ where: { sourceFieldId: fieldId } });
    if (!relation) {
      throw new WriteError('REFERENCE_RELATION_NOT_DEFINED', `reference 欄位 ${fieldId} 必須先定義 field_relation`);
    }
    const target = await tx.fieldValue.findFirst({ where: { entityId: normalized.referenceId } });
    if (!target) {
      throw new WriteError('REFERENCE_TARGET_NOT_FOUND', `被引用的實體不存在: ${normalized.referenceId}`);
    }
    referenceTargetTypeId = relation.targetEntityTypeId;
  }

  // 按 dataType 只寫對應值列，其餘留 NULL（禁止同一行填多個值列）
  const valueData = {
    valueText:
      normalized.kind === 'text' || normalized.kind === 'date' || normalized.kind === 'select'
        ? normalized.text
        : null,
    valueNumber: normalized.kind === 'number' ? normalized.number : null,
    valueBoolean: normalized.kind === 'boolean' ? normalized.boolean : null,
    valueReferenceId: normalized.kind === 'reference' ? normalized.referenceId : null,
    // 註：可空 Json 欄位的 SQL NULL 用 Prisma.JsonNull（JS null 會存成 JSON null）
    valueJson: normalized.kind === 'json' ? (normalized.json as Prisma.InputJsonValue) : Prisma.JsonNull,
  };

  if (action === 'INSERT') {
    const row = await tx.fieldValue.upsert({
      where: { entityId_fieldId: { entityId, fieldId } },
      create: {
        entityId,
        entityTypeId,
        fieldId,
        ...valueData,
        createdBy: ctx.userId,
        updatedBy: ctx.userId,
      },
      update: {
        ...valueData,
        updatedBy: ctx.userId,
      },
    });
    await syncRelationIndex(
      tx,
      entityId,
      fieldId,
      normalized.kind === 'reference' ? normalized.referenceId : null,
      referenceTargetTypeId,
    );
    return { recordId: row.id, entityId };
  }

  // UPDATE
  const existing = await tx.fieldValue.findUnique({
    where: { entityId_fieldId: { entityId, fieldId } },
  });
  if (!existing) {
    throw new WriteError('RECORD_NOT_FOUND', '要更新的欄位值不存在');
  }
  const row = await tx.fieldValue.update({
    where: { id: existing.id },
    data: {
      ...valueData,
      updatedBy: ctx.userId,
    },
  });
  await syncRelationIndex(
    tx,
    entityId,
    fieldId,
    normalized.kind === 'reference' ? normalized.referenceId : null,
    referenceTargetTypeId,
  );
  return { recordId: row.id, entityId };
}

/** 同步 relation_index：reference 值寫入/更新時 upsert；非 reference 時清掉舊索引 */
async function syncRelationIndex(
  tx: Tx,
  sourceEntityId: string,
  sourceFieldId: string,
  targetEntityId: string | null,
  targetEntityTypeId: string | null,
): Promise<void> {
  if (targetEntityId !== null && targetEntityTypeId !== null) {
    await tx.relationIndex.upsert({
      where: { sourceEntityId_sourceFieldId: { sourceEntityId, sourceFieldId } },
      create: { sourceEntityId, sourceFieldId, targetEntityId, targetEntityTypeId },
      update: { targetEntityId, targetEntityTypeId },
    });
  } else {
    await tx.relationIndex.deleteMany({ where: { sourceEntityId, sourceFieldId } });
  }
}
