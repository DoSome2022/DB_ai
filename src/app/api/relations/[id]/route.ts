import { handleRequest, schemaWrite } from '../../../../lib/api/route-helpers';

// PATCH /api/relations/[id] — admin：更新 { relationType?, onDelete? }
// DELETE /api/relations/[id] — admin：刪除（仍有引用索引時 422）

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return handleRequest(() => schemaWrite(req, 'field_relations', 'UPDATE', { id }));
}

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return handleRequest(() => schemaWrite(req, 'field_relations', 'DELETE', { id }));
}
