import { handleRequest, schemaWrite } from '../../../../lib/api/route-helpers';

// PATCH /api/entity-types/[id] — admin：改名 { name }
// DELETE /api/entity-types/[id] — admin：刪除（仍有欄位定義時 422）

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return handleRequest(() => schemaWrite(req, 'entity_types', 'UPDATE', { id }));
}

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return handleRequest(() => schemaWrite(req, 'entity_types', 'DELETE', { id }));
}
