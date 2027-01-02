import { chatWithEntities } from './ai/chat';
import { requestWaVerification, resolveWaUser, verifyWaBinding } from './wa';
import { sendWaMessage } from './wa-send';
import type { InboundMessage } from './wa-webhook';

// 訊息處理管線（T-032）：
//   inbound → 未驗證？（暗語入場 / 驗證碼 / 請先驗證）→ 已驗證 → AI 對話（RAG）→ 回覆
// 管線喺 webhook ack 之後異步執行（fire-and-forget），Meta 唔會因 AI 慢而重試。

/** 提取文字（Meta 格式 content.type === 'text' → text.body） */
export function extractText(content: unknown): string | null {
  if (typeof content !== 'object' || content === null) return null;
  const c = content as { type?: string; text?: { body?: string } };
  if (c.type === 'text' && typeof c.text?.body === 'string') {
    return c.text.body;
  }
  return null;
}

function isSixDigitCode(text: string): boolean {
  return /^\d{6}$/.test(text.trim());
}

export async function handleInboundMessage(msg: InboundMessage): Promise<void> {
  const text = extractText(msg.content) ?? '';
  const sender = msg.waSenderId;

  const user = await resolveWaUser(sender);
  if (!user) {
    // —— 未驗證流程（WHATSAPP.md：忽略或回「請先驗證」）——
    const trimmed = text.trim();
    // 1. 暗語入場：「<暗語> <email>」
    if (trimmed.split(/\s+/).length >= 2 && trimmed.split(/\s+/)[0] === process.env.WA_ENTRY_PHRASE) {
      const result = await requestWaVerification(sender, trimmed);
      if (result.ok) {
        await sendWaMessage(sender, `驗證碼已發送到你嘅 SMS（10 分鐘有效）。請喺呢度回覆 6 位驗證碼。`);
      } else if (result.reason === 'USER_NOT_FOUND') {
        await sendWaMessage(sender, '搵唔到呢個帳號，請確認 email 正確。');
      } else if (result.reason === 'ALREADY_VERIFIED') {
        await sendWaMessage(sender, '呢個號碼已經驗證咗，可以直接使用。');
      } else {
        await sendWaMessage(sender, '暗語唔啱，請確認後再試。');
      }
      return;
    }
    // 2. 6 位驗證碼
    if (isSixDigitCode(trimmed)) {
      const result = await verifyWaBinding(sender, trimmed);
      if (result.ok) {
        await sendWaMessage(sender, '✅ 驗證成功！AI 助手已啟用，有咩可以幫到你？');
      } else if (result.reason === 'CODE_EXPIRED') {
        await sendWaMessage(sender, '驗證碼已過期，請重新申請（發「<暗語> <email>」）。');
      } else if (result.reason === 'TOO_MANY_ATTEMPTS') {
        await sendWaMessage(sender, '錯誤次數過多，請 10 分鐘後重新申請。');
      } else {
        await sendWaMessage(sender, '驗證碼唔啱，請再試。');
      }
      return;
    }
    // 3. 其他：請先驗證
    await sendWaMessage(sender, '呢個號碼未驗證。請發「<暗語> <email>」申請驗證。');
    return;
  }

  // —— 已驗證流程：AI 對話（RAG：自動檢索實體 + 文件，T-017/T-023）——
  try {
    const result = await chatWithEntities({ userMessage: text });
    await sendWaMessage(sender, result.reply, { aiRole: 'conversational' });
  } catch (err) {
    console.error('[wa-pipeline] AI 處理失敗：', err);
    await sendWaMessage(sender, '系統忙碌，請稍後再試。');
  }
}
