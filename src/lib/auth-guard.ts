import type { Session } from 'next-auth';
import { auth } from '../auth';
import { ROLES } from './constants';
import type { Role } from './constants';

/** 401 / 403 統一錯誤（權限只在 Server Action / Route Handler 入口校驗，不依賴 UI 隱藏） */
export class AuthError extends Error {
  readonly status: 401 | 403;

  constructor(status: 401 | 403) {
    super(status === 401 ? '未登入' : '權限不足');
    this.name = 'AuthError';
    this.status = status;
  }
}

export type AuthedUser = Session['user'];

/** Route Handler 入口：未登入 → 401。userId 一律取自 session（禁止信任客戶端傳入） */
export async function requireUser(): Promise<AuthedUser> {
  const session = await auth();
  if (!session?.user?.id) {
    throw new AuthError(401);
  }
  return session.user;
}

/** 角色守衛：不符 → 403。統一入口，禁止散落 if (session.role === ...) */
export function requireRole(user: AuthedUser, roles: Role[]): void {
  const role = ROLES.includes(user.role as Role) ? (user.role as Role) : 'viewer';
  if (!roles.includes(role)) {
    throw new AuthError(403);
  }
}
