import Link from 'next/link';
import { notFound } from 'next/navigation';
import { auth } from '../../../auth';
import { NewEntityForm } from '../../components/new-entity-form';
import { prisma } from '../../../lib/db';
import { getEntityValues, listEntitiesByType } from '../../../lib/field-values/read';

export const dynamic = 'force-dynamic';

export default async function EntityTypePage({ params }: { params: Promise<{ slug: string }> }) {
  const session = await auth();
  if (!session?.user) return null; // 未登入時由各 API 回 401；此處僅隱藏內容

  const { slug } = await params;
  const entityType = await prisma.entityType.findUnique({ where: { slug } });
  if (!entityType) notFound();

  const fields = await prisma.fieldDefinition.findMany({
    where: { entityTypeId: entityType.id },
    orderBy: { sortOrder: 'asc' },
    select: { id: true, name: true, slug: true, dataType: true, isRequired: true, sortOrder: true },
  });
  const page = await listEntitiesByType(entityType.id, 50, 0);

  const previews = new Map<string, string>();
  if (page.entityIds.length > 0) {
    const rows = await prisma.fieldValue.findMany({
      where: { entityId: { in: page.entityIds } },
      select: { entityId: true, valueText: true, field: { select: { slug: true } } },
    });
    for (const row of rows) {
      if (row.field.slug === 'name') previews.set(row.entityId, row.valueText ?? '(無名稱)');
    }
  }

  return (
    <main style={{ fontFamily: 'system-ui, sans-serif', padding: '2rem' }}>
      <p>
        <Link href="/">← 回列表</Link>
      </p>
      <h1>
        {entityType.name} <small>({entityType.slug})</small>
      </h1>
      <h2>實體（{page.total}）</h2>
      <ul>
        {page.entityIds.map((id) => (
          <li key={id}>
            <Link href={`/entities/${id}`}>{previews.get(id) ?? id}</Link>
          </li>
        ))}
      </ul>
      {page.entityIds.length === 0 ? <p>尚無實體。</p> : null}
      <NewEntityForm entityTypeId={entityType.id} fields={fields} />
    </main>
  );
}
