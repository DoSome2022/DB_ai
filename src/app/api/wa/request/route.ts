import { NextResponse } from 'next/server';
import { z } from 'zod';
import { hashToken, fixedWindowLimit } from '../../../../lib/redis';
import { requestWaVerification } from '../../../../lib/wa';

// POST /api/wa/request：申請 WhatsApp 驗證（T-030）。
// 由 Webhook 處理管線（T-031/T-032）呼叫；暫時獨立成 route 供 dev 測試。
// 限流：per-IP 5 次/10 分鐘（fail-open）。

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const bodySchema = z.object({
  waSenderId: z.string().min(1).max(64),
  message: z.string().min(1).max(500),
});

export async function POST(req: Request) {
  const ip = (req.headers.get('x-forwarded-for') ?? '').split(',')[0]?.trim() || 'unknown';
  try {
    const limit = await fixedWindowLimit({
      ipKey: `wa:request:rl:ip:${hashToken(ip)}`,
      globalKey: 'wa:request:rl:global',
      ipLimit: 5,
      ipWindowSeconds: 600,
      globalLimit: 100,
      globalWindowSeconds: 3600,
    });
    if (limit !== null && !limit.allowed) {
      return NextResponse.json({ error: 'RATE_LIMITED' }, { status: 429 });
    }
  } catch {
    // fail-open
  }

  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: 'INVALID_PAYLOAD' }, { status: 400 });
  }
  const result = await requestWaVerification(parsed.data.waSenderId, parsed.data.message);
  return NextResponse.json(result, { status: result.ok ? 200 : 422 });
}
