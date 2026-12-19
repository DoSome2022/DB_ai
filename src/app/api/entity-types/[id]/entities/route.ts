import { NextResponse } from 'next/server';
import { AuthError, requireUser } from '../../../../../lib/auth-guard';
import { prisma } from '../../../../../lib/db';
import { filterEntitiesByFieldValues, listEntitiesByType } from '../../../../../lib/field-values/read';
import { ValidationError } from '../../../../../lib/validation/field-config';

// GET /api/entity-types/[id]/entities?limit=&offset=&filterFieldSlug=&filterOp=&filterValue=
// 列出實體（依 entity_type_id distinct）；選填依欄位值篩選

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireUser();
    const { id } = await params;
    const entityType = await prisma.entityType.findUnique({ where: { id } });
    if (!entityType) {
      return NextResponse.json({ error: 'ENTITY_TYPE_NOT_FOUND' }, { status: 404 });
    }

    const url = new URL(req.url);
    const limit = Math.min(Number(url.searchParams.get('limit') ?? 20), 100);
    const offset = Math.max(Number(url.searchParams.get('offset') ?? 0), 0);

    const filterSlug = url.searchParams.get('filterFieldSlug');
    const filterOp = url.searchParams.get('filterOp');
    const filterValue = url.searchParams.get('filterValue');
    if (filterSlug && filterOp && filterValue !== null) {
      const field = await prisma.fieldDefinition.findUnique({
        where: { entityTypeId_slug: { entityTypeId: entityType.id, slug: filterSlug } },
      });
      if (!field) {
        return NextResponse.json({ error: 'FIELD_NOT_FOUND' }, { status: 404 });
      }
      const matched = await filterEntitiesByFieldValues(entityType.id, [
        { fieldId: field.id, op: filterOp as 'eq' | 'gt' | 'gte' | 'lt' | 'lte' | 'contains', value: coerceValue(filterValue) },
      ]);
      return NextResponse.json({ entityIds: matched.map((m) => m.entityId), total: matched.length });
    }

    const page = await listEntitiesByType(entityType.id, limit, offset);
    return NextResponse.json(page);
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    if (err instanceof ValidationError) {
      return NextResponse.json({ error: err.code, message: err.message }, { status: 422 });
    }
    console.error('GET /api/entity-types/[id]/entities 失敗：', err);
    return NextResponse.json({ error: 'INTERNAL_ERROR' }, { status: 500 });
  }
}

function coerceValue(raw: string): string | number | boolean {
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  const num = Number(raw);
  return raw.trim() !== '' && Number.isFinite(num) ? num : raw;
}
