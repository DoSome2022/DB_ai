import { z } from 'zod';

// 依 dataType 分支校驗 field_definitions.config（寫入前）與欄位值（寫入時）。
// 形狀用 Zod 驗，跨欄位語意（min<=max、regex 可編譯等）用明文檢查，
// 統一拋 ValidationError，恢復日誌記錄 errorCode。

export class ValidationError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'ValidationError';
    this.code = code;
  }
}

// ─── config 型別（依 dataType）───────────────────────────────────

export interface TextConfig {
  minLength?: number;
  maxLength?: number;
  regex?: string;
}
export interface NumberConfig {
  min?: number;
  max?: number;
  /** 小數位數，預設 6（對應 value_number DECIMAL(18,6)） */
  precision?: number;
}
export type BooleanConfig = Record<string, never>;
export interface DateConfig {
  /** ISO 日期（YYYY-MM-DD） */
  min?: string;
  max?: string;
}
export interface SelectConfig {
  options: string[];
  multiple?: boolean;
}
export type ReferenceConfig = Record<string, never>; // 目標實體類型由 field_relations 定義

/**
 * json 型別：值存 field_values.value_json，結構可完全不可預測（如消息體式任意嵌套）。
 * - schema：可選 JSON Schema（支援子集：type object / properties / required，
 *   屬性型別 string|number|integer|boolean|object|array），寫入前 Zod 校驗；
 *   未聲明則只校驗「是合法 JSON 物件」。未宣告的額外鍵保留（passthrough）。
 * - indexKeys：需要按內部鍵篩選時聲明的鍵路徑列表，發布欄位定義時據此建表達式索引。
 */
export interface JsonSchemaProperty {
  type: 'string' | 'number' | 'integer' | 'boolean' | 'object' | 'array';
  properties?: Record<string, JsonSchemaProperty>;
  items?: JsonSchemaProperty;
}
export interface JsonSchemaObject {
  type?: 'object';
  properties?: Record<string, JsonSchemaProperty>;
  required?: string[];
}
export interface JsonConfig {
  schema?: JsonSchemaObject;
  indexKeys?: string[];
}

export type FieldConfig = TextConfig | NumberConfig | BooleanConfig | DateConfig | SelectConfig | ReferenceConfig | JsonConfig;

const textConfigSchema = z
  .object({
    minLength: z.number().int().nonnegative().optional(),
    maxLength: z.number().int().positive().optional(),
    regex: z.string().optional(),
  })
  .strict();

const numberConfigSchema = z
  .object({
    min: z.number().optional(),
    max: z.number().optional(),
    precision: z.number().int().min(0).max(6).optional(),
  })
  .strict();

const booleanConfigSchema = z.object({}).strict();

const dateConfigSchema = z
  .object({
    min: z.string().optional(),
    max: z.string().optional(),
  })
  .strict();

const selectConfigSchema = z
  .object({
    options: z.array(z.string().min(1)).min(1),
    multiple: z.boolean().optional(),
  })
  .strict();

const referenceConfigSchema = z.object({}).strict();

const jsonPropertySchema: z.ZodType<JsonSchemaProperty> = z.lazy(() =>
  z.object({
    type: z.enum(['string', 'number', 'integer', 'boolean', 'object', 'array']),
    properties: z.record(z.string(), jsonPropertySchema).optional(),
    items: jsonPropertySchema.optional(),
  }),
);

const jsonConfigSchema = z
  .object({
    schema: z
      .object({
        type: z.literal('object').optional(),
        properties: z.record(z.string(), jsonPropertySchema).optional(),
        required: z.array(z.string()).optional(),
      })
      .passthrough()
      .optional(),
    indexKeys: z.array(z.string().min(1)).optional(),
  })
  .strict();

const CONFIG_SCHEMAS = {
  text: textConfigSchema,
  number: numberConfigSchema,
  boolean: booleanConfigSchema,
  date: dateConfigSchema,
  select: selectConfigSchema,
  reference: referenceConfigSchema,
  json: jsonConfigSchema,
} as const;

/** 將 config.schema（JSON Schema 子集）轉成 Zod schema；未知型別降級為 z.unknown()（不阻擋寫入） */
function jsonPropertyToZod(prop: JsonSchemaProperty): z.ZodType {
  switch (prop.type) {
    case 'string':
      return z.string();
    case 'number':
      return z.number();
    case 'integer':
      return z.number().int();
    case 'boolean':
      return z.boolean();
    case 'object':
      return prop.properties !== undefined ? jsonSchemaToZod(prop as unknown as JsonSchemaObject) : z.record(z.string(), z.unknown());
    case 'array':
      return z.array(prop.items !== undefined ? jsonPropertyToZod(prop.items) : z.unknown());
    default:
      return z.unknown();
  }
}

function jsonSchemaToZod(schema: JsonSchemaObject): z.ZodType {
  const requiredKeys = new Set(schema.required ?? []);
  const properties: Record<string, z.ZodType> = {};
  if (schema.properties !== undefined) {
    for (const [key, prop] of Object.entries(schema.properties)) {
      const base = jsonPropertyToZod(prop);
      properties[key] = requiredKeys.has(key) ? base : base.optional();
    }
  }
  // 未宣告的額外鍵保留：消息體式結構不可預測，寫入後不丟鍵
  return z.object(properties).passthrough();
}

function isDataType(value: string): value is keyof typeof CONFIG_SCHEMAS {
  return value in CONFIG_SCHEMAS;
}

export function formatZodIssues(error: z.ZodError): string {
  return error.issues
    .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`)
    .join('; ');
}

const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export function isValidIsoDate(value: string): boolean {
  if (!ISO_DATE_PATTERN.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

/** 校驗並正規化 field_definitions.config（寫入前）；未設定視為空物件 */
export function validateConfig(dataType: string, config: unknown): FieldConfig {
  if (!isDataType(dataType)) {
    throw new ValidationError('INVALID_DATA_TYPE', `未知的 data_type: ${dataType}`);
  }
  let parsed: FieldConfig;
  try {
    parsed = CONFIG_SCHEMAS[dataType].parse(config ?? {}) as FieldConfig;
  } catch (err) {
    if (err instanceof z.ZodError) {
      throw new ValidationError('INVALID_CONFIG', formatZodIssues(err));
    }
    throw err;
  }

  // 跨欄位語意檢查
  if (dataType === 'text') {
    const c = parsed as TextConfig;
    if (c.minLength !== undefined && c.maxLength !== undefined && c.minLength > c.maxLength) {
      throw new ValidationError('INVALID_CONFIG', 'text config: minLength 不能大於 maxLength');
    }
    if (c.regex !== undefined) {
      try {
        new RegExp(c.regex);
      } catch {
        throw new ValidationError('INVALID_CONFIG', 'text config: regex 不是合法的正則表達式');
      }
    }
  }
  if (dataType === 'number') {
    const c = parsed as NumberConfig;
    if (c.min !== undefined && c.max !== undefined && c.min > c.max) {
      throw new ValidationError('INVALID_CONFIG', 'number config: min 不能大於 max');
    }
  }
  if (dataType === 'date') {
    const c = parsed as DateConfig;
    if (c.min !== undefined && !isValidIsoDate(c.min)) {
      throw new ValidationError('INVALID_CONFIG', 'date config: min 必須是 YYYY-MM-DD');
    }
    if (c.max !== undefined && !isValidIsoDate(c.max)) {
      throw new ValidationError('INVALID_CONFIG', 'date config: max 必須是 YYYY-MM-DD');
    }
    if (c.min !== undefined && c.max !== undefined && c.min > c.max) {
      throw new ValidationError('INVALID_CONFIG', 'date config: min 不能大於 max');
    }
  }
  if (dataType === 'json') {
    const c = parsed as JsonConfig;
    if (c.schema !== undefined) {
      try {
        jsonSchemaToZod(c.schema); // 發布前確認 schema 可轉換
      } catch (err) {
        throw new ValidationError('INVALID_CONFIG', `json config: schema 無法轉換 — ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }
  return parsed;
}

// ─── 欄位值正規化 ─────────────────────────────────────────────────

export type NormalizedValue =
  | { kind: 'text'; text: string }
  | { kind: 'number'; number: number }
  | { kind: 'boolean'; boolean: boolean }
  | { kind: 'date'; text: string }
  | { kind: 'select'; text: string } // multiple 時存 JSON 陣列字串
  | { kind: 'reference'; referenceId: string }
  | { kind: 'json'; json: Record<string, unknown> };

/** value_number 為 DECIMAL(18,6)：整數位最多 12 位 */
const MAX_NUMBER_MAGNITUDE = 1e12;

function roundTo(value: number, precision: number): number {
  return Number(value.toFixed(precision));
}

/** 依 field.data_type + config 校驗使用者提交的值，輸出對應 value_* 欄位的正規化結果 */
export function validateValue(dataType: string, config: unknown, value: unknown): NormalizedValue {
  const cfg = validateConfig(dataType, config);

  switch (dataType) {
    case 'text': {
      if (typeof value !== 'string') {
        throw new ValidationError('INVALID_VALUE', 'text 值必須是字串');
      }
      const c = cfg as TextConfig;
      if (c.minLength !== undefined && value.length < c.minLength) {
        throw new ValidationError('INVALID_VALUE', `text 長度小於下限 ${c.minLength}`);
      }
      if (c.maxLength !== undefined && value.length > c.maxLength) {
        throw new ValidationError('INVALID_VALUE', `text 長度超過上限 ${c.maxLength}`);
      }
      if (c.regex !== undefined && !new RegExp(c.regex).test(value)) {
        throw new ValidationError('INVALID_VALUE', `text 不符合格式 ${c.regex}`);
      }
      return { kind: 'text', text: value };
    }

    case 'number': {
      const num = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : Number.NaN;
      if (!Number.isFinite(num)) {
        throw new ValidationError('INVALID_VALUE', 'number 值必須是數字');
      }
      const c = cfg as NumberConfig;
      if (Math.abs(num) >= MAX_NUMBER_MAGNITUDE) {
        throw new ValidationError('INVALID_VALUE', 'number 值超出 DECIMAL(18,6) 範圍');
      }
      if (c.min !== undefined && num < c.min) {
        throw new ValidationError('INVALID_VALUE', `number 值小於下限 ${c.min}`);
      }
      if (c.max !== undefined && num > c.max) {
        throw new ValidationError('INVALID_VALUE', `number 值超過上限 ${c.max}`);
      }
      return { kind: 'number', number: roundTo(num, c.precision ?? 6) };
    }

    case 'boolean': {
      if (typeof value !== 'boolean') {
        throw new ValidationError('INVALID_VALUE', 'boolean 值必須是布林值');
      }
      return { kind: 'boolean', boolean: value };
    }

    case 'date': {
      if (typeof value !== 'string' || !isValidIsoDate(value)) {
        throw new ValidationError('INVALID_VALUE', 'date 值必須是 YYYY-MM-DD');
      }
      const c = cfg as DateConfig;
      if (c.min !== undefined && value < c.min) {
        throw new ValidationError('INVALID_VALUE', `date 早於下限 ${c.min}`);
      }
      if (c.max !== undefined && value > c.max) {
        throw new ValidationError('INVALID_VALUE', `date 晚於上限 ${c.max}`);
      }
      return { kind: 'date', text: value };
    }

    case 'select': {
      const c = cfg as SelectConfig;
      if (c.multiple) {
        if (!Array.isArray(value) || value.length === 0 || !value.every((v) => typeof v === 'string' && c.options.includes(v))) {
          throw new ValidationError('INVALID_VALUE', `select 值必須是非空選項陣列，選項限於: ${c.options.join(', ')}`);
        }
        return { kind: 'select', text: JSON.stringify(value) };
      }
      if (typeof value !== 'string' || !c.options.includes(value)) {
        throw new ValidationError('INVALID_VALUE', `select 值必須是選項之一: ${c.options.join(', ')}`);
      }
      return { kind: 'select', text: value };
    }

    case 'reference': {
      const parsed = z.uuid().safeParse(value);
      if (!parsed.success) {
        throw new ValidationError('INVALID_VALUE', 'reference 值必須是 UUID');
      }
      return { kind: 'reference', referenceId: parsed.data };
    }

    case 'json': {
      if (value === null || typeof value !== 'object' || Array.isArray(value)) {
        throw new ValidationError('INVALID_VALUE', 'json 值必須是 JSON 物件（非陣列、非 null）');
      }
      let normalized: Record<string, unknown>;
      try {
        normalized = JSON.parse(JSON.stringify(value)) as Record<string, unknown>;
      } catch {
        throw new ValidationError('INVALID_VALUE', 'json 值必須可 JSON 序列化');
      }
      const c = cfg as JsonConfig;
      if (c.schema !== undefined) {
        const result = jsonSchemaToZod(c.schema).safeParse(normalized);
        if (!result.success) {
          throw new ValidationError('INVALID_VALUE', `json 值不符合 config.schema: ${formatZodIssues(result.error)}`);
        }
        return { kind: 'json', json: result.data as Record<string, unknown> };
      }
      return { kind: 'json', json: normalized };
    }

    default:
      // validateConfig 已擋下未知 dataType，此分支僅供 TS 窮舉與防禦
      throw new ValidationError('INVALID_DATA_TYPE', `未知的 data_type: ${dataType}`);
  }
}
