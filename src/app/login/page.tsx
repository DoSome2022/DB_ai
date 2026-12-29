import { redirect } from 'next/navigation';
import { AuthError } from 'next-auth';
import { signIn } from '../../auth';

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const { error } = await searchParams;

  return (
    <main className="auth-shell">
      <div className="panel auth-card">
        <div className="auth-card__head">
          <span className="brand__mark brand__mark--lg" aria-hidden="true">DB</span>
          <h1 className="auth-title glow-gold">登入</h1>
        </div>
        {error ? <p className="alert" role="alert">邮箱或密码错误</p> : null}
        <form
          action={async (formData: FormData) => {
            'use server';
            try {
              await signIn('credentials', {
                email: formData.get('email'),
                password: formData.get('password'),
                redirectTo: '/',
              });
            } catch (error) {
              // 成功登入時 signIn 會拋 NEXT_REDIRECT（Auth.js v5 server 行為）——
              // 唔可以當失敗，必須 rethrow 等 Next 執行 redirect（見 docs/DEBUG_LOG.md）
              if (error instanceof AuthError) {
                // 統一失敗訊息：不區分「信箱不存在」與「密碼錯誤」（docs/AUTH.md）
                redirect('/login?error=1');
              }
              throw error;
            }
          }}
          className="form-stack"
        >
          <label className="field">
            <span className="field__label">Email</span>
            <input name="email" type="email" required autoComplete="email" className="input" />
          </label>
          <label className="field">
            <span className="field__label">密碼</span>
            <input name="password" type="password" required autoComplete="current-password" className="input" />
          </label>
          <button type="submit" className="btn btn--primary btn--block btn--lg">登入</button>
        </form>
      </div>
    </main>
  );
}
