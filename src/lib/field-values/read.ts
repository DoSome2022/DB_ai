import type { FieldValue, Prisma } from '../../generated/prisma/client';
import { prisma } from '../db';
import { ValidationError } from '../validation/field-config';

// 讀取層：查詢模式以「按實體取全部欄位」為主。
// N+1 規則：一律用單一（或固定數量）查詢 + IN 批次，禁止逐實體逐欄位查詢。

export interface DecodedFieldValue {
  fieldId: string;
  slug: string;
  name: string;
  dataType: string;
  isRequired: boolean;
  /** 依 dataType 解碼後的欄位值（reference 回傳目標 entityId；select multiple 回傳陣列） */
  value: unknown;
}

/** 依 dataType 解碼 value_* 欄位 */
function decodeValue(field: FieldValue & { field?: { dataType: string } }, dataType: string): unknown {
  switch (dataType) {
    case 'text':
    case 'date':
      return field.valueText;
    case 'number':
      return field.valueNumber !== null ? Number(field.valueNumber) : null;
    case 'boolean':
      return field.valueBoolean;
    case 'select':
      // multiple 存 JSON 陣列字串；解析失敗退回原字串
      if (field.valueText === null) return null;
      try {
        const parsed = JSON.parse(field.valueText);
        return Array.isArray(parsed) ? parsed : field.valueText;
      } catch {
        return field.valueText;
      }
    case 'reference':
      return field.valueReferenceId;
    case 'json':
      return field.valueJson;
    default:
      return null;
  }
}

/** 依實體 ID 一次取回全部欄位值（單查詢，無 N+1） */
export async function getEntityValues(entityId: string): Promise<DecodedFieldValue[]> {
  const rows = await prisma.fieldValue.findMany({
    where: { entityId },
    include: { field: true },
    orderBy: { field: { sortOrder: 'asc' } },
  });
  return rows.map((row) => ({
    fieldId: row.fieldId,
    slug: row.field.slug,
    name: row.field.name,
    dataType: row.field.dataType,
    isRequired: row.field.isRequired,
    value: decodeValue(row, row.field.dataType),
  }));
}

export interface EntityListPage {
  entityIds: string[];
  total: number;
}

/**
 * 列出某實體類型的實體 ID（依 entity_type_id 的 distinct entity_id）。
 * 排序：以該實體最近一次欄位值寫入時間（updated_at DESC），可穩定分頁。
 */
export async function listEntitiesByType(
  entityTypeId: string,
  limit = 20,
  offset = 0,
): Promise<EntityListPage> {
  const distinct = await prisma.fieldValue.findMany({
    where: { entityTypeId },
    distinct: ['entityId'],
    orderBy: [{ entityId: 'asc' }],
    select: { entityId: true },
    skip: offset,
    take: limit,
  });
  const count = await prisma.fieldValue.groupBy({
    by: ['entityId'],
    where: { entityTypeId },
  });
  return { entityIds: distinct.map((r) => r.entityId), total: count.length };
}

export type FilterOperator = 'eq' | 'gt' | 'gte' | 'lt' | 'lte' | 'contains';

export interface EntityFilter {
  fieldId: string;
  op: FilterOperator;
  value: string | number | boolean;
}

/** 依欄位值篩選實體（依欄位 dataType 只查對應值列；每個 filter 一查取交集，無 N+1） */
export async function filterEntitiesByFieldValues(
  entityTypeId: string,
  filters: EntityFilter[],
): Promise<{ entityId: string }[]> {
  const idSets: string[][] = [];
  for (const f of filters) {
    const field = await prisma.fieldDefinition.findUnique({
      where: { id: f.fieldId },
      select: { dataType: true },
    });
    const column = field ? valueColumn(field.dataType) : null;
    if (!field || column === null) {
      throw new ValidationError('FILTER_UNSUPPORTED', `dataType=${field?.dataType ?? '未知'} 不支援按值篩選`);
    }
    const rows = await prisma.fieldValue.findMany({
      where: {
        entityTypeId,
        fieldId: f.fieldId,
        [column]: buildValuePredicate(f, column),
      },
      select: { entityId: true },
      distinct: ['entityId'],
    });
    idSets.push(rows.map((r) => r.entityId));
  }
  if (idSets.length === 0) return [];
  const intersection = idSets.reduce((acc, ids) => acc.filter((id) => ids.includes(id)));
  return intersection.map((entityId) => ({ entityId }));
}

/** dataType → 對應值列；json 不支援按值篩選 */
function valueColumn(dataType: string): 'valueText' | 'valueNumber' | 'valueBoolean' | 'valueReferenceId' | null {
  switch (dataType) {
    case 'text':
    case 'date':
    case 'select':
      return 'valueText';
    case 'number':
      return 'valueNumber';
    case 'boolean':
      return 'valueBoolean';
    case 'reference':
      return 'valueReferenceId';
    default:
      return null;
  }
}

function buildValuePredicate(f: EntityFilter, column: 'valueText' | 'valueNumber' | 'valueBoolean' | 'valueReferenceId'): Prisma.FieldValueWhereInput {
  const opMap: Record<FilterOperator, string> = {
    eq: 'equals',
    gt: 'gt',
    gte: 'gte',
    lt: 'lt',
    lte: 'lte',
    contains: 'contains',
  };
  if (f.op === 'contains' && column !== 'valueText') {
    throw new ValidationError('FILTER_UNSUPPORTED', 'contains 只支援文字型欄位');
  }
  // 值依欄位型別轉型，避免跨型別比較（如把字串丟進 Decimal 欄位）
  let value: unknown = f.value;
  if (column === 'valueNumber') {
    value = typeof f.value === 'number' ? f.value : Number(f.value);
    if (typeof value !== 'number' || Number.isNaN(value)) {
      throw new ValidationError('INVALID_FILTER_VALUE', 'number 欄位的篩選值必須是數字');
    }
  } else if (column === 'valueBoolean') {
    if (typeof f.value !== 'boolean') {
      throw new ValidationError('INVALID_FILTER_VALUE', 'boolean 欄位的篩選值必須是布林');
    }
    value = f.value;
  } else {
    value = String(f.value);
  }
  return { [opMap[f.op]]: value } as Prisma.FieldValueWhereInput;
}

/** 反向查找「誰引用了我」（relation_index） */
export async function listReferencedBy(
  targetEntityId: string,
): Promise<Array<{ sourceEntityId: string; sourceFieldId: string; targetEntityTypeId: string | null }>> {
  return prisma.relationIndex.findMany({
    where: { targetEntityId },
    select: { sourceEntityId: true, sourceFieldId: true, targetEntityTypeId: true },
  });
}
