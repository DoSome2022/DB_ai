import { handleRequest, schemaWrite } from '../../../../lib/api/route-helpers';

// PATCH /api/fields/[id] — admin：更新 { name?, config?, isRequired?, sortOrder? }（config 重新校驗）
// DELETE /api/fields/[id] — admin：刪除（仍有欄位值或關聯時 422）

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return handleRequest(() => schemaWrite(req, 'field_definitions', 'UPDATE', { id }));
}

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return handleRequest(() => schemaWrite(req, 'field_definitions', 'DELETE', { id }));
}
