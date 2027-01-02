import { createHash, randomInt } from 'node:crypto';
import { prisma } from './db';

// WhatsApp 入場驗證（T-030，docs/WHATSAPP.md 會所式）：
//   用戶向商用號發「暗語 + 帳號」→ 系統發 SMS 驗證碼（唔用 WhatsApp 模板）
//   → 用戶喺 WhatsApp 輸入 → 核對成功建 wa_bindings 映射 → 啟用 AI
// 規則：
//   - 驗證碼只存 sha256 hash（禁止明文落庫）；TTL + 重試上限為應用層設計
//   - 未驗證號碼：忽略或回「請先驗證」，唔啟用 AI
//   - 帳號 = 平台 user email（必須存在 + isActive）

export const WA_CODE_TTL_MS = 10 * 60 * 1000; // 10 分鐘
export const WA_MAX_ATTEMPTS = 5;

export type WaRequestResult =
  | { ok: true; devCode?: string }
  | { ok: false; reason: 'INVALID_PHRASE' | 'USER_NOT_FOUND' | 'ALREADY_VERIFIED' };

export type WaVerifyResult =
  | { ok: true; userId: string }
  | { ok: false; reason: 'NO_PENDING' | 'CODE_EXPIRED' | 'CODE_INVALID' | 'TOO_MANY_ATTEMPTS' | 'USER_MISSING' };

function hashCode(code: string): string {
  return createHash('sha256').update(code).digest('hex');
}

function randomCode(): string {
  return String(randomInt(100000, 999999));
}

/** 發送 SMS（dev：mock 印 log + 回傳 code；生產接 SMS_PROVIDER） */
function sendSms(waSenderId: string, code: string): void {
  if (process.env.NODE_ENV === 'production') {
    // TODO(T-030 prod)：接 SMS_PROVIDER_KEY 嘅真實 provider
    console.warn('[wa] 生產 SMS provider 未接線（SMS_PROVIDER_KEY），驗證碼未實際送出');
    return;
  }
  console.log(`[wa] [DEV MOCK SMS] → ${waSenderId} 驗證碼：${code}`);
}

/**
 * 申請驗證：message 格式「<暗語> <email>」。
 * 暗語核對（env WA_ENTRY_PHRASE）；通過 → 生成 6 位驗證碼 → 存 hash + TTL → 發 SMS。
 */
export async function requestWaVerification(waSenderId: string, message: string): Promise<WaRequestResult> {
  const phrase = process.env.WA_ENTRY_PHRASE;
  const parts = message.trim().split(/\s+/);
  const givenPhrase = parts[0] ?? '';
  const email = (parts[1] ?? '').toLowerCase();

  if (!phrase || givenPhrase !== phrase) {
    return { ok: false, reason: 'INVALID_PHRASE' };
  }
  const user = await prisma.user.findFirst({ where: { email, isActive: true } });
  if (!user) {
    return { ok: false, reason: 'USER_NOT_FOUND' };
  }
  const existing = await prisma.waBinding.findUnique({ where: { waSenderId } });
  if (existing?.status === 'verified') {
    return { ok: false, reason: 'ALREADY_VERIFIED' };
  }

  const code = randomCode();
  await prisma.waBinding.upsert({
    where: { waSenderId },
    update: {
      userId: user.id,
      status: 'pending',
      verificationCodeHash: hashCode(code),
      codeExpiresAt: new Date(Date.now() + WA_CODE_TTL_MS),
      attemptCount: 0,
      verifiedAt: null,
    },
    create: {
      waSenderId,
      userId: user.id,
      verificationCodeHash: hashCode(code),
      codeExpiresAt: new Date(Date.now() + WA_CODE_TTL_MS),
    },
  });
  sendSms(waSenderId, code);

  // dev 回傳驗證碼（mock SMS；生產回 ok 不帶 devCode）
  return process.env.NODE_ENV === 'production' ? { ok: true } : { ok: true, devCode: code };
}

/** 核對驗證碼：成功 → verified + userId；失敗 → attemptCount++（上限 5） */
export async function verifyWaBinding(waSenderId: string, code: string): Promise<WaVerifyResult> {
  const binding = await prisma.waBinding.findUnique({ where: { waSenderId } });
  if (!binding || binding.status !== 'pending') {
    return { ok: false, reason: 'NO_PENDING' };
  }
  if (binding.attemptCount >= WA_MAX_ATTEMPTS) {
    return { ok: false, reason: 'TOO_MANY_ATTEMPTS' };
  }
  const expired = !binding.codeExpiresAt || binding.codeExpiresAt.getTime() < Date.now();
  const match = binding.verificationCodeHash === hashCode(code);
  if (expired || !match) {
    await prisma.waBinding.update({
      where: { waSenderId },
      data: { attemptCount: { increment: 1 } },
    });
    return { ok: false, reason: expired ? 'CODE_EXPIRED' : 'CODE_INVALID' };
  }
  if (!binding.userId) {
    return { ok: false, reason: 'USER_MISSING' };
  }
  await prisma.waBinding.update({
    where: { waSenderId },
    data: { status: 'verified', verifiedAt: new Date(), attemptCount: 0, verificationCodeHash: null, codeExpiresAt: null },
  });
  return { ok: true, userId: binding.userId };
}

/** 多用戶隔離查詢（T-033 用）：sender → userId；未驗證回 null */
export async function resolveWaUser(waSenderId: string): Promise<string | null> {
  const binding = await prisma.waBinding.findUnique({ where: { waSenderId } });
  if (!binding || binding.status !== 'verified' || !binding.userId) return null;
  return binding.userId;
}
