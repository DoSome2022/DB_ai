import type { z } from 'zod';
import type { AiProvider, ChatMessage, GenerateRequest } from '../provider';
import { AiProviderError } from '../provider';

// OpenAI-compatible provider（收費雲端，多數供應商相容）：
// chat/completions + response_format json_schema + embeddings。
// baseUrl 需含 /v1（如 https://api.openai.com/v1）。

export interface OpenAiCompatibleConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  embedModel?: string;
  /** 毫秒；預設 60s */
  timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 60_000;

export function createOpenAiCompatibleProvider(config: OpenAiCompatibleConfig): AiProvider {
  const base = config.baseUrl.replace(/\/$/, '');
  const timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  async function post<T>(path: string, body: unknown): Promise<T> {
    try {
      const res = await fetch(`${base}${path}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${config.apiKey}`,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new AiProviderError(`OpenAI-compatible ${res.status}: ${text.slice(0, 300)}`, name);
      }
      return (await res.json()) as T;
    } catch (error) {
      if (error instanceof AiProviderError) throw error;
      throw new AiProviderError(`OpenAI-compatible 連線失敗：${String(error)}`, name, error);
    }
  }

  const name = `openai-compatible:${config.model}`;

  return {
    name,

    async generate(req: GenerateRequest): Promise<unknown> {
      const body: Record<string, unknown> = {
        model: config.model,
        messages: [
          { role: 'system', content: req.system },
          { role: 'user', content: req.prompt },
        ],
        ...(req.schema
          ? {
              response_format: {
                type: 'json_schema',
                json_schema: {
                  name: 'response',
                  strict: true,
                  schema: req.schema.toJSONSchema() as unknown as Record<string, unknown>,
                },
              },
            }
          : {}),
        ...(req.options?.temperature !== undefined ? { temperature: req.options.temperature } : {}),
        ...(req.options?.maxTokens !== undefined ? { max_tokens: req.options.maxTokens } : {}),
      };
      const res = await post<{ choices?: Array<{ message?: { content?: string } }> }>(
        '/chat/completions',
        body,
      );
      const raw = (res.choices?.[0]?.message?.content ?? '').trim();
      if (!req.schema) return raw;
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch (error) {
        throw new AiProviderError(`OpenAI-compatible 輸出非合法 JSON：${raw.slice(0, 200)}`, name, error);
      }
      const validated = req.schema.safeParse(parsed);
      if (!validated.success) {
        throw new AiProviderError(
          `OpenAI-compatible 輸出唔過 Zod 校驗：${JSON.stringify(validated.error.issues.slice(0, 3))}`,
          name,
        );
      }
      return validated.data;
    },

    async chat(messages: ChatMessage[]): Promise<string> {
      const res = await post<{ choices?: Array<{ message?: { content?: string } }> }>(
        '/chat/completions',
        { model: config.model, messages },
      );
      return res.choices?.[0]?.message?.content ?? '';
    },

    async embed(texts: string[]): Promise<number[][]> {
      const res = await post<{ data?: Array<{ embedding?: number[] }> }>('/embeddings', {
        model: config.embedModel ?? config.model,
        input: texts,
      });
      const embeddings = (res.data ?? []).map((d) => d.embedding ?? []);
      if (embeddings.length !== texts.length) {
        throw new AiProviderError('OpenAI-compatible embed 回應數量唔啱', name);
      }
      return embeddings;
    },
  };
}
