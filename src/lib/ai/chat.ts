import { z } from 'zod';
import { prisma } from '../db';
import { getEntityValues } from '../field-values/read';
import { assembleEntityList, type EntityContext } from './assemble';
import { AiProviderError } from './provider';
import { searchCandidateEntities } from './retrieve';
import { findDocumentsForEntities, getDocumentEntityContexts, searchDocuments } from '../documents/read';
import { listDocumentRecords } from '../documents/parse';
import { filterSensitiveOutput, prepareForProvider } from './privacy';
import { resolveProvider } from './router';
import { runConversational } from './roles/conversational';
import { runRetriever } from './roles/retriever';

// conversational 管線（T-013，docs/AI.md 硬約束）：
//   - 後台（呢度）負責：讀取 + 組裝（唯一入口 assemble.ts）→ 交俾 AI 組話
//   - AI 冇 DB 存取、冇寫入、冇檢索工具；assembled 為空時 AI 唔可以聲稱有資料
//   - 收費雲掛咗 → 回「系統忙碌」，唔好亂答

export interface ChatResult {
  reply: string;
  provider: string;
  /** 本次組裝咗邊啲實體（後台已過濾，AI 只係被動接收） */
  entityIds: string[];
  /** 實體係由問句自動檢索揀出（true）定係呼叫方顯式傳入（false） */
  autoRetrieved: boolean;
}

const entityIdSchema = z.uuid();

/** 組裝實體上下文：欄位值 → assemble 文字區塊（脫敏由 T-015 接線時喺呢層做） */
async function assembleContext(entityIds: string[]): Promise<{ assembled: string | null; contexts: EntityContext[] }> {
  if (entityIds.length === 0) return { assembled: null, contexts: [] };

  const contexts: EntityContext[] = [];
  for (const id of entityIds) {
    const values = await getEntityValues(id);
    if (values.length === 0) continue;
    const first = await prisma.fieldValue.findFirst({
      where: { entityId: id },
      select: { entityType: { select: { name: true } } },
    });
    contexts.push({
      typeLabel: first?.entityType?.name ?? '未知類型',
      fields: values.map((v) => ({
        name: v.name,
        value: v.value === null || v.value === undefined ? '（空）' : typeof v.value === 'object' ? JSON.stringify(v.value) : String(v.value),
      })),
    });
  }
  return { assembled: contexts.length > 0 ? assembleEntityList(contexts) : null, contexts };
}

/**
 * 完整對話：後台組裝 → conversational 組話。entityIds 上限 10（防上下文過大）。
 * RAG 串聯（T-017）：冇顯式 entityIds 時，問句自動走檢索
 * （關鍵字候選 → retriever 揀 → 揀中實體送入組裝）；檢索失敗唔影響對話（當無資料）。
 */
export async function chatWithEntities({
  userMessage,
  entityIds = [],
}: {
  userMessage: string;
  entityIds?: string[];
}): Promise<ChatResult> {
  const message = userMessage.trim();
  if (!message) {
    return { reply: '請輸入訊息。', provider: 'none', entityIds: [], autoRetrieved: false };
  }

  const validIds = [...new Set(entityIds)].filter((id) => entityIdSchema.safeParse(id).success).slice(0, 10);

  // 自動檢索（只有冇顯式傳入時先行）
  let finalIds = validIds;
  let autoRetrieved = false;
  if (finalIds.length === 0) {
    try {
      const search = await searchCandidateEntities(message, 10);
      if (search.candidates.length > 0) {
        if (search.typeMatched) {
          // 類型名命中 = 列表意圖：直接過全部候選（AI 揀列表問句會誤判為空）
          finalIds = search.candidates.map((c) => c.id);
          autoRetrieved = true;
        } else {
          const retriever = await resolveProvider('retriever');
          if (retriever) {
            const picked = await runRetriever(retriever.provider, { query: message, candidates: search.candidates });
            finalIds = picked.entityIds;
            autoRetrieved = true;
          }
        }
      }
    } catch (error) {
      // 檢索降級：唔當錯誤，conversational 會以「無資料」回答
      console.warn('[ai/chat] 自動檢索失敗，降級為無上下文對話：', error);
    }
  }

  const { assembled: entityBlock } = await assembleContext(finalIds);

  // 文件系統整合（T-023）：問句關鍵字命中嘅文件 + 引用咗上下文實體嘅文件
  // → 文件內容（題目 + 範圍 + 關聯數據）一併組裝俾 AI 整合
  let docBlock: string | null = null;
  try {
    const [keywordDocs, entityDocs] = await Promise.all([
      searchDocuments(message, 3),
      findDocumentsForEntities(finalIds, 3),
    ]);
    const docs = new Map<string, (typeof keywordDocs)[number]>();
    for (const d of [...keywordDocs, ...entityDocs]) docs.set(d.id, d);
    if (docs.size > 0) {
      const blocks: string[] = [];
      for (const doc of docs.values()) {
        const contexts = await getDocumentEntityContexts(doc.id, 10);
        const records = await listDocumentRecords(doc.id, 10);
        const entityLines = contexts.map((c) => {
          const name = c.fields.find((f) => f.name === '名稱')?.value ?? c.fields[0]?.value ?? '?';
          return `- [${c.typeLabel}] ${name}`;
        });
        const recordLines = records.flatMap((r) => r.data.map((p) => `- ${p.key}：${p.value}`));
        blocks.push(
          [
            `【文件】《${doc.title}》`,
            doc.scope ? `範圍：${doc.scope}` : '',
            recordLines.length > 0 ? `自由數據：\n${recordLines.join('\n')}` : '',
            entityLines.length > 0 ? `關聯數據：\n${entityLines.join('\n')}` : '',
          ]
            .filter(Boolean)
            .join('\n'),
        );
      }
      docBlock = blocks.join('\n\n');
    }
  } catch (error) {
    // 文件檢索降級：唔影響實體上下文對話
    console.warn('[ai/chat] 文件檢索失敗，降級忽略文件：', error);
  }

  const assembled = [entityBlock, docBlock].filter(Boolean).join('\n\n') || null;

  const resolved = await resolveProvider('conversational');
  if (!resolved) {
    throw new AiProviderError('conversational 無可用 provider', 'conversational');
  }
  try {
    // 保密性（T-037）：送收費 AI 前遮罩（local 唔遮）；回覆後出口過濾
    const safeAssembled = assembled !== null ? await prepareForProvider(assembled, resolved.kind) : null;
    const out = await runConversational(resolved.provider, { userMessage: message, assembled: safeAssembled });
    const filtered = filterSensitiveOutput(out.reply);
    if (filtered.warnings.length > 0) {
      console.warn('[ai/chat] 出口過濾警告：', filtered.warnings.join('、'));
    }
    return { reply: filtered.reply, provider: resolved.provider.name, entityIds: finalIds, autoRetrieved };
  } catch (error) {
    // 收費雲掛咗 → 「系統忙碌」而非亂答（AI.md 降級策略）
    console.error('[ai/chat] conversational 失敗:', error);
    return { reply: '系統忙碌，請稍後再試。', provider: resolved.provider.name, entityIds: finalIds, autoRetrieved };
  }
}
