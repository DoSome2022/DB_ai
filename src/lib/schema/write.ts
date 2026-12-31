import { z } from 'zod';
import { ON_DELETE_BEHAVIORS, RELATION_TYPES } from '../constants';
import { WriteError } from '../recovery/errors';
import type { Tx, WriteContext, WriteExecutionResult } from '../recovery/types';
import { formatZodIssues, validateConfig } from '../validation/field-config';

// Schema 管理執行器（entity_types / field_definitions / field_relations）。
// payload 為管理 API 的原始輸入，轉換邏輯在此執行（重放時重新執行）。
// 所有寫入帶 created_by/updated_by（ctx.userId，取自 auth()）；config 寫入前 Zod 校驗。

export type SchemaTable = 'entity_types' | 'field_definitions' | 'field_relations';

export async function executeSchemaWrite(
  tx: Tx,
  payload: Record<string, unknown>,
  ctx: WriteContext,
  table: SchemaTable,
  action: 'INSERT' | 'UPDATE' | 'DELETE',
): Promise<WriteExecutionResult> {
  if (!ctx.userId) {
    throw new WriteError('CREATED_BY_REQUIRED', 'Schema 寫入必須提供 userId（取自服務端 session）');
  }
  switch (table) {
    case 'entity_types':
      return executeEntityTypeWrite(tx, payload, ctx, action);
    case 'field_definitions':
      return executeFieldDefinitionWrite(tx, payload, ctx, action);
    case 'field_relations':
      return executeFieldRelationWrite(tx, payload, ctx, action);
  }
}

// ─── entity_types ─────────────────────────────────────────────────

async function executeEntityTypeWrite(
  tx: Tx,
  payload: Record<string, unknown>,
  ctx: WriteContext,
  action: 'INSERT' | 'UPDATE' | 'DELETE',
): Promise<WriteExecutionResult> {
  if (action === 'DELETE') {
    const { id } = parsePayload(payload, z.object({ id: z.uuid() }));
    const fieldCount = await tx.fieldDefinition.count({ where: { entityTypeId: id } });
    if (fieldCount > 0) {
      throw new WriteError('ENTITY_TYPE_HAS_FIELDS', `實體類型仍有 ${fieldCount} 個欄位定義，請先刪除欄位`);
    }
    const row = await tx.entityType.findUnique({ where: { id } });
    if (!row) return {}; // 重放收斂
    await tx.entityType.delete({ where: { id } });
    return { recordId: id };
  }
  if (action === 'INSERT') {
    const { name, slug, parentTypeId } = parsePayload(
      payload,
      z.object({ name: z.string().min(1), slug: z.string().min(1), parentTypeId: z.uuid().nullable().optional() }),
    );
    const row = await tx.entityType.create({
      data: {
        name,
        slug,
        ...(parentTypeId !== undefined ? { parentTypeId } : {}),
        createdBy: ctx.userId,
        updatedBy: ctx.userId,
      },
    });
    return { recordId: row.id };
  }
  const { id, name, slug, parentTypeId } = parsePayload(
    payload,
    z.object({
      id: z.uuid(),
      name: z.string().min(1).optional(),
      slug: z.string().min(1).optional(),
      // 分組移動（T-022）：null = 移回頂層
      parentTypeId: z.uuid().nullable().optional(),
    }),
  );
  const row = await tx.entityType.update({
    where: { id },
    data: {
      ...(name !== undefined ? { name } : {}),
      ...(slug !== undefined ? { slug } : {}),
      ...(parentTypeId !== undefined ? { parentTypeId } : {}),
      updatedBy: ctx.userId,
    },
  });
  return { recordId: row.id };
}

// ─── field_definitions ────────────────────────────────────────────

const fieldDefinitionPayload = z.object({
  entityTypeId: z.uuid(),
  name: z.string().min(1),
  slug: z.string().min(1),
  dataType: z.string(),
  config: z.unknown().optional(),
  isRequired: z.boolean().optional(),
  sortOrder: z.number().int().optional(),
});

async function executeFieldDefinitionWrite(
  tx: Tx,
  payload: Record<string, unknown>,
  ctx: WriteContext,
  action: 'INSERT' | 'UPDATE' | 'DELETE',
): Promise<WriteExecutionResult> {
  if (action === 'DELETE') {
    const { id } = parsePayload(payload, z.object({ id: z.uuid() }));
    const valueCount = await tx.fieldValue.count({ where: { fieldId: id } });
    if (valueCount > 0) {
      throw new WriteError('FIELD_HAS_VALUES', `欄位仍有 ${valueCount} 筆資料，請先清空欄位值`);
    }
    const relCount = await tx.fieldRelation.count({
      where: { OR: [{ sourceFieldId: id }, { targetFieldId: id }] },
    });
    if (relCount > 0) {
      throw new WriteError('FIELD_HAS_RELATIONS', '欄位仍有關聯定義，請先刪除 field_relation');
    }
    const row = await tx.fieldDefinition.findUnique({ where: { id } });
    if (!row) return {}; // 重放收斂
    await tx.fieldDefinition.delete({ where: { id } });
    return { recordId: id };
  }
  if (action === 'INSERT') {
    const parsed = parsePayload(payload, fieldDefinitionPayload);
    validateConfig(parsed.dataType, parsed.config ?? {}); // 寫入前 Zod 按 dataType 分支校驗（禁止跳過）
    const row = await tx.fieldDefinition.create({
      data: {
        entityTypeId: parsed.entityTypeId,
        name: parsed.name,
        slug: parsed.slug,
        dataType: parsed.dataType,
        config: parsed.config as never, // validateConfig 已驗
        isRequired: parsed.isRequired ?? false,
        sortOrder: parsed.sortOrder ?? 0,
        createdBy: ctx.userId,
        updatedBy: ctx.userId,
      },
    });
    return { recordId: row.id };
  }
  const parsed = parsePayload(
    payload,
    z.object({
      id: z.uuid(),
      name: z.string().min(1).optional(),
      slug: z.string().min(1).optional(),
      config: z.unknown().optional(),
      isRequired: z.boolean().optional(),
      sortOrder: z.number().int().optional(),
    }),
  );
  const existing = await tx.fieldDefinition.findUnique({ where: { id: parsed.id } });
  if (!existing) {
    throw new WriteError('FIELD_NOT_FOUND', `欄位定義不存在: ${parsed.id}`);
  }
  if (parsed.config !== undefined) {
    validateConfig(existing.dataType, parsed.config); // 更新 config 前按既有 dataType 校驗
  }
  const row = await tx.fieldDefinition.update({
    where: { id: parsed.id },
    data: {
      ...(parsed.name !== undefined ? { name: parsed.name } : {}),
      ...(parsed.slug !== undefined ? { slug: parsed.slug } : {}),
      ...(parsed.config !== undefined ? { config: parsed.config as never } : {}),
      ...(parsed.isRequired !== undefined ? { isRequired: parsed.isRequired } : {}),
      ...(parsed.sortOrder !== undefined ? { sortOrder: parsed.sortOrder } : {}),
      updatedBy: ctx.userId,
    },
  });
  return { recordId: row.id };
}

// ─── field_relations ──────────────────────────────────────────────

const relationPayload = z.object({
  sourceFieldId: z.uuid(),
  targetEntityTypeId: z.uuid(),
  targetFieldId: z.uuid().nullable().optional(),
  relationType: z.enum(RELATION_TYPES),
  onDelete: z.enum(ON_DELETE_BEHAVIORS),
});

async function executeFieldRelationWrite(
  tx: Tx,
  payload: Record<string, unknown>,
  ctx: WriteContext,
  action: 'INSERT' | 'UPDATE' | 'DELETE',
): Promise<WriteExecutionResult> {
  if (action === 'DELETE') {
    const { id } = parsePayload(payload, z.object({ id: z.uuid() }));
    const existing = await tx.fieldRelation.findUnique({ where: { id } });
    if (!existing) return {}; // 重放收斂
    const indexCount = await tx.relationIndex.count({ where: { sourceFieldId: existing.sourceFieldId } });
    if (indexCount > 0) {
      throw new WriteError('RELATION_HAS_REFERENCES', `關聯仍有 ${indexCount} 筆引用索引，請先清空引用資料`);
    }
    await tx.fieldRelation.delete({ where: { id } });
    return { recordId: id };
  }
  if (action === 'INSERT') {
    const parsed = parsePayload(payload, relationPayload);
    const sourceField = await tx.fieldDefinition.findUnique({ where: { id: parsed.sourceFieldId } });
    if (!sourceField) {
      throw new WriteError('FIELD_NOT_FOUND', `來源欄位不存在: ${parsed.sourceFieldId}`);
    }
    if (sourceField.dataType !== 'reference') {
      throw new WriteError('SOURCE_FIELD_NOT_REFERENCE', `關聯來源欄位 data_type 必須為 reference（目前為 ${sourceField.dataType}）`);
    }
    if (parsed.targetFieldId) {
      const targetField = await tx.fieldDefinition.findUnique({ where: { id: parsed.targetFieldId } });
      if (!targetField || targetField.entityTypeId !== parsed.targetEntityTypeId) {
        throw new WriteError('TARGET_FIELD_MISMATCH', 'target_field_id 不屬於 target_entity_type_id');
      }
    }
    const row = await tx.fieldRelation.create({
      data: {
        sourceFieldId: parsed.sourceFieldId,
        targetEntityTypeId: parsed.targetEntityTypeId,
        targetFieldId: parsed.targetFieldId ?? null,
        relationType: parsed.relationType,
        onDelete: parsed.onDelete,
        createdBy: ctx.userId,
        updatedBy: ctx.userId,
      },
    });
    return { recordId: row.id };
  }
  const parsed = parsePayload(
    payload,
    z.object({ id: z.uuid(), relationType: z.enum(RELATION_TYPES).optional(), onDelete: z.enum(ON_DELETE_BEHAVIORS).optional() }),
  );
  const row = await tx.fieldRelation.update({
    where: { id: parsed.id },
    data: {
      ...(parsed.relationType !== undefined ? { relationType: parsed.relationType } : {}),
      ...(parsed.onDelete !== undefined ? { onDelete: parsed.onDelete } : {}),
      updatedBy: ctx.userId,
    },
  });
  return { recordId: row.id };
}

function parsePayload<T extends z.ZodType>(payload: Record<string, unknown>, schema: T): z.infer<T> {
  const parsed = schema.safeParse(payload);
  if (!parsed.success) {
    throw new WriteError('INVALID_PAYLOAD', formatZodIssues(parsed.error));
  }
  return parsed.data;
}
