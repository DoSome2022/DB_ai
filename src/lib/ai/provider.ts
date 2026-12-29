import type { z } from 'zod';

// AI provider 抽象（docs/AI.md）：generate（結構化）/ chat（自由對話）/ embed（嵌入）
// provider 唔綁死供應商；所有 provider 實作遵守同一契約，router.ts 依 role 選擇。

export type AiRole = 'maintainer' | 'extractor' | 'retriever' | 'conversational';

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface GenerateRequest {
  system: string;
  prompt: string;
  /** 結構化輸出契約：provider 以 JSON Schema 約束輸出，回傳前 Zod 驗證（失敗即 AiProviderError） */
  schema?: z.ZodType;
  options?: {
    temperature?: number;
    maxTokens?: number;
  };
}

export interface AiProvider {
  /** 唯一識別（日誌/降級記錄用） */
  readonly name: string;
  /** 結構化生成：maintainer / extractor / retriever 用；有 schema 時回傳已驗證資料 */
  generate(req: GenerateRequest): Promise<unknown>;
  /** 自由對話：conversational 用 */
  chat(messages: ChatMessage[]): Promise<string>;
  /** 嵌入（階段二 pgvector 檢索用） */
  embed(texts: string[]): Promise<number[][]>;
}

/** AI 呼叫失敗（網絡/超時/輸出唔過 Zod 校驗）——router 靠佢做降級判斷 */
export class AiProviderError extends Error {
  constructor(
    message: string,
    readonly provider: string,
    readonly cause?: unknown,
  ) {
    super(message);
    this.name = 'AiProviderError';
  }
}
