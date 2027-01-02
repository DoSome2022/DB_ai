// 領域常數：與 CLAUDE.md schema 設計對應（DB 以 text 儲存，應用層以常數收斂取值）

export const DATA_TYPES = ['text', 'number', 'boolean', 'date', 'reference', 'select', 'json'] as const;
export type DataType = (typeof DATA_TYPES)[number];

export const RELATION_TYPES = ['one_to_one', 'one_to_many', 'many_to_many'] as const;
export type RelationType = (typeof RELATION_TYPES)[number];

export const ON_DELETE_BEHAVIORS = ['restrict', 'cascade', 'set_null'] as const;
export type OnDeleteBehavior = (typeof ON_DELETE_BEHAVIORS)[number];

export const WRITE_ACTIONS = ['INSERT', 'UPDATE', 'DELETE'] as const;
export type WriteAction = (typeof WRITE_ACTIONS)[number];

export const LOG_STATUSES = ['pending', 'succeeded', 'failed', 'recovered'] as const;
export type LogStatus = (typeof LOG_STATUSES)[number];

export const ACTOR_TYPES = ['user', 'system', 'api_key', 'ai'] as const; // ai：AI extractor 產出嘅寫入（docs/AI.md）
export type ActorType = (typeof ACTOR_TYPES)[number];

export const ROLES = ['admin', 'editor', 'viewer'] as const;
export type Role = (typeof ROLES)[number];

// ─── 寫入恢復機制參數 ────────────────────────────────────────────

/** 重放次數上限，超過轉人工處理 */
export const MAX_REPLAY_RETRY = 3;

/** pending 超過此時長視為「步驟 1 與 2 之間崩潰」，轉 failed 待重放 */
export const PENDING_TIMEOUT_MS = 10 * 60 * 1000;

/** 已接入寫入恢復的表名（恢復日誌 table_name） */
export const TABLE_FIELD_VALUES = 'field_values';
export const TABLE_ENTITY = 'entity';
export const TABLE_ENTITY_TYPES = 'entity_types';
export const TABLE_FIELD_DEFINITIONS = 'field_definitions';
export const TABLE_FIELD_RELATIONS = 'field_relations';
export const TABLE_DOCUMENTS = 'documents';
export const TABLE_DOCUMENT_ENTITIES = 'document_entities';
export const TABLE_DOCUMENT_RECORDS = 'document_records';
export const TABLE_MEDIA_ASSETS = 'media_assets';
