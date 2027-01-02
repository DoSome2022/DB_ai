import { insertMessage } from './mongo';

// WhatsApp 回覆發送（T-032）：
//   生產 → Cloud API（graph.facebook.com /messages，WHATSAPP_TOKEN）；
//   dev（token/phone_number_id 未設）→ mock：log + 只入 MongoDB outbound。
// 回覆都入 MongoDB messages（outbound、ai_role 標記）。

export async function sendWaMessage(
  waSenderId: string,
  text: string,
  opts: { aiRole?: string } = {},
): Promise<boolean> {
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
  });
  return sent;
}
