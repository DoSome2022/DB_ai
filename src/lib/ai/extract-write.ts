import { z } from 'zod';
import { prisma } from '../db';
import { TABLE_FIELD_VALUES } from '../constants';
import { executeFieldValuesWrite } from '../field-values/write';
import { writeWithRecovery } from '../recovery/intent';
import { ValidationError, validateValue } from '../validation/field-config';
import { AiProviderError } from './provider';
import { resolveProvider } from './router';
import { runExtractor } from './roles/extractor';

// extractor 寫入管線（T-011，docs/AI.md；T-019 加多實體）：
//   用戶輸入 → runExtractor 結構化意圖（單實體 fieldValues 或 多實體 entities）
//   → 依 DB schema 驗證（實體類型存在、欄位屬於該類型、值經 validateValue
//     依 dataType 校驗）→ 每實體每欄位一筆 writeWithRecovery INSERT
//     （actor_type='ai'，userId 繼承觸發用戶）。
// 規則：
//   - AI 唔可以直接寫表：全部經既有 withRecovery 鏈路
//   - payload 存 AI 原始輸出嘅值（轉換/正規化喺執行器重放時重新執行）
//   - 校驗失敗嘅欄位唔寫入，記入 skipped（唔好丟失用戶意圖）
//   - 原始輸入全文 + AI 原始輸出由 ai_jobs（T-015）記錄

export interface SkippedField {
  entityIndex: number;
  fieldSlug: string;
  reason: string;
}

export interface ExtractWriteResult {
  ok: boolean;
  /** AI 冇識別到實體類型，或冇可寫欄位時 false（reason 說明） */
  reason?: string;
  entityTypeSlug?: string;
  /** 第一個建立嘅實體（向後相容） */
  entityId?: string;
  /** 建立嘅全部實體 id */
  entityIds?: string[];
  /** 成功寫入嘅欄位總數 */
  writtenFields?: number;
  skippedFields?: SkippedField[];
  logIds?: string[];
  /** AI 原始意圖（ai_jobs 記錄用，T-015） */
  rawIntent?: unknown;
}

const userTextSchema = z.string().min(1).max(20_000);

interface ValidatedGroup {
  writes: Array<{ fieldId: string; slug: string; value: unknown }>;
  skipped: SkippedField[];
}

/**
 * 用 extractor 將用戶輸入轉成已驗證嘅寫入意圖（唔執行寫入）。
 * forcedTypeSlug：指令 /add 指定類型時強制使用（AI 仍負責欄位值抽取）。
 */
async function buildIntent(text: string, forcedTypeSlug?: string) {
  const resolved = await resolveProvider('extractor');
  if (!resolved) {
    throw new AiProviderError('無可用本地 AI provider（檢查 OLLAMA_* 配置）', 'extractor');
  }
  // 平台 schema 送入 prompt：AI 只可以用真實 slug（防欄位幻覺）
  const [entityTypes, allFields] = await Promise.all([
    prisma.entityType.findMany({ select: { slug: true, name: true } }),
    prisma.fieldDefinition.findMany({ select: { slug: true, dataType: true, entityType: { select: { slug: true } } } }),
  ]);
  const schemaContext = entityTypes
    .map(
      (t) =>
        `${t.name}(${t.slug}): ${allFields
          .filter((f) => f.entityType.slug === t.slug)
          .map((f) => f.slug)
          .join(', ')}`,
    )
    .join('\n');
  const intent = await runExtractor(resolved.provider, { text, schemaContext });

  const entityTypeSlug = forcedTypeSlug ?? intent.entityTypeSlug;
  if (!entityTypeSlug) {
    return { intent, intentOutcome: 'no-type' as const };
  }
  const entityType = await prisma.entityType.findUnique({ where: { slug: entityTypeSlug } });
  if (!entityType) {
    return { intent, intentOutcome: 'unknown-type' as const };
  }
  const fields = await prisma.fieldDefinition.findMany({
    where: { entityTypeId: entityType.id },
    select: { id: true, slug: true, dataType: true, config: true, isRequired: true },
  });
  const bySlug = new Map(fields.map((f) => [f.slug, f]));

  // 每個 fieldSlug 只校驗一次（多實體共用結果）
  const validationCache = new Map<string, { ok: boolean; reason?: string }>();
  function checkField(fieldSlug: string, value: unknown): { ok: boolean; reason?: string } {
    const cached = validationCache.get(fieldSlug);
    if (cached) return cached;
    const def = bySlug.get(fieldSlug);
    let result: { ok: boolean; reason?: string };
    if (!def) {
      result = { ok: false, reason: `欄位唔屬於 ${entityTypeSlug}` };
    } else {
      try {
        validateValue(def.dataType, def.config ?? null, value);
        result = { ok: true };
      } catch (error) {
        const reason = error instanceof ValidationError ? `${error.code}: ${error.message}` : String(error);
        result = { ok: false, reason };
      }
    }
    validationCache.set(fieldSlug, result);
    return result;
  }

  // entities 陣列（每個元素一個實體）
  const rawGroups = intent.entities.map((e) => e.fieldValues);

  const groups: ValidatedGroup[] = rawGroups.map((fieldValues, entityIndex) => {
    const writes: Array<{ fieldId: string; slug: string; value: unknown }> = [];
    const skipped: SkippedField[] = [];
    for (const fv of fieldValues) {
      const check = checkField(fv.fieldSlug, fv.value);
      if (check.ok) {
        writes.push({ fieldId: bySlug.get(fv.fieldSlug)!.id, slug: fv.fieldSlug, value: fv.value });
      } else {
        skipped.push({ entityIndex, fieldSlug: fv.fieldSlug, reason: check.reason ?? '未知原因' });
      }
    }
    return { writes, skipped };
  });

  return { intent, intentOutcome: 'ready' as const, entityTypeId: entityType.id, groups };
}

/** 執行 extractor 寫入（完整管線）。userId 一律由調用方取自 session。 */
export async function extractAndWrite({
  text,
  userId,
  entityTypeSlug,
}: {
  text: string;
  userId: string;
  /** 強制指定實體類型（/add 指令用）；缺省由 AI 自行判斷 */
  entityTypeSlug?: string;
}): Promise<ExtractWriteResult> {
  const parsedText = userTextSchema.safeParse(text);
  if (!parsedText.success) {
    return { ok: false, reason: 'INVALID_TEXT' };
  }

  const built = await buildIntent(parsedText.data, entityTypeSlug);
  const rawIntent = built.intent;
  if (built.intentOutcome === 'no-type') {
    return { ok: false, reason: 'NO_ENTITY_TYPE', rawIntent };
  }
  if (built.intentOutcome === 'unknown-type') {
    return { ok: false, reason: 'UNKNOWN_ENTITY_TYPE', entityTypeSlug: rawIntent.entityTypeSlug ?? undefined, rawIntent };
  }
  const allSkipped = built.groups.flatMap((g) => g.skipped);
  if (built.groups.every((g) => g.writes.length === 0)) {
    return {
      ok: false,
      reason: 'NO_VALID_FIELDS',
      entityTypeSlug: rawIntent.entityTypeSlug ?? undefined,
      skippedFields: allSkipped,
      rawIntent,
    };
  }

  // 同類型同名去重（T-028）：一次過攞該類型現有 name 值，組內 name 命中 → 整組跳過
  // （同名唔同類型唔受影響——只查 built.entityTypeId）
  const existingNames = new Set<string>();
  const nameRows = await prisma.fieldValue.findMany({
    where: { entityTypeId: built.entityTypeId, field: { slug: 'name' } },
    select: { valueText: true },
  });
  for (const r of nameRows) {
    if (r.valueText !== null) existingNames.add(r.valueText);
  }

  // 每個 group = 一個新實體；每欄位一筆 INSERT（upsert 語意，重放收斂）
  const entityIds: string[] = [];
  const logIds: string[] = [];
  let writtenFields = 0;

  for (const [groupIndex, group] of built.groups.entries()) {
    if (group.writes.length === 0) continue;
    // 去重：呢組有 name 值，且同類型已存在 → 跳過（記入 skipped 回報）
    const nameWrite = group.writes.find((w) => w.slug === 'name');
    if (nameWrite && typeof nameWrite.value === 'string' && existingNames.has(nameWrite.value)) {
      allSkipped.push({
        entityIndex: groupIndex,
        fieldSlug: 'name',
        reason: `同類型已有同名數據「${nameWrite.value}」，唔重複加入`,
      });
      continue;
    }
    const entityId = crypto.randomUUID();
    entityIds.push(entityId);
    for (const w of group.writes) {
      const result = await writeWithRecovery({
        tableName: TABLE_FIELD_VALUES,
        action: 'INSERT',
        payload: { entityId, entityTypeId: built.entityTypeId, fieldId: w.fieldId, value: w.value },
        ctx: { userId, actorType: 'ai' },
        execute: (tx, p, ctx) => executeFieldValuesWrite(tx, p, ctx, 'INSERT'),
      });
      logIds.push(result.logId);
      if (!result.ok) {
        // 中途失敗：已寫欄位保留（可經恢復日誌重放），回報唔完整
        return {
          ok: false,
          reason: 'PARTIAL_WRITE_FAILED',
          entityTypeSlug: rawIntent.entityTypeSlug ?? undefined,
          entityId: entityIds[0],
          entityIds,
          writtenFields,
          skippedFields: allSkipped,
          logIds,
          rawIntent,
        };
      }
      writtenFields += 1;
    }
  }

  return {
    ok: true,
    entityTypeSlug: rawIntent.entityTypeSlug ?? undefined,
    entityId: entityIds[0],
    entityIds,
    writtenFields,
    skippedFields: allSkipped,
    logIds,
    rawIntent,
  };
}
