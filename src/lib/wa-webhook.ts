import { createHmac, timingSafeEqual } from 'node:crypto';
import { insertMessage } from './mongo';
import { recordEvent } from './observability';

// WhatsApp Cloud API Webhook（T-031，docs/WHATSAPP.md）：
//   - GET：Meta 驗證（hub.mode/hub.verify_token/hub.challenge）
//   - POST：x-hub-signature-256（SHA-256 HMAC）簽名校驗 → 訊息入 MongoDB messages
// 簽名校驗喺入口（harness 規則）；WHATSAPP_APP_SECRET 未設（dev）→ 顯式跳過並 warn
// （正式環境必須設定，見 DEBUG_LOG）。

export interface InboundMessage {
  waSenderId: string;
  waMessageId: string;
  /** 任意結構（text/image/…），直接存 content */
  content: unknown;
}

/** 驗證 x-hub-signature-256；secret 未設 → dev 模式回 true（warn 一次） */
let warnedNoSecret = false;

export function verifySignature(rawBody: string, header: string | null): boolean {
  const secret = process.env.WHATSAPP_APP_SECRET;
  if (!secret) {
    if (!warnedNoSecret) {
      console.warn('[wa-webhook] WHATSAPP_APP_SECRET 未設：簽名校驗跳過（僅限 dev，正式必須設定）');
      warnedNoSecret = true;
    }
    return true;
  }
  if (!header) return false;
  const expected = header.replace(/^sha256=/, '');
  const actual = createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex');
  const a = Buffer.from(actual);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** GET 驗證：token 比對（timing-safe） */
export function verifyWebhookToken(token: string | null): boolean {
  const expected = process.env.WHATSAPP_VERIFY_TOKEN;
  if (!expected || !token) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * 解析 Meta webhook payload（entry[].changes[].value.messages[]）。
 * 只處理 messages 事件；其餘（statuses 等）忽略。
 */
export function parseInboundMessages(payload: unknown): InboundMessage[] {
  const body = payload as {
    entry?: Array<{
      changes?: Array<{
        value?: {
          messages?: Array<{
            id?: string;
            from?: string;
            [key: string]: unknown;
          }>;
        };
      }>;
    }>;
  };
  const out: InboundMessage[] = [];
  for (const entry of body.entry ?? []) {
    for (const change of entry.changes ?? []) {
      for (const msg of change.value?.messages ?? []) {
        if (msg.from && msg.id) {
          const { id, from, ...content } = msg;
          out.push({ waSenderId: from, waMessageId: id, content });
        }
      }
    }
  }
  return out;
}

/** 訊息入 MongoDB messages（1:1 線程：conversationId = sender id；唔走恢復日誌） */
export async function storeInboundMessages(messages: InboundMessage[]): Promise<number> {
  let stored = 0;
  for (const m of messages) {
    const id = await insertMessage({
      conversationId: m.waSenderId,
      waSenderId: m.waSenderId,
      direction: 'inbound',
      content: m.content,
      metadata: { waMessageId: m.waMessageId },
    });
    if (id) stored += 1;
  }
  return stored;
}
