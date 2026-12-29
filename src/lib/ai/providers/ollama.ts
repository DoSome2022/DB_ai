import type { z } from 'zod';
import type { AiProvider, ChatMessage, GenerateRequest } from '../provider';
import { AiProviderError } from '../provider';

// Ollama provider：本地 HTTP API（/api/generate、/api/chat、/api/embed）。
// 結構化輸出用 format: <JSON Schema>（Ollama 原生支援），回傳前以 Zod 驗證。

export interface OllamaConfig {
  /** 例 http://127.0.0.1:11434（主機）/ http://ollama:11434（compose internal） */
  baseUrl: string;
  model: string;
  /** 嵌入模型（未設用 model） */
  embedModel?: string;
  /** 毫秒；預設 120s（本地模型冷啟動較慢） */
  timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 120_000;

function toJsonSchema(schema: z.ZodType): Record<string, unknown> {
  // Zod 4 內建 toJSONSchema；Ollama format 接受標準 JSON Schema
  const raw = schema.toJSONSchema();
  return raw as unknown as Record<string, unknown>;
}

export function createOllamaProvider(config: OllamaConfig): AiProvider {
  const base = config.baseUrl.replace(/\/$/, '');
  const timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  async function post<T>(path: string, body: unknown): Promise<T> {
    try {
      const res = await fetch(`${base}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new AiProviderError(`Ollama ${res.status}: ${text.slice(0, 300)}`, name);
      }
      return (await res.json()) as T;
    } catch (error) {
      if (error instanceof AiProviderError) throw error;
      throw new AiProviderError(`Ollama 連線失敗：${String(error)}`, name, error);
    }
  }

  const name = `ollama:${config.model}`;

  return {
    name,

    async generate(req: GenerateRequest): Promise<unknown> {
      const body: Record<string, unknown> = {
        model: config.model,
        system: req.system,
        prompt: req.prompt,
        stream: false,
        ...(req.schema ? { format: toJsonSchema(req.schema) } : {}),
        options: {
          ...(req.options?.temperature !== undefined ? { temperature: req.options.temperature } : {}),
          ...(req.options?.maxTokens !== undefined ? { num_predict: req.options.maxTokens } : {}),
        },
      };
      const res = await post<{ response?: string }>('/api/generate', body);
      const raw = (res.response ?? '').trim();
      if (!req.schema) return raw;
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch (error) {
        throw new AiProviderError(`Ollama 輸出非合法 JSON：${raw.slice(0, 200)}`, name, error);
      }
      const validated = req.schema.safeParse(parsed);
      if (!validated.success) {
        throw new AiProviderError(
          `Ollama 輸出唔過 Zod 校驗：${JSON.stringify(validated.error.issues.slice(0, 3))}`,
          name,
        );
      }
      return validated.data;
    },

    async chat(messages: ChatMessage[]): Promise<string> {
      const res = await post<{ message?: { content?: string } }>('/api/chat', {
        model: config.model,
        messages,
        stream: false,
      });
      return res.message?.content ?? '';
    },

    async embed(texts: string[]): Promise<number[][]> {
      const res = await post<{ embeddings?: number[][] }>('/api/embed', {
        model: config.embedModel ?? config.model,
        input: texts,
      });
      if (!Array.isArray(res.embeddings)) {
        throw new AiProviderError('Ollama embed 回應缺少 embeddings', name);
      }
      return res.embeddings;
    },
  };
}
