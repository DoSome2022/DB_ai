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
import { AiMaintain } from '../components/ai-maintain';
import { SiteHeader } from '../components/site-header';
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
    <>
      <SiteHeader user={session.user} active="admin" />
      <main className="page-shell">
        <p className="crumb">
          <Link href="/">← 回首頁</Link>
        </p>
        <header className="page-head">
          <h1 className="page-title glow-text">管理</h1>
        </header>

        <section className="section">
          <h2 className="section-label">實體類型</h2>
          <CreateEntityTypeForm />
          {entityTypes.length === 0 ? <p className="empty-state">尚無實體類型，先在上方建立一個。</p> : null}
          <ul className="type-list">
            {entityTypes.map((t) => (
              <li key={t.id} className="panel type-panel">
                <div className="type-panel__head">
                  <div className="type-panel__title">
                    <span className="type-panel__name">{t.name}</span>
                    <span className="type-panel__slug mono">{t.slug}</span>
                  </div>
                  <EntityTypeActions id={t.id} />
                </div>
                <div className="field-list">
                  {fields
                    .filter((f) => f.entityTypeId === t.id)
                    .map((f) => (
                      <div key={f.id} className="field-item">
                        <div className="field-item__head">
                          <span className="field-item__name">{f.name}</span>
                          <span className="field-item__slug mono">{f.slug}</span>
                          <span className="badge badge--blue">{f.dataType}</span>
                          {f.isRequired ? <span className="badge badge--gold">必填</span> : null}
                          <span className="field-item__actions"><FieldActions id={f.id} /></span>
                        </div>
                        {f.dataType === 'reference' ? (
                          <div className="relation-list">
                            <span className="relation-list__label">關聯：</span>
                            {relations
                              .filter((r) => r.sourceFieldId === f.id)
                              .map((r) => (
                                <span key={r.id} className="relation-chip">
                                  <span>→ {typeName(r.targetEntityTypeId)}（{r.relationType}/{r.onDelete}）</span>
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
        </section>

        <section className="section">
          <h2 className="section-label">恢復日誌（最近 50 筆 / 共 {totalLogs} 筆）</h2>
          <div className="panel panel--logs">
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
          </div>
        </section>

        <section className="section">
          <h2 className="section-label">AI 維護建議</h2>
          <AiMaintain />
        </section>
      </main>
    </>
  );
}
