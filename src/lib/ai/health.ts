import { CodedError, ERROR_CODES } from '../errors';

// AI 健康檢查與停機判定（T-043，docs/AI.md 降級與停機）：
//   不對稱：收費掛 → 本地接管全部；本地掛 → 收費唔接管（寫入/檢索暫停，
//   conversational 仍可用）；兩者皆掛 → 全域停機 → 503 + /maintenance。
// 決策（記 DEBUG_LOG）：本地 = 真 ping（30s 快取）；收費 = 配置齊全即視為
// 可用（實際請求失敗由 runtime fallback 處理）。

const LOCAL_CACHE_MS = 30_000;
let localCache: { ok: boolean; at: number } | null = null;

/** 本地 Ollama ping（30s 快取，防每請求濫 ping） */
export async function pingLocalAi(): Promise<boolean> {
  const baseUrl = process.env.OLLAMA_BASE_URL;
  if (!baseUrl) return false;
  if (localCache && Date.now() - localCache.at < LOCAL_CACHE_MS) {
    return localCache.ok;
  }
  let ok = false;
  try {
    const res = await fetch(`${baseUrl.replace(/\/$/, '')}/api/version`, {
      signal: AbortSignal.timeout(2_000),
    });
    ok = res.ok;
  } catch {
    ok = false;
  }
  localCache = { ok, at: Date.now() };
  return ok;
}

/** 收費 AI 配置齊全（可用性由 runtime fallback 判定） */
export function cloudConfigured(): boolean {
  return Boolean(
    process.env.AI_PROVIDER_CLOUD &&
    process.env.OPENAI_BASE_URL &&
    process.env.OPENAI_API_KEY &&
    process.env.OPENAI_MODEL,
  );
}

export interface AiStatus {
  local: 'connected' | 'disconnected';
  cloud: 'configured' | 'not_configured';
  allDown: boolean;
}

/** 整體狀態（health route + 停機判定共用） */
export async function aiStatus(): Promise<AiStatus> {
  const localOk = await pingLocalAi();
  const cloudOk = cloudConfigured();
  // 停機 = 冇任何可用 provider（本地掛 + 收費冇配置）
  const allDown = !localOk && !cloudOk;
  return {
    local: localOk ? 'connected' : 'disconnected',
    cloud: cloudOk ? 'configured' : 'not_configured',
    allDown,
  };
}

/** 停機守衛：AI 入口先過呢關（allDown → 503） */
export async function assertAiAvailable(): Promise<void> {
  const status = await aiStatus();
  if (status.allDown) {
    throw new CodedError(ERROR_CODES.AI.ALL_DOWN, 'AI 服務暫時停機，請稍後再試');
  }
}
