import { redirect } from 'next/navigation';
import { signIn } from '../../auth';

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const { error } = await searchParams;

  return (
    <main style={{ fontFamily: 'system-ui, sans-serif', padding: '2rem', maxWidth: '24rem' }}>
      <h1>登入</h1>
      {error ? <p style={{ color: 'red' }}>邮箱或密码错误</p> : null}
      <form
        action={async (formData: FormData) => {
          'use server';
          try {
            await signIn('credentials', {
              email: formData.get('email'),
              password: formData.get('password'),
              redirectTo: '/',
            });
          } catch {
            // 統一失敗訊息：不區分「信箱不存在」與「密碼錯誤」（docs/AUTH.md）
            redirect('/login?error=1');
          }
        }}
        style={{ display: 'grid', gap: '0.75rem' }}
      >
        <label>
          Email
          <input name="email" type="email" required autoComplete="email" style={{ display: 'block', width: '100%' }} />
        </label>
        <label>
          密碼
          <input name="password" type="password" required autoComplete="current-password" style={{ display: 'block', width: '100%' }} />
        </label>
        <button type="submit">登入</button>
      </form>
    </main>
  );
}
