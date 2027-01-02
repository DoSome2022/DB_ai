import { z } from 'zod';
import type { AiProvider } from '../provider';
import { PROMPTS } from '../prompts';

// maintainer：資料管理建議（docs/AI.md）——只讀 + 產出建議，人工確認後先寫。
// 批次性質，跑喺本地 provider。

export const maintainerInputSchema = z.object({
  /** 後台組裝嘅資料摘要（schema 統計/異常/候選清理項，由 T-014 組裝） */
  summary: z.string().min(1).max(50_000),
});

export const maintainerOutputSchema = z.object({
  suggestions: z
    .array(z.object({ kind: z.string(), detail: z.string() }))
    .max(50),
});

export type MaintainerInput = z.infer<typeof maintainerInputSchema>;
export type MaintainerOutput = z.infer<typeof maintainerOutputSchema>;



export async function runMaintainer(
  provider: AiProvider,
  input: MaintainerInput,
): Promise<MaintainerOutput> {
  const result = await provider.generate({
    system: PROMPTS.maintainer,
    prompt: input.summary,
    schema: maintainerOutputSchema,
    options: { temperature: 0.2 },
  });
  return result as MaintainerOutput;
}
