import { handleRequest, schemaWrite } from '../../../lib/api/route-helpers';

// POST /api/entity-types — admin：建立實體類型 { name, slug }

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(req: Request) {
  return handleRequest(() => schemaWrite(req, 'entity_types', 'INSERT'));
}
