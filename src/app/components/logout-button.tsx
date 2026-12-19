'use client';

import { logoutAction } from '../actions/logout';

export function LogoutButton() {
  return (
    <form action={logoutAction}>
      <button type="submit">登出</button>
    </form>
  );
}
