import Link from 'next/link';
import { notFound } from 'next/navigation';
import { auth } from '../../../auth';
import { EntityEdit } from '../../components/entity-edit';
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
    <main style={{ fontFamily: 'system-ui, sans-serif', padding: '2rem' }}>
      <p>
        <Link href={entityType ? `/types/${entityType.slug}` : '/'}>← 回列表</Link>
      </p>
      <h1>實體 {id.slice(0, 8)}…{entityType ? <small>（{entityType.name}）</small> : null}</h1>
      {values.length === 0 ? <p>尚無欄位值。</p> : null}
      {canWrite ? (
        <EntityEdit entityId={id} entityTypeId={firstValue.entityTypeId} fields={values} />
      ) : (
        <pre>{JSON.stringify(values, null, 2)}</pre>
      )}
      {references.length > 0 ? (
        <>
          <h2>誰引用了我（{references.length}）</h2>
          <ul>
            {references.map((r, i) => (
              <li key={i}>
                <Link href={`/entities/${r.sourceEntityId}`}>{r.sourceEntityId.slice(0, 8)}…</Link>（欄位 {r.sourceFieldId.slice(0, 8)}…）
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </main>
  );
}
