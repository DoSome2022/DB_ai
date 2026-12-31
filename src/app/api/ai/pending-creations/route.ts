import { NextResponse } from 'next/server';
import { z } from 'zod';
import { AuthError, requireRole, requireUser } from '../../../../lib/auth-guard';
import { confirmPendingCreations, dismissPendingCreations, listPendingCreations } from '../../../../lib/documents/pending';

// /api/ai/pending-creations（T-027）：待建項目草稿嘅確認/略過（admin/editor）。
// 前端彈窗列出待建項目，用戶確認後先建立（人工確認後寫）。

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const bodySchema = z.object({
  action: z.enum(['list', 'confirm', 'dismiss']),
  ids: z.array(z.string()).max(50).optional(),
});

export async function POST(req: Request) {
  try {
    const user = await requireUser();
    requireRole(user, ['admin', 'editor']);

    const parsed = bodySchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ error: 'INVALID_PAYLOAD' }, { status: 400 });
    }

    if (parsed.data.action === 'list') {
      const items = await listPendingCreations();
      return NextResponse.json({ items }, { status: 200 });
    }
    if (parsed.data.action === 'dismiss') {
      await dismissPendingCreations(parsed.data.ids ?? []);
      return NextResponse.json({ ok: true }, { status: 200 });
    }
    // confirm：建立類型 + 樣本實體（行恢復路徑）
    const result = await confirmPendingCreations(parsed.data.ids ?? [], user.id);
    return NextResponse.json(result, { status: 200 });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error('[ai/pending-creations] 未預期錯誤:', err);
    return NextResponse.json({ error: 'INTERNAL' }, { status: 500 });
  }
}
