import { z } from 'zod';
import type { AiProvider } from '../provider';

// retriever：消化訊息 → 喺候選實體中搵對應 entity_id（只讀，docs/AI.md）。
// 候選由既有讀取邏輯（關鍵字/JSONB 檢索）提供，AI 只做挑選——
// 咁樣 AI 冇機會虛構 id（防幻覺）。

export const retrieverInputSchema = z.object({
  query: z.string().min(1).max(10_000),
  candidates: z
    .array(z.object({ id: z.string(), label: z.string() }))
    .max(200),
});

export const retrieverOutputSchema = z.object({
  /** 必須係 candidates 內嘅 id；空陣列代表冇相關實體 */
  entityIds: z.array(z.string()).max(50),
  confidence: z.number().min(0).max(1),
});

export type RetrieverInput = z.infer<typeof retrieverInputSchema>;
export type RetrieverOutput = z.infer<typeof retrieverOutputSchema>;

const SYSTEM_PROMPT = [
  '你係實體檢索器。',
  '你會收到一句查詢同一批候選實體（id + 描述）。',
  '只可以揀候選入面嘅 id，唔可以自己生成 id。',
  '只輸出 JSON：entityIds（相關候選嘅 id 陣列，可空）、confidence（0-1）。',
  '冇明顯相關就回空陣列，唔好亂揀。',
].join('');

export async function runRetriever(
  provider: AiProvider,
  input: RetrieverInput,
): Promise<RetrieverOutput> {
  const result = await provider.generate({
    system: SYSTEM_PROMPT,
    prompt: JSON.stringify(input),
    schema: retrieverOutputSchema,
    options: { temperature: 0 },
  });
  const parsed = result as RetrieverOutput;
  // 最後一道防線：過濾唔喺候選內嘅 id（AI.md 防幻覺硬約束）
  const validIds = new Set(input.candidates.map((c) => c.id));
  return { ...parsed, entityIds: parsed.entityIds.filter((id) => validIds.has(id)) };
}
