import { NextResponse } from 'next/server';
import {
  parseInboundMessages,
  storeInboundMessages,
  verifySignature,
  verifyWebhookToken,
} from '../../../../lib/wa-webhook';
import { handleInboundMessage } from '../../../../lib/wa-pipeline';

// WhatsApp Cloud API Webhook（T-031）：
//   GET  — Meta 驗證：hub.mode=subscribe + hub.verify_token + echo hub.challenge
//   POST — 簽名校驗（x-hub-signature-256）→ 解析 → 入 MongoDB messages → 200 ack
// 簽名唔啱 → 401（唔處理）；處理管線（AI 路由）喺 T-032。

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(req: Request) {
  const url = new URL(req.url);
  const mode = url.searchParams.get('hub.mode');
  const token = url.searchParams.get('hub.verify_token');
  const challenge = url.searchParams.get('hub.challenge');
  if (mode === 'subscribe' && verifyWebhookToken(token)) {
    return new Response(challenge ?? '', { status: 200 });
  }
  return new Response('verification failed', { status: 403 });
}

export async function POST(req: Request) {
  const rawBody = await req.text();
  const signature = req.headers.get('x-hub-signature-256');

  if (!verifySignature(rawBody, signature)) {
    return NextResponse.json({ error: 'INVALID_SIGNATURE' }, { status: 401 });
  }

  let payload: unknown;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: 'INVALID_JSON' }, { status: 400 });
  }

  const messages = parseInboundMessages(payload);
  const stored = await storeInboundMessages(messages);
  // 管線異步執行（fire-and-forget）：立即 200 ack，AI 慢唔會觸發 Meta 重試
  for (const msg of messages) {
    void handleInboundMessage(msg).catch((err) => console.error('[wa-webhook] 管線處理失敗：', err));
  }
  // 200 ack（Meta 重試語意：2xx 即止）
  return NextResponse.json({ ok: true, stored }, { status: 200 });
}
