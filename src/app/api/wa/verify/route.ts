import { NextResponse } from 'next/server';
import { z } from 'zod';
import { hashToken, fixedWindowLimit } from '../../../../lib/redis';
import { verifyWaBinding } from '../../../../lib/wa';

// POST /api/wa/verify：核對 WhatsApp 驗證碼（T-030）。
// 限流：per-IP 10 次/10 分鐘（fail-open；驗證碼本身有重試上限 5 次）。

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const bodySchema = z.object({
  waSenderId: z.string().min(1).max(64),
  code: z.string().regex(/^\d{6}$/, '驗證碼係 6 位數字'),
});

export async function POST(req: Request) {
  const ip = (req.headers.get('x-forwarded-for') ?? '').split(',')[0]?.trim() || 'unknown';
  try {
    const limit = await fixedWindowLimit({
      ipKey: `wa:verify:rl:ip:${hashToken(ip)}`,
      globalKey: 'wa:verify:rl:global',
      ipLimit: 10,
      ipWindowSeconds: 600,
      globalLimit: 200,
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
  const result = await verifyWaBinding(parsed.data.waSenderId, parsed.data.code);
  return NextResponse.json(result, { status: result.ok ? 200 : 422 });
}
