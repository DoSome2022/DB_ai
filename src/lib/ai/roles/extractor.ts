import { z } from 'zod';
import type { AiProvider } from '../provider';

// extractor：用戶輸入 → 結構化寫入意圖（docs/AI.md）。
// 輸出必須過 Zod 校驗；實際落庫經 withRecovery（T-011 接線，唔可以直接寫表）。

export const extractorInputSchema = z.object({
  text: z.string().min(1).max(20_000),
  /** 平台現有 schema（實體類型 + 欄位 slug），AI 只可以用入面嘅 slug */
  schemaContext: z.string().max(50_000).optional(),
});

export const extractorOutputSchema = z.object({
  /** 對應 entity_type slug；搵唔到對應類型時 null（代表只回對話，唔產生寫入） */
  entityTypeSlug: z.string().nullable(),
  /**
   * 寫入實體陣列（單一項目都係一個元素；「水果 橙，西瓜」= 兩個元素）。
   * 強制只用呢個陣列——AI 有 format 結構約束，塞 fieldValues 會被 Ollama 約束擋住。
   */
  entities: z
    .array(
      z.object({
        fieldValues: z
          .array(z.object({ fieldSlug: z.string(), value: z.unknown() }))
          .max(100),
      }),
    )
    .min(1)
    .max(50),
  confidence: z.number().min(0).max(1),
});

export type ExtractorInput = z.infer<typeof extractorInputSchema>;
export type ExtractorOutput = z.infer<typeof extractorOutputSchema>;

const SYSTEM_PROMPT = [
  '你係資料寫入意圖擷取器。',
  '用戶訊息可能包含想寫入平台嘅資料（例如客戶名、聯絡方式、備註）。',
  '只輸出 JSON：entityTypeSlug（實體類型 slug，搵唔到就 null）、',
  'entities（實體陣列，每個元素有 fieldValues 欄位 slug 同值陣列）、confidence（0-1 信心）。',
  '永遠用 entities 陣列；單一項目都係一個元素；',
  '「水果 橙，西瓜」= 兩個元素，各自 fieldValues 有 name。',
  '硬規則：fieldSlug 同 entityTypeSlug 只可以用「平台 schema」入面存在嘅 slug，',
  '訊息有資料但冇對應欄位時，唔好寫嗰筆資料（唔可以自創欄位）。',
  '唔可以臆測訊息冇提及嘅資料；值保持原文，唔好擅自翻譯或轉換。',
].join('');

export async function runExtractor(
  provider: AiProvider,
  input: ExtractorInput,
): Promise<ExtractorOutput> {
  const schemaBlock = input.schemaContext
    ? `\n平台 schema（只可以用以下 slug）：\n${input.schemaContext}`
    : '';
  const result = await provider.generate({
    system: SYSTEM_PROMPT,
    prompt: `${input.text}${schemaBlock}`,
    schema: extractorOutputSchema,
    options: { temperature: 0.1 },
  });
  return result as ExtractorOutput;
}
