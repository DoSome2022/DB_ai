import { z } from 'zod';
import { WriteError } from '../recovery/errors';
import type { Tx, WriteContext, WriteExecutionResult } from '../recovery/types';

// media_assets 寫入執行器（T-035/T-040）：INSERT（object_key 冪等——重放只補 DB，
// 唔重傳 OSS）+ DELETE（生命週期清理；按 objectKey 刪，冪等）。

const mediaPayload = z.object({
  objectKey: z.string().min(1),
  mediaType: z.enum(['image', 'video', 'audio', 'document']),
  mime: z.string().min(1),
  size: z.number().int().nonnegative(),
  originalName: z.string().max(255),
  waSenderId: z.string().max(64).nullable().optional(),
  entityId: z.uuid().nullable().optional(),
});

export async function executeMediaAssetWrite(
  tx: Tx,
  payload: Record<string, unknown>,
  ctx: WriteContext,
  action: 'INSERT' | 'DELETE',
): Promise<WriteExecutionResult> {
  if (!ctx.userId) {
    throw new WriteError('CREATED_BY_REQUIRED', 'media_assets 寫入必須提供 userId');
  }
  if (action === 'DELETE') {
    const { objectKey } = z.object({ objectKey: z.string().min(1) }).parse(payload);
    const existing = await tx.mediaAsset.findUnique({ where: { objectKey } });
    if (!existing) return {}; // 冪等收斂
    await tx.mediaAsset.delete({ where: { objectKey } });
    return { recordId: existing.id };
  }
  const parsed = mediaPayload.parse(payload);
  // 冪等：object_key 已存在 = 重放命中，視為成功（唔重傳 OSS）
  const existing = await tx.mediaAsset.findUnique({ where: { objectKey: parsed.objectKey } });
  if (existing) return { recordId: existing.id };
  const row = await tx.mediaAsset.create({
    data: {
      objectKey: parsed.objectKey,
      mediaType: parsed.mediaType,
      mime: parsed.mime,
      size: parsed.size,
      originalName: parsed.originalName,
      waSenderId: parsed.waSenderId ?? null,
      entityId: parsed.entityId ?? null,
      createdBy: ctx.userId,
    },
  });
  return { recordId: row.id };
}
