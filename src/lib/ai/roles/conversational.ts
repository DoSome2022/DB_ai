import { z } from 'zod';
import type { AiProvider } from '../provider';

// conversational：只與用戶對話（docs/AI.md 硬約束）——
// 只接收「用戶消息 + 後台組裝好嘅結構化結果」，冇 DB 存取、冇寫入、冇檢索工具。
// 組裝結果必須經 lib/ai/assemble.ts（唯一入口）。

export const conversationalInputSchema = z.object({
  userMessage: z.string().min(1).max(20_000),
  /** assemble.ts 組裝嘅後台結構化結果（可空：冇資料時為 null，AI 唔可以聲稱有資料） */
  assembled: z.string().nullable(),
});

export const conversationalOutputSchema = z.object({
  reply: z.string().min(1).max(10_000),
});

export type ConversationalInput = z.infer<typeof conversationalInputSchema>;
export type ConversationalOutput = z.infer<typeof conversationalOutputSchema>;

const SYSTEM_PROMPT = [
  '你係資料平台嘅對話助手。',
  '你只可以根據「後台資料」回答；後台資料為「無」時，表示「搵唔到相關資料」，',
  '唔可以聲稱平台冇資料或後台為空（你冇權知道全庫狀態）。',
  '後台資料有【文件】區塊時：如果文件範圍涵蓋到問題，先簡單講文件講咗咩；',
  '文件冇直接答案就講明「文件範圍係…，但未有具體細節」。',
  '回答精確、簡潔，唔好添加「後台資料」冇嘅內容（禁止幻覺）。',
  '用繁體中文回答。',
].join('');

export async function runConversational(
  provider: AiProvider,
  input: ConversationalInput,
): Promise<ConversationalOutput> {
  const contextBlock =
    input.assembled === null ? '（後台資料：無）' : `後台資料：\n${input.assembled}`;
  const reply = await provider.chat([
    { role: 'system', content: SYSTEM_PROMPT },
    { role: 'user', content: `${contextBlock}\n\n用戶訊息：${input.userMessage}` },
  ]);
  const parsed = conversationalOutputSchema.safeParse({ reply: reply.trim() });
  return parsed.success ? parsed.data : { reply: '系統暫時無法回應，請稍後再試。' };
}
