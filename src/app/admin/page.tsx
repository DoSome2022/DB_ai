import Link from 'next/link';
import { redirect } from 'next/navigation';
import { auth } from '../../auth';
import {
  CreateEntityTypeForm,
  CreateFieldForm,
  CreateRelationForm,
  EntityTypeActions,
  FieldActions,
  RelationActions,
} from '../components/admin-forms';
import { RecoveryLogList } from '../components/recovery-log-list';
import { prisma } from '../../lib/db';

export const dynamic = 'force-dynamic';

export default async function AdminPage() {
  const session = await auth();
  if (!session?.user) redirect('/login');
  if (session.user.role !== 'admin') redirect('/');

  const [entityTypes, fields, relations, logs] = await Promise.all([
    prisma.entityType.findMany({ orderBy: { createdAt: 'asc' } }),
    prisma.fieldDefinition.findMany({ orderBy: { sortOrder: 'asc' } }),
    prisma.fieldRelation.findMany(),
    prisma.writeRecoveryLog.findMany({ orderBy: { createdAt: 'desc' }, take: 50 }),
  ]);
  const totalLogs = await prisma.writeRecoveryLog.count();

  const typeName = (id: string) => entityTypes.find((t) => t.id === id)?.name ?? id.slice(0, 8);

  return (
    <main style={{ fontFamily: 'system-ui, sans-serif', padding: '2rem' }}>
      <p>
        <Link href="/">← 回首頁</Link>
      </p>
      <h1>管理</h1>

      <h2>實體類型</h2>
      <CreateEntityTypeForm />
      <ul>
        {entityTypes.map((t) => (
          <li key={t.id}>
            {t.name}（{t.slug}）<EntityTypeActions id={t.id} />
            <div style={{ margin: '0.3rem 0 0.6rem 1rem' }}>
              {fields
                .filter((f) => f.entityTypeId === t.id)
                .map((f) => (
                  <div key={f.id}>
                    <b>{f.name}</b>（{f.slug}）— {f.dataType}
                    {f.isRequired ? '，必填' : ''} <FieldActions id={f.id} />
                    {f.dataType === 'reference' ? (
                      <div style={{ marginLeft: '1rem' }}>
                        關聯：
                        {relations
                          .filter((r) => r.sourceFieldId === f.id)
                          .map((r) => (
                            <span key={r.id} style={{ marginRight: '0.5rem' }}>
                              → {typeName(r.targetEntityTypeId)}（{r.relationType}/{r.onDelete}）
                              <RelationActions id={r.id} />
                            </span>
                          ))}
                        <CreateRelationForm sourceFieldId={f.id} entityTypes={entityTypes} />
                      </div>
                    ) : null}
                  </div>
                ))}
              <CreateFieldForm entityTypeId={t.id} />
            </div>
          </li>
        ))}
      </ul>

      <h2>恢復日誌（最近 50 筆 / 共 {totalLogs} 筆）</h2>
      <RecoveryLogList
        logs={logs.map((l) => ({
          id: l.id,
          tableName: l.tableName,
          action: l.action,
          status: l.status,
          errorCode: l.errorCode,
          errorMessage: l.errorMessage,
          retryCount: l.retryCount,
          createdAt: l.createdAt.toISOString(),
          completedAt: l.completedAt?.toISOString() ?? null,
        }))}
        total={totalLogs}
      />
    </main>
  );
}
