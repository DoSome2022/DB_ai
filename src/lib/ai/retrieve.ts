import { prisma } from '../db';
import { AiProviderError } from './provider';
import { resolveProvider } from './router';
import { runRetriever } from './roles/retriever';

// retriever 檢索管線（T-012，docs/AI.md 檢索策略階段一）：
//   關鍵字搜尋（value_text ILIKE + value_json string_contains）→ 候選實體
//   → runRetriever 喺候選中揀相關 entity_id（AI 冇機會虛構 id）。
// 只讀路徑：唔經寫入恢復、唔改任何資料。
// 階段二（pgvector 向量檢索）將來接喺候選搜尋同一個位置。

export interface RetrieveCandidate {
  id: string;
  label: string;
}

export interface RetrieveResult {
  entityIds: string[];
  confidence: number;
  candidates: RetrieveCandidate[];
  /** 冇候選時唔 call AI（null 代表未使用） */
  provider?: string;
}

const MAX_CANDIDATES = 50;

/** 關鍵字 + JSONB 檢索：value_text 不分大小寫包含 + value_json 字串包含 */
export async function searchCandidateEntities(
  keyword: string,
  limit: number = MAX_CANDIDATES,
): Promise<RetrieveCandidate[]> {
  const rows = await prisma.fieldValue.findMany({
    where: {
      OR: [
        { valueText: { contains: keyword, mode: 'insensitive' } },
        // JSONB 文字化搜尋（string_contains：巢狀值字串包含）
        { valueJson: { string_contains: keyword } },
      ],
    },
    select: { entityId: true, valueText: true },
    orderBy: { updatedAt: 'desc' },
    take: limit * 3, // 初步命中可能多行同實體，之後去重截斷
  });

  const seen = new Set<string>();
  const matchedIds: string[] = [];
  const firstText = new Map<string, string>();
  for (const row of rows) {
    if (seen.has(row.entityId)) continue;
    seen.add(row.entityId);
    matchedIds.push(row.entityId);
    if (!firstText.has(row.entityId) && row.valueText) firstText.set(row.entityId, row.valueText);
  }

  // 標籤：優先 name 欄位值，其次首次命中嘅文字（單一 IN 查詢，無 N+1）
  const nameRows = await prisma.fieldValue.findMany({
    where: { entityId: { in: matchedIds }, field: { slug: 'name' } },
    select: { entityId: true, valueText: true },
  });
  const nameMap = new Map(nameRows.map((r) => [r.entityId, r.valueText ?? '']));

  return matchedIds.slice(0, limit).map((id) => ({
    id,
    label: nameMap.get(id) || firstText.get(id) || id.slice(0, 8),
  }));
}

/** 完整檢索：候選搜尋 → AI 挑選（冇候選直接空結果，唔 call AI） */
export async function retrieveEntities({
  query,
}: {
  query: string;
}): Promise<RetrieveResult> {
  const keyword = query.trim();
  if (!keyword) {
    return { entityIds: [], confidence: 0, candidates: [] };
  }

  const candidates = await searchCandidateEntities(keyword);
  if (candidates.length === 0) {
    return { entityIds: [], confidence: 0, candidates: [] };
  }

  const resolved = resolveProvider('retriever');
  if (!resolved) {
    throw new AiProviderError('無可用本地 AI provider（檢查 OLLAMA_* 配置）', 'retriever');
  }
  const picked = await runRetriever(resolved.provider, { query: keyword, candidates });

  return {
    entityIds: picked.entityIds,
    confidence: picked.confidence,
    candidates,
    provider: resolved.provider.name,
  };
}
