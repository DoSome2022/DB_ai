import { handleRequest, schemaWrite } from '../../../../../lib/api/route-helpers';

// POST /api/entity-types/[id]/fields — admin：掛載欄位定義
// { name, slug, dataType, config?, isRequired?, sortOrder? }

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return handleRequest(() => schemaWrite(req, 'field_definitions', 'INSERT', { entityTypeId: id }));
}
