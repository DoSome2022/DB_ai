import type { AiProvider, AiRole } from './provider';
import { createOllamaProvider, type OllamaConfig } from './providers/ollama';
import { pingLocalAi } from './health';
import {
  createOpenAiCompatibleProvider,
  type OpenAiCompatibleConfig,
} from './providers/openai-compatible';

// router.ts — 依 role + env 配置選 provider；失敗降級（docs/AI.md）。
// 分工：maintainer / extractor / retriever → 本地（Ollama，預設隨項目走）；
//       conversational → 收費雲（openai-compatible）；無雲配置時 fallback 本地。
// env 每次 resolve 即時讀（部署切換唔使改 code）。

export type AiProviderKind = 'local' | 'cloud';

export interface ResolvedAi {
  provider: AiProvider;
  kind: AiProviderKind;
}

function localConfig(): OllamaConfig | null {
  const kind = process.env.AI_PROVIDER_LOCAL ?? 'ollama';
  if (kind !== 'ollama') return null; // 將來加其他本地 provider 喺呢度擴充
  const baseUrl = process.env.OLLAMA_BASE_URL;
  const model = process.env.OLLAMA_MODEL;
  if (!baseUrl || !model) return null;
  return { baseUrl, model };
}

function cloudConfig(): OpenAiCompatibleConfig | null {
  const kind = process.env.AI_PROVIDER_CLOUD;
  if (!kind) return null;
  if (kind !== 'openai-compatible') return null;
  const baseUrl = process.env.OPENAI_BASE_URL;
  const apiKey = process.env.OPENAI_API_KEY;
  const model = process.env.OPENAI_MODEL;
  if (!baseUrl || !apiKey || !model) return null;
  return { baseUrl, apiKey, model };
}

/** 回傳 null = 該 role 冇可用 provider（caller 依 AI.md 降級策略處理） */
export async function resolveProvider(role: AiRole): Promise<ResolvedAi | null> {
  if (role === 'conversational') {
    // 收費 AI 優先；無雲配置 → 本地；都冇 → null（caller 回「系統忙碌」）
    const cloud = cloudConfig();
    if (cloud) return { provider: createOpenAiCompatibleProvider(cloud), kind: 'cloud' };
    const local = localConfig();
    if (local && (await pingLocalAi())) return { provider: createOllamaProvider(local), kind: 'local' };
    return null;
  }
  // maintainer / extractor / retriever → 本地；本地掛 → null（暫停，T-043 不對稱）
  const local = localConfig();
  if (local && (await pingLocalAi())) return { provider: createOllamaProvider(local), kind: 'local' };
  return null;
}
