// assemble.ts — DB 結果 → conversational 輸入嘅唯一入口（docs/AI.md 硬約束）。
// conversational 只可以見到呢度組裝好嘅結構化文字；呢度冇 AI 呼叫，純格式化。

export interface EntityContext {
  /** 實體 id（詳情頁連結用；AI 組裝唔會用） */
  id?: string;
  /** 實體類型名 + slug */
  typeLabel: string;
  /** 欄位值（已由讀取邏輯整理；含敏感欄位時由組裝方先做脫敏） */
  fields: Array<{ name: string; value: string }>;
}

/** 將單一實體組裝為對話可引用嘅純文字區塊 */
export function assembleEntity(entity: EntityContext): string {
  const lines = [`實體類型：${entity.typeLabel}`];
  for (const f of entity.fields) {
    lines.push(`- ${f.name}: ${f.value}`);
  }
  return lines.join('\n');
}

/** 將多個實體組裝為一個區塊（列表場景） */
export function assembleEntityList(entities: EntityContext[]): string {
  if (entities.length === 0) return '';
  return entities.map((e, i) => `[${i + 1}]\n${assembleEntity(e)}`).join('\n\n');
}
