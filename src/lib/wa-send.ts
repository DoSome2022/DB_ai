import { insertMessage, listMessages } from './mongo';
import { recordEvent } from './observability';

// WhatsApp 回覆發送（T-032/T-034）：
//   生產 → Cloud API（graph.facebook.com /messages，WHATSAPP_TOKEN）；
//   dev（token/phone_number_id 未設）→ mock：log + 只入 MongoDB outbound。
// 24h 客服窗口（WHATSAPP.md）：窗口 = 最近 inbound 後 24 小時；
//   窗口內自由文字；窗口外 → 唔發自由文字（需模板，記 blocked 訊息，見 T-034）。

export const WA_SERVICE_WINDOW_MS = 24 * 60 * 60 * 1000;

export type SendResult =
  | { ok: true }
  | { ok: false; reason: 'OUTSIDE_WINDOW' | 'PROVIDER_ERROR' };

/** 查最近 inbound 時間；冇 inbound → 冇窗口 */
async function lastInboundAt(waSenderId: string): Promise<Date | null> {
  const msgs = await listMessages(waSenderId, 50);
  if (!msgs) return null;
  for (const m of msgs) {
    const row = m as { direction?: string; timestamp?: Date };
    if (row.direction === 'inbound' && row.timestamp) return row.timestamp;
  }
  return null;
}

export async function sendWaMessage(
  waSenderId: string,
  text: string,
  opts: { aiRole?: string } = {},
): Promise<SendResult> {
  // 24h 窗口檢查：窗口外唔發自由文字（模板機制待接，WHATSAPP.md）
  const inboundAt = await lastInboundAt(waSenderId);
  const inWindow = inboundAt !== null && Date.now() - inboundAt.getTime() <= WA_SERVICE_WINDOW_MS;
  if (!inWindow) {
    console.warn(`[wa-send] ${waSenderId} 超過 24h 客服窗口：唔發自由文字（需模板，未接線）`);
    await insertMessage({
      conversationId: waSenderId,
      waSenderId,
      aiRole: opts.aiRole ?? null,
      direction: 'outbound',
      content: { type: 'text', text: { body: text } },
      status: 'failed',
      metadata: { blockedReason: 'OUTSIDE_WINDOW', needsTemplate: true },
    });
    return { ok: false, reason: 'OUTSIDE_WINDOW' };
  }

  const token = process.env.WHATSAPP_TOKEN;
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;

  let sent = false;
  if (token && phoneNumberId) {
    try {
      const res = await fetch(`https://graph.facebook.com/v21.0/${phoneNumberId}/messages`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          to: waSenderId,
          type: 'text',
          text: { body: text },
        }),
      });
      sent = res.ok;
      if (!res.ok) {
        console.error('[wa-send] Cloud API 發送失敗：', res.status, (await res.text().catch(() => '')).slice(0, 300));
        recordEvent('wa.send_failed', { waSenderId, status: res.status });
      }
    } catch (err) {
      console.error('[wa-send] Cloud API 連線失敗：', err);
    }
  } else {
    // dev mock：log 代替實際發送
    console.log(`[wa-send] [DEV MOCK] → ${waSenderId}: ${text.slice(0, 120)}`);
    sent = true;
  }

  // 出站訊息入 MongoDB（高寫入 insertOne，唔走恢復日誌）
  await insertMessage({
    conversationId: waSenderId,
    waSenderId,
    aiRole: opts.aiRole ?? null,
    direction: 'outbound',
    content: { type: 'text', text: { body: text } },
    status: sent ? 'sent' : 'failed',
    metadata: sent ? undefined : { blockedReason: 'PROVIDER_ERROR' },
  });
  return sent ? { ok: true } : { ok: false, reason: 'PROVIDER_ERROR' };
}
