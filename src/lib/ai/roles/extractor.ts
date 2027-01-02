import { z } from 'zod';
import type { AiProvider } from '../provider';
import { PROMPTS } from '../prompts';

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



export async function runExtractor(
  provider: AiProvider,
  input: ExtractorInput,
): Promise<ExtractorOutput> {
  const schemaBlock = input.schemaContext
    ? `\n平台 schema（只可以用以下 slug）：\n${input.schemaContext}`
    : '';
  const result = await provider.generate({
    system: PROMPTS.extractor,
    prompt: `${input.text}${schemaBlock}`,
    schema: extractorOutputSchema,
    options: { temperature: 0.1 },
  });
  return result as ExtractorOutput;
}
