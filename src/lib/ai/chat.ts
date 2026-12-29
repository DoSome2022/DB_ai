import { z } from 'zod';
import { prisma } from '../db';
import { getEntityValues } from '../field-values/read';
import { assembleEntityList, type EntityContext } from './assemble';
import { AiProviderError } from './provider';
import { resolveProvider } from './router';
import { runConversational } from './roles/conversational';

// conversational 管線（T-013，docs/AI.md 硬約束）：
//   - 後台（呢度）負責：讀取 + 組裝（唯一入口 assemble.ts）→ 交俾 AI 組話
//   - AI 冇 DB 存取、冇寫入、冇檢索工具；assembled 為空時 AI 唔可以聲稱有資料
//   - 收費雲掛咗 → 回「系統忙碌」，唔好亂答

export interface ChatResult {
  reply: string;
  provider: string;
  /** 本次組裝咗邊啲實體（後台已過濾，AI 只係被動接收） */
  entityIds: string[];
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

/** 完整對話：後台組裝 → conversational 組話。entityIds 上限 10（防上下文過大）。 */
export async function chatWithEntities({
  userMessage,
  entityIds = [],
}: {
  userMessage: string;
  entityIds?: string[];
}): Promise<ChatResult> {
  const message = userMessage.trim();
  if (!message) {
    return { reply: '請輸入訊息。', provider: 'none', entityIds: [] };
  }

  const validIds = [...new Set(entityIds)].filter((id) => entityIdSchema.safeParse(id).success).slice(0, 10);
  const { assembled } = await assembleContext(validIds);

  const resolved = resolveProvider('conversational');
  if (!resolved) {
    throw new AiProviderError('conversational 無可用 provider', 'conversational');
  }
  try {
    const out = await runConversational(resolved.provider, { userMessage: message, assembled });
    return { reply: out.reply, provider: resolved.provider.name, entityIds: validIds };
  } catch (error) {
    // 收費雲掛咗 → 「系統忙碌」而非亂答（AI.md 降級策略）
    console.error('[ai/chat] conversational 失敗:', error);
    return { reply: '系統忙碌，請稍後再試。', provider: resolved.provider.name, entityIds: validIds };
  }
}
