import type { AiRole } from './provider';
import { AiProviderError } from './provider';
import { chatWithEntities } from './chat';
import { extractAndWrite } from './extract-write';
import { retrieveEntities } from './retrieve';
import { runMaintenance } from './maintain';

// worker.ts — ai_jobs 消費邏輯（docs/AI.md 兩階段共用）：
//   階段一：Next.js Route Handler 輪詢 /api/ai-jobs/process（T-015）
//   階段二：獨立 worker 容器（同鏡像不同 entrypoint）
// 兩階段都只呼叫呢度嘅 processAiJob；每個 role 派發到佢嘅完整管線
// （extractor 含寫入、retriever/maintainer 只讀、conversational 只組話）。

export interface AiJobInput {
  role: AiRole;
  input: unknown;
  /** 觸發用戶（ai_jobs.userId）；extractor 寫入必須有（created_by） */
  userId?: string;
}

export async function processAiJob(job: AiJobInput): Promise<unknown> {
  switch (job.role) {
    case 'extractor': {
      const input = job.input as { text?: unknown };
      if (!job.userId) {
        throw new AiProviderError('extractor 寫入需要觸發用戶（ai_jobs.user_id 為空）', 'worker');
      }
      if (typeof input.text !== 'string' || !input.text) {
        throw new AiProviderError('extractor input.text 缺失', 'worker');
      }
      return extractAndWrite({ text: input.text, userId: job.userId });
    }
    case 'retriever': {
      const input = job.input as { query?: unknown };
      if (typeof input.query !== 'string' || !input.query) {
        throw new AiProviderError('retriever input.query 缺失', 'worker');
      }
      return retrieveEntities({ query: input.query });
    }
    case 'conversational': {
      const input = job.input as { message?: unknown; entityIds?: unknown };
      if (typeof input.message !== 'string' || !input.message) {
        throw new AiProviderError('conversational input.message 缺失', 'worker');
      }
      const entityIds = Array.isArray(input.entityIds)
        ? input.entityIds.filter((x): x is string => typeof x === 'string')
        : [];
      return chatWithEntities({ userMessage: input.message, entityIds });
    }
    case 'maintainer':
      return runMaintenance();
  }
}
