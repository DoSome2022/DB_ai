'use client';

import { logoutAction } from '../actions/logout';

export function LogoutButton() {
  return (
    <form action={logoutAction} className="logout-form">
      <button type="submit" className="btn btn--ghost btn--sm">登出</button>
    </form>
  );
}
