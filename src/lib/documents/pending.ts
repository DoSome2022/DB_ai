import { prisma } from '../db';
import { writeWithRecovery } from '../recovery/intent';
import { executeSchemaWrite } from '../schema/write';
import { executeFieldValuesWrite } from '../field-values/write';
import {
  TABLE_ENTITY_TYPES,
  TABLE_FIELD_DEFINITIONS,
  TABLE_FIELD_VALUES,
} from '../constants';

// 待建項目草稿（T-027）：
//   自由數據嘅 key 檢查 DB —— 有對應類型就用，冇就記 pending 草稿；
//   文件建立完成後，前端彈窗列出待建項目，用戶確認先建立（人工確認後寫）。

export interface PendingItem {
  id: string;
  name: string;
  value: string;
}

function slugify(name: string): string {
  const ascii = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (ascii) return ascii;
  return `type-${Date.now().toString(36).slice(-6)}`;
}

/** 檢查 key 有冇對應類型（名/slug 全等）；冇 → 記草稿（同 key 去重） */
export async function computePendingTypes(
  pairs: Array<{ key: string; value: string }>,
  documentId: string | null,
  userId: string,
): Promise<PendingItem[]> {
  const items: PendingItem[] = [];
  for (const p of pairs) {
    const exists = await prisma.entityType.findFirst({
      where: { OR: [{ name: p.key }, { slug: p.key.toLowerCase() }] },
    });
    if (exists) continue;
    // 同名 pending 草稿（未處理）去重
    const dup = await prisma.pendingCreation.findFirst({
      where: { name: p.key, status: 'pending' },
    });
    if (dup) {
      items.push({ id: dup.id, name: dup.name, value: dup.value || p.value });
      continue;
    }
    const row = await prisma.pendingCreation.create({
      data: { documentId, kind: 'entity_type', name: p.key, value: p.value, createdBy: userId },
    });
    items.push({ id: row.id, name: row.name, value: row.value });
  }
  return items;
}

/** 確認建立：類型 + 自動 name 欄位 + 樣本值實體（全部行恢復路徑） */
export async function confirmPendingCreations(
  ids: string[],
  userId: string,
): Promise<{ created: Array<{ name: string; slug: string }>; errors: string[] }> {
  const created: Array<{ name: string; slug: string }> = [];
  const errors: string[] = [];
  for (const id of ids) {
    const row = await prisma.pendingCreation.findUnique({ where: { id } });
    if (!row || row.status !== 'pending') continue;

    // 1. 建立類型
    const slug = slugify(row.name);
    const typeResult = await writeWithRecovery({
      tableName: TABLE_ENTITY_TYPES,
      action: 'INSERT',
      payload: { name: row.name, slug },
      ctx: { userId, actorType: 'user' },
      execute: (tx, p, c) => executeSchemaWrite(tx, p, c, 'entity_types', 'INSERT'),
    });
    if (!typeResult.ok) {
      errors.push(`${row.name}：${typeResult.errorCode ?? '未知'}`);
      continue;
    }
    const type = await prisma.entityType.findUnique({ where: { slug } });
    if (!type) continue;

    // 2. 自動 name 欄位
    await writeWithRecovery({
      tableName: TABLE_FIELD_DEFINITIONS,
      action: 'INSERT',
      payload: { entityTypeId: type.id, name: '名稱', slug: 'name', dataType: 'text', isRequired: true, sortOrder: 0 },
      ctx: { userId, actorType: 'user' },
      execute: (tx, p, c) => executeSchemaWrite(tx, p, c, 'field_definitions', 'INSERT'),
    });

    // 3. 樣本值建立實體（有值先建）
    if (row.value) {
      const nameField = await prisma.fieldDefinition.findFirst({
        where: { entityTypeId: type.id, slug: 'name' },
      });
      if (nameField) {
        await writeWithRecovery({
          tableName: TABLE_FIELD_VALUES,
          action: 'INSERT',
          payload: { entityId: crypto.randomUUID(), entityTypeId: type.id, fieldId: nameField.id, value: row.value },
          ctx: { userId, actorType: 'user' },
          execute: (tx, p, c) => executeFieldValuesWrite(tx, p, c, 'INSERT'),
        });
      }
    }

    await prisma.pendingCreation.update({ where: { id }, data: { status: 'confirmed' } });
    created.push({ name: row.name, slug });
  }
  return { created, errors };
}

/** 略過：唔建立 */
export async function dismissPendingCreations(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  await prisma.pendingCreation.updateMany({ where: { id: { in: ids }, status: 'pending' }, data: { status: 'dismissed' } });
}

/** 列出未處理草稿（前端查詢用） */
export async function listPendingCreations() {
  return prisma.pendingCreation.findMany({ where: { status: 'pending' }, orderBy: { createdAt: 'asc' } });
}
