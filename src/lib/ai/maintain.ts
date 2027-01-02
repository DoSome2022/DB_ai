import { prisma } from '../db';
import { AiProviderError } from './provider';
import { resolveProvider } from './router';
import { runMaintainer } from './roles/maintainer';

// maintainer 管線（T-014，docs/AI.md）：只讀 + 產出建議，人工確認後先寫。
// 步驟：組裝全庫統計摘要（批次查詢，無 N+1）→ runMaintainer（本地 AI）→ 建議清單。
// 呢度唔做任何寫入；建議嘅執行由人工經既有 admin 路徑操作。

export interface MaintenanceSummary {
  text: string;
  stats: {
    entityTypes: number;
    entities: number;
    fieldValues: number;
    failedRecoveryLogs: number;
    duplicateNames: number;
    missingRequiredValues: number;
    emptyTextValues: number;
  };
}

export interface MaintenanceResult {
  suggestions: Array<{ kind: string; detail: string }>;
  summary: MaintenanceSummary;
  provider: string;
}

/** 組裝資料統計摘要（固定查詢數，批次處理） */
export async function buildMaintenanceSummary(): Promise<MaintenanceSummary> {
  const [entityTypes, fields, values, failedLogs] = await Promise.all([
    prisma.entityType.findMany({ select: { id: true, name: true, slug: true } }),
    prisma.fieldDefinition.findMany({ select: { id: true, entityTypeId: true, name: true, slug: true, dataType: true, isRequired: true } }),
    prisma.fieldValue.findMany({
      select: { entityId: true, entityTypeId: true, fieldId: true, valueText: true },
    }),
    prisma.writeRecoveryLog.count({ where: { status: 'failed' } }),
  ]);

  // 每類型：實體數（distinct entityId）
  const entitiesByType = new Map<string, number>();
  for (const v of values) {
    entitiesByType.set(v.entityTypeId, (entitiesByType.get(v.entityTypeId) ?? 0) + 1);
  }
  const distinctEntities = new Map<string, Set<string>>();
  for (const v of values) {
    const set = distinctEntities.get(v.entityTypeId) ?? new Set<string>();
    set.add(v.entityId);
    distinctEntities.set(v.entityTypeId, set);
  }

  // 重複名稱：name 欄位相同值、唔同實體
  const nameValues = new Map<string, Set<string>>();
  for (const v of values) {
    const field = fields.find((f) => f.id === v.fieldId);
    if (field?.slug === 'name' && v.valueText) {
      const set = nameValues.get(v.valueText) ?? new Set<string>();
      set.add(v.entityId);
      nameValues.set(v.valueText, set);
    }
  }
  const duplicateNames = [...nameValues.values()].filter((s) => s.size > 1).length;

  // 必填欄位缺值：必填欄位嘅 distinct entityId 數 < 該類型實體數
  let missingRequiredValues = 0;
  for (const type of entityTypes) {
    const total = distinctEntities.get(type.id)?.size ?? 0;
    for (const f of fields.filter((x) => x.entityTypeId === type.id && x.isRequired)) {
      const covered = new Set(
        values.filter((v) => v.fieldId === f.id).map((v) => v.entityId),
      );
      missingRequiredValues += Math.max(0, total - covered.size);
    }
  }

  // 空文字值
  const emptyTextValues = values.filter((v) => v.valueText === '').length;

  const totalEntities = [...distinctEntities.values()].reduce((acc, s) => acc + s.size, 0);
  const stats = {
    entityTypes: entityTypes.length,
    entities: totalEntities,
    fieldValues: values.length,
    failedRecoveryLogs: failedLogs,
    duplicateNames,
    missingRequiredValues,
    emptyTextValues,
  };

  const typeLines = entityTypes
    .map((t) => {
      const fieldList = fields.filter((f) => f.entityTypeId === t.id);
      return `${t.name}(${t.slug})：${distinctEntities.get(t.id)?.size ?? 0} 個實體，欄位：${fieldList.map((f) => f.slug).join(', ')}`;
    })
    .join('\n');

  const text = [
    '平台資料統計摘要：',
    `- 實體類型 ${stats.entityTypes} 個，實體共 ${stats.entities} 個，欄位值 ${stats.fieldValues} 筆`,
    ...typeLines.split('\n').map((l) => `- ${l}`),
    `- 恢復日誌 failed：${stats.failedRecoveryLogs} 筆`,
    `- 疑似重複實體（name 相同、不同實體）：${stats.duplicateNames} 組`,
    `- 必填欄位缺值：${stats.missingRequiredValues} 處`,
    `- 空文字值：${stats.emptyTextValues} 筆`,
  ].join('\n');

  return { text, stats };
}

/** 完整管線：統計摘要 → AI 建議（只讀，唔寫入） */
export async function runMaintenance(): Promise<MaintenanceResult> {
  const resolved = await resolveProvider('maintainer');
  if (!resolved) {
    throw new AiProviderError('無可用本地 AI provider（檢查 OLLAMA_* 配置）', 'maintainer');
  }
  const summary = await buildMaintenanceSummary();
  const { suggestions } = await runMaintainer(resolved.provider, { summary: summary.text });
  return { suggestions, summary, provider: resolved.provider.name };
}
