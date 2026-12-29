import { z } from 'zod';
import type { AiProvider } from '../provider';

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

const SYSTEM_PROMPT = [
  '你係資料管理顧問（只建議，不執行）。',
  '你會收到平台嘅資料統計摘要，請提出管理建議（如欄位命名不一致、疑似重複實體、資料品質問題）。',
  '只輸出 JSON：suggestions（kind + detail 陣列）。',
  '建議要具體可執行，唔好提需要讀取更多資料先做到嘅嘢。',
].join('');

export async function runMaintainer(
  provider: AiProvider,
  input: MaintainerInput,
): Promise<MaintainerOutput> {
  const result = await provider.generate({
    system: SYSTEM_PROMPT,
    prompt: input.summary,
    schema: maintainerOutputSchema,
    options: { temperature: 0.2 },
  });
  return result as MaintainerOutput;
}
