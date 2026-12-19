import Link from 'next/link';
import { auth } from '../auth';
import { prisma } from '../lib/db';
import { LogoutButton } from './components/logout-button';

export const dynamic = 'force-dynamic';

export default async function Home() {
  const session = await auth();
  if (!session?.user) {
    return (
      <main style={{ fontFamily: 'system-ui, sans-serif', padding: '2rem' }}>
        <h1>DB</h1>
        <p>元資料驅動資料平台</p>
        <p>
          <Link href="/login">登入</Link>
        </p>
      </main>
    );
  }

  const types = await prisma.entityType.findMany({
    orderBy: { createdAt: 'asc' },
    include: { _count: { select: { fieldDefinitions: true } } },
  });

  return (
    <main style={{ fontFamily: 'system-ui, sans-serif', padding: '2rem' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <h1>DB</h1>
        <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
          <span>
            {session.user.email}（{session.user.role}）
          </span>
          {session.user.role === 'admin' ? <Link href="/admin">管理</Link> : null}
          <LogoutButton />
        </div>
      </div>
      <h2>實體類型</h2>
      <ul>
        {types.map((t) => (
          <li key={t.id}>
            <Link href={`/types/${t.slug}`}>{t.name}</Link>（{t.slug}，{t._count.fieldDefinitions} 欄位）
          </li>
        ))}
      </ul>
      {types.length === 0 ? <p>尚無實體類型，admin 可至「管理」頁建立。</p> : null}
    </main>
  );
}
