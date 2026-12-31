import { PrismaAdapter } from '@auth/prisma-adapter';
import NextAuth from 'next-auth';
import type { Adapter } from 'next-auth/adapters';
import Credentials from 'next-auth/providers/credentials';
import { prisma } from './lib/db';
import { verifyPassword } from './lib/password';

/**
 * 無狀態認證（docs/AUTH.md 硬約束）：
 * - JWT 策略，不建 sessions 表；JWT 只存 Cookie（auth_token），
 *   禁止進響應體或 localStorage
 * - 滑動式 8 小時（2026-12-31 由絕對 15 分鐘調整，見 docs/DEBUG_LOG.md）：
 *   maxAge 8h；每次活動續 updateAge 1h，上限 8h
 * - 角色變更後舊 JWT 於 ≤1 小時內失效（updateAge 視窗）
 */
export const { handlers, auth, signIn, signOut } = NextAuth({
  // 無 sessions 表（T-004 已移除）：PrismaAdapter 的 session 方法在 JWT 策略下
  // 永不會被呼叫，型別摩擦以型別層解決，不得回頭建表（見 docs/DEBUG_LOG.md）
  adapter: PrismaAdapter(prisma as unknown as Parameters<typeof PrismaAdapter>[0]) as Adapter,
  session: {
    strategy: 'jwt',
    maxAge: 8 * 60 * 60, // 8 小時上限
    updateAge: 60 * 60, // 每次活動續 1 小時（滑動式）
  },
  // Cookie 名 auth_token（AUTH.md 硬約束），屬性完整
  cookies: {
    sessionToken: {
      name: 'auth_token',
      options: {
        httpOnly: true,
        sameSite: 'lax',
        path: '/',
        secure: process.env.NODE_ENV === 'production',
      },
    },
  },
  trustHost: true, // 位於 NPM 反向代理之後
  pages: {
    signIn: '/login',
  },
  providers: [
    Credentials({
      credentials: {
        email: { label: 'Email', type: 'email' },
        password: { label: 'Password', type: 'password' },
      },
      authorize: async (credentials) => {
        const email = typeof credentials?.email === 'string' ? credentials.email.trim().toLowerCase() : '';
        const password = typeof credentials?.password === 'string' ? credentials.password : '';
        if (!email || !password) throw new Error('LOGIN_INVALID');
        // 統一失敗訊號：不區分「信箱不存在」與「密碼錯誤」（AUTH.md）
        const user = await prisma.user.findFirst({ where: { email } });
        if (!user || !user.passwordHash || !user.isActive) throw new Error('LOGIN_INVALID');
        if (!(await verifyPassword(password, user.passwordHash))) throw new Error('LOGIN_INVALID');
        return { id: user.id, email: user.email, name: user.name, role: user.role };
      },
    }),
  ],
  callbacks: {
    jwt({ token, user }) {
      if (user) {
        token.sub = user.id;
        token.role = (user as { role?: string }).role;
      }
      return token;
    },
    session({ session, token }) {
      if (session.user) {
        session.user.id = token.sub ?? '';
        session.user.role = typeof token.role === 'string' ? token.role : 'viewer';
      }
      return session;
    },
  },
});

declare module 'next-auth' {
  interface Session {
    user: {
      id: string;
      role: string;
      name?: string | null;
      email?: string | null;
      image?: string | null;
    };
  }
  interface User {
    role?: string;
  }
}
