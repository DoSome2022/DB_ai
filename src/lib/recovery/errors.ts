import { z } from 'zod';
import { Prisma } from '../../generated/prisma/client.js';
import { ValidationError } from '../validation/field-config.js';

/** 業務寫入層的預期錯誤：code 直接作為恢復日誌 error_code */
export class WriteError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'WriteError';
    this.code = code;
  }
}

/** 禁止 payload 存密碼、token、密鑰明文（harness 規則），遞迴脫敏 */
const SENSITIVE_KEY_PATTERN = /password|passwd|secret|token|api[_-]?key|credential/i;

export function sanitizePayload(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sanitizePayload);
  }
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, v]) => [
        key,
        SENSITIVE_KEY_PATTERN.test(key) ? '[REDACTED]' : sanitizePayload(v),
      ]),
    );
  }
  return value;
}

/** 將任何錯誤歸一化為恢復日誌的 error_code / error_message */
export function classifyError(err: unknown): { errorCode: string; errorMessage: string } {
  if (err instanceof WriteError || err instanceof ValidationError) {
    return { errorCode: err.code, errorMessage: err.message };
  }
  if (err instanceof z.ZodError) {
    return {
      errorCode: 'VALIDATION_ERROR',
      errorMessage: err.issues.map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`).join('; '),
    };
  }
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    return { errorCode: err.code, errorMessage: err.message };
  }
  if (err instanceof Error) {
    return { errorCode: 'UNKNOWN_ERROR', errorMessage: err.message };
  }
  return { errorCode: 'UNKNOWN_ERROR', errorMessage: String(err) };
}
