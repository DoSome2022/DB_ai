import { prisma } from '../db';
import type { Document } from '../../generated/prisma/client';
import { getEntityValues } from '../field-values/read';
import type { EntityContext } from '../ai/assemble';
import { cjkTerms } from '../ai/retrieve';

// 文件系統讀取（T-023）：AI 整合文件內容用。
// 全部固定查詢批次處理（無 N+1）；實體上下文經既有讀取層。

/** 依關鍵字搵相關文件（title/scope 任一命中；含 CJK 二元組） */
export async function searchDocuments(keyword: string, limit = 5): Promise<Document[]> {
  const terms = [keyword, ...cjkTerms(keyword)];
  const rows = await prisma.document.findMany({
    where: {
      OR: terms.flatMap((term) => [
        { title: { contains: term, mode: 'insensitive' } },
        { scope: { contains: term, mode: 'insensitive' } },
      ]),
    },
    orderBy: { updatedAt: 'desc' },
    take: limit,
  });
  return rows;
}

/** 搵引用咗指定實體嘅文件 */
export async function findDocumentsForEntities(entityIds: string[], limit = 5): Promise<Document[]> {
  if (entityIds.length === 0) return [];
  const links = await prisma.documentEntity.findMany({
    where: { entityId: { in: entityIds } },
    select: { documentId: true },
    distinct: ['documentId'],
    take: limit,
  });
  if (links.length === 0) return [];
  return prisma.document.findMany({
    where: { id: { in: links.map((l) => l.documentId) } },
    orderBy: { updatedAt: 'desc' },
  });
}

/** 文件關聯嘅實體上下文（供 AI 整合 + 文件詳情頁） */
export async function getDocumentEntityContexts(documentId: string, limit = 10): Promise<EntityContext[]> {
  const links = await prisma.documentEntity.findMany({
    where: { documentId },
    select: { entityId: true },
    orderBy: { createdAt: 'asc' },
    take: limit,
  });
  const contexts: EntityContext[] = [];
  for (const link of links) {
    const values = await getEntityValues(link.entityId);
    if (values.length === 0) continue;
    const first = await prisma.fieldValue.findFirst({
      where: { entityId: link.entityId },
      select: { entityType: { select: { name: true } } },
    });
    contexts.push({
      id: link.entityId,
      typeLabel: first?.entityType?.name ?? '未知類型',
      fields: values.map((v) => ({
        name: v.name,
        value: v.value === null || v.value === undefined ? '（空）' : typeof v.value === 'object' ? JSON.stringify(v.value) : String(v.value),
      })),
    });
  }
  return contexts;
}
