import { z } from 'zod';
import { prisma } from '../db';
import { AiProviderError } from '../ai/provider';
import { PROMPTS } from '../ai/prompts';
import { resolveProvider } from '../ai/router';
import { writeWithRecovery } from '../recovery/intent';
import { executeDocumentWrite } from './write';
import { computePendingTypes, type PendingItem } from './pending';
import { TABLE_DOCUMENT_RECORDS } from '../constants';

// 文件自由數據（T-026）：用戶用自然語言喺文件加入任意「欄位：值」，
// AI 解析成 [{ key, value }]（系統唔需要預先知道欄位）→ 存 document_records。

const freeDataSchema = z.array(
  z.object({ key: z.string().min(1).max(100), value: z.string().max(5000) }),
).min(1).max(50);



/** AI 解析自由欄位值對（本地 provider；失敗拋 AiProviderError） */
export async function parseFreeData(text: string): Promise<Array<{ key: string; value: string }>> {
  const resolved = await resolveProvider('extractor'); // 用本地 model 做結構化解析
  if (!resolved) {
    throw new AiProviderError('無可用本地 AI provider', 'free-data');
  }
  const result = await resolved.provider.generate({
    system: PROMPTS.freeData,
    prompt: text,
    schema: freeDataSchema,
    options: { temperature: 0.1 },
  });
  return result as Array<{ key: string; value: string }>;
}

/** 解析並寫入文件自由數據（行恢復路徑，actor=user）；key 冇對應類型 → 記草稿（T-027） */
export async function addFreeDataToDocument({
  documentId,
  text,
  userId,
}: {
  documentId: string;
  text: string;
  userId: string;
}): Promise<{
  ok: boolean;
  pairs?: Array<{ key: string; value: string }>;
  /** 未有對應類型嘅 key（前端彈窗確認用） */
  pending?: PendingItem[];
  error?: string;
}> {
  const pairs = await parseFreeData(text);
  if (pairs.length === 0) {
    return { ok: false, error: '解析唔到任何欄位值。' };
  }
  const result = await writeWithRecovery({
    tableName: TABLE_DOCUMENT_RECORDS,
    action: 'INSERT',
    payload: { documentId, data: pairs },
    ctx: { userId, actorType: 'user' },
    execute: (tx, p, c) => executeDocumentWrite(tx, p, c, 'document_records', 'INSERT'),
  });
  if (!result.ok) {
    return { ok: false, error: result.errorCode ?? result.errorMessage ?? '未知' };
  }
  // T-027：檢查 key 有冇對應類型；冇 → pending 草稿（彈窗問用戶）
  const pending = await computePendingTypes(pairs, documentId, userId);
  return { ok: true, pairs, pending };
}

/** 文件嘅自由數據（讀取；AI 整合 + 頁面顯示用） */
export async function listDocumentRecords(documentId: string, limit = 50) {
  const rows = await prisma.documentRecord.findMany({
    where: { documentId },
    orderBy: { createdAt: 'asc' },
    take: limit,
  });
  return rows.map((r) => ({
    id: r.id,
    data: (r.data as Array<{ key: string; value: string }>) ?? [],
    createdAt: r.createdAt,
  }));
}
