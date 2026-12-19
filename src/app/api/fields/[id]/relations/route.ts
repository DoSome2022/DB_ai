import { handleRequest, schemaWrite } from '../../../../../lib/api/route-helpers';

// POST /api/fields/[id]/relations — admin：為 reference 欄位建立關聯
// { targetEntityTypeId, targetFieldId?, relationType, onDelete }

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return handleRequest(() => schemaWrite(req, 'field_relations', 'INSERT', { sourceFieldId: id }));
}
