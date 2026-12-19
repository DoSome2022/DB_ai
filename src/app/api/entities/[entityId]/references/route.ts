import { NextResponse } from 'next/server';
import { AuthError, requireUser } from '../../../../../lib/auth-guard';
import { listReferencedBy } from '../../../../../lib/field-values/read';

// GET /api/entities/[entityId]/references — 反向查找「誰引用了我」（relation_index）

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(_req: Request, { params }: { params: Promise<{ entityId: string }> }) {
  try {
    await requireUser();
    const { entityId } = await params;
    const references = await listReferencedBy(entityId);
    return NextResponse.json({ entityId, references });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error('GET /api/entities/[entityId]/references 失敗：', err);
    return NextResponse.json({ error: 'INTERNAL_ERROR' }, { status: 500 });
  }
}
