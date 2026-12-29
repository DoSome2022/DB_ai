import Link from 'next/link';
import { notFound } from 'next/navigation';
import { auth } from '../../../auth';
import { NewEntityForm } from '../../components/new-entity-form';
import { SiteHeader } from '../../components/site-header';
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
    <>
      <SiteHeader user={session.user} />
      <main className="page-shell">
        <p className="crumb">
          <Link href="/">← 回列表</Link>
        </p>
        <header className="page-head">
          <h1 className="page-title glow-text">
            {entityType.name} <small className="title-tag">({entityType.slug})</small>
          </h1>
        </header>
        <section className="section">
          <h2 className="section-label">實體（{page.total}）</h2>
          <ul className="panel entity-list">
            {page.entityIds.map((id) => (
              <li key={id} className="entity-row">
                <Link href={`/entities/${id}`} className="entity-link">
                  <span className="entity-link__name">{previews.get(id) ?? id}</span>
                  <span className="entity-link__chevron" aria-hidden="true">→</span>
                </Link>
              </li>
            ))}
          </ul>
          {page.entityIds.length === 0 ? <p className="empty-state">尚無實體。</p> : null}
        </section>
        <section className="section">
          <NewEntityForm entityTypeId={entityType.id} fields={fields} />
        </section>
      </main>
    </>
  );
}
