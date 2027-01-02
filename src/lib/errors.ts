// 錯誤碼體系（T-039，docs/ERROR_LOG.md）：
//   AI_（timeout/provider/quota/validation + 降級停機）、WA_（verify/webhook/media/sender）、
//   OSS_（upload/type/size/encrypt）、AUTH_（401/403/token）
// 所有對外錯誤回應統一用呢啲碼（詳情入 message/審計）。

export const ERROR_CODES = {
  AI: {
    TIMEOUT: 'AI_TIMEOUT',
    PROVIDER: 'AI_PROVIDER_ERROR',
    QUOTA: 'AI_QUOTA_EXCEEDED',
    VALIDATION: 'AI_VALIDATION',
    LOCAL_DOWN: 'AI_LOCAL_DOWN',
    CLOUD_DOWN: 'AI_CLOUD_DOWN',
    ALL_DOWN: 'AI_ALL_DOWN',
    DEGRADED: 'AI_DEGRADED',
  },
  WA: {
    VERIFY: 'WA_VERIFY_ERROR',
    WEBHOOK: 'WA_WEBHOOK_ERROR',
    MEDIA: 'WA_MEDIA_ERROR',
    SENDER: 'WA_SENDER_ERROR',
  },
  OSS: {
    UPLOAD: 'OSS_UPLOAD_ERROR',
    TYPE: 'OSS_TYPE_ERROR',
    SIZE: 'OSS_SIZE_ERROR',
    ENCRYPT: 'OSS_ENCRYPT_ERROR',
  },
  AUTH: {
    UNAUTHORIZED: 'AUTH_401',
    FORBIDDEN: 'AUTH_403',
    TOKEN: 'AUTH_TOKEN_ERROR',
  },
} as const;

type ValueOf<T> = T extends unknown ? T[keyof T] : never; // 分發版：union 逐項取
export type ErrorCode = ValueOf<ValueOf<typeof ERROR_CODES>>;

/** 帶錯誤碼嘅錯誤（route 層 catch 後回 code） */
export class CodedError extends Error {
  readonly code: ErrorCode;
  constructor(code: ErrorCode, message: string) {
    super(message);
    this.name = 'CodedError';
    this.code = code;
  }
}

/** 依現有 AiProviderError/其他錯誤分類出碼（route catch 用） */
export function classifyErrorCode(error: unknown): ErrorCode {
  if (error instanceof CodedError) return error.code;
  const name = error instanceof Error ? error.name : '';
  const message = error instanceof Error ? error.message : String(error);
  if (name === 'AiProviderError') {
    if (/timeout/i.test(message)) return ERROR_CODES.AI.TIMEOUT;
    return ERROR_CODES.AI.PROVIDER;
  }
  if (/timeout/i.test(message)) return ERROR_CODES.AI.TIMEOUT;
  return ERROR_CODES.AI.PROVIDER;
}
