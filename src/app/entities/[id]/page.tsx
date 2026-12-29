import Link from 'next/link';
import { notFound } from 'next/navigation';
import { auth } from '../../../auth';
import { EntityEdit } from '../../components/entity-edit';
import { SiteHeader } from '../../components/site-header';
import { prisma } from '../../../lib/db';
import { getEntityValues, listReferencedBy } from '../../../lib/field-values/read';

export const dynamic = 'force-dynamic';

export default async function EntityPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user) return null;

  const { id } = await params;
  const [values, firstValue, references] = await Promise.all([
    getEntityValues(id),
    prisma.fieldValue.findFirst({ where: { entityId: id }, select: { entityTypeId: true } }),
    listReferencedBy(id),
  ]);
  if (!firstValue) notFound();

  const entityType = await prisma.entityType.findUnique({ where: { id: firstValue.entityTypeId } });

  const canWrite = session.user.role === 'admin' || session.user.role === 'editor';

  return (
    <>
      <SiteHeader user={session.user} />
      <main className="page-shell">
        <p className="crumb">
          <Link href={entityType ? `/types/${entityType.slug}` : '/'}>← 回列表</Link>
        </p>
        <header className="page-head">
          <h1 className="page-title glow-text">
            實體 <span className="title-id">{id.slice(0, 8)}…</span>
            {entityType ? <small className="title-tag">（{entityType.name}）</small> : null}
          </h1>
        </header>
        {values.length === 0 ? <p className="empty-state">尚無欄位值。</p> : null}
        {canWrite ? (
          <section className="section">
            <EntityEdit entityId={id} entityTypeId={firstValue.entityTypeId} fields={values} />
          </section>
        ) : (
          <section className="section">
            <pre className="code-block">{JSON.stringify(values, null, 2)}</pre>
          </section>
        )}
        {references.length > 0 ? (
          <section className="section">
            <h2 className="section-label">誰引用了我（{references.length}）</h2>
            <ul className="panel entity-list">
              {references.map((r, i) => (
                <li key={i} className="entity-row">
                  <Link href={`/entities/${r.sourceEntityId}`} className="entity-link">
                    <span className="mono">{r.sourceEntityId.slice(0, 8)}…</span>
                    <span className="ref-list__field">欄位 <span className="mono">{r.sourceFieldId.slice(0, 8)}…</span></span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </main>
    </>
  );
}
