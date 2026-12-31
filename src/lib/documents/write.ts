import { z } from 'zod';
import { WriteError } from '../recovery/errors';
import type { Tx, WriteContext, WriteExecutionResult } from '../recovery/types';

// 文件系統寫入執行器（T-023）：documents 與 document_entities。
// payload 為指令原始輸入，轉換喺執行器執行（重放時重新執行）。

export type DocumentTable = 'documents' | 'document_entities' | 'document_records';

const documentPayload = z.object({
  title: z.string().min(1).max(200),
  scope: z.string().max(20_000).optional(),
});

const documentEntityPayload = z.object({
  documentId: z.uuid(),
  entityId: z.uuid(),
});

export async function executeDocumentWrite(
  tx: Tx,
  payload: Record<string, unknown>,
  ctx: WriteContext,
  table: DocumentTable,
  action: 'INSERT' | 'UPDATE' | 'DELETE',
): Promise<WriteExecutionResult> {
  if (!ctx.userId) {
    throw new WriteError('CREATED_BY_REQUIRED', '文件寫入必須提供 userId（取自服務端 session）');
  }

  if (table === 'documents') {
    if (action === 'INSERT') {
      const parsed = documentPayload.parse(payload);
      const row = await tx.document.create({
        data: {
          title: parsed.title,
          scope: parsed.scope ?? '',
          createdBy: ctx.userId,
          updatedBy: ctx.userId,
        },
      });
      return { recordId: row.id };
    }
    if (action === 'DELETE') {
      const { id } = z.object({ id: z.uuid() }).parse(payload);
      const existing = await tx.document.findUnique({ where: { id } });
      if (!existing) return {}; // 重放收斂
      await tx.document.delete({ where: { id } }); // document_entities Cascade
      return { recordId: id };
    }
    // UPDATE：題目 / 範圍
    const parsed = z
      .object({ id: z.uuid(), title: z.string().min(1).max(200).optional(), scope: z.string().max(20_000).optional() })
      .parse(payload);
    const row = await tx.document.update({
      where: { id: parsed.id },
      data: {
        ...(parsed.title !== undefined ? { title: parsed.title } : {}),
        ...(parsed.scope !== undefined ? { scope: parsed.scope } : {}),
        updatedBy: ctx.userId,
      },
    });
    return { recordId: row.id };
  }

  if (table === 'document_records') {
    // 自由數據（T-026）：data = [{ key, value }]，Zod 校驗後存 Json
    if (action === 'INSERT') {
      const parsed = z
        .object({
          documentId: z.uuid(),
          data: z.array(z.object({ key: z.string().min(1).max(100), value: z.string().max(5000) })).min(1).max(50),
        })
        .parse(payload);
      const row = await tx.documentRecord.create({
        data: { documentId: parsed.documentId, data: parsed.data as never, createdBy: ctx.userId },
      });
      return { recordId: row.id };
    }
    // DELETE：成筆記錄刪除
    const { id } = z.object({ id: z.uuid() }).parse(payload);
    const existing = await tx.documentRecord.findUnique({ where: { id } });
    if (!existing) return {}; // 重放收斂
    await tx.documentRecord.delete({ where: { id } });
    return { recordId: id };
  }

  // document_entities
  if (action === 'INSERT') {
    const parsed = documentEntityPayload.parse(payload);
    // 冪等：已存在視為成功（重放收斂）
    const existing = await tx.documentEntity.findUnique({
      where: { documentId_entityId: { documentId: parsed.documentId, entityId: parsed.entityId } },
    });
    if (existing) return { recordId: existing.id, entityId: parsed.entityId };
    const row = await tx.documentEntity.create({
      data: { documentId: parsed.documentId, entityId: parsed.entityId },
    });
    return { recordId: row.id, entityId: parsed.entityId };
  }
  // DELETE
  const { documentId, entityId } = documentEntityPayload.parse(payload);
  await tx.documentEntity.deleteMany({ where: { documentId, entityId } });
  return { entityId };
}
