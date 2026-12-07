// Verifies that a request comes from a signed-in organiser.
import type { Db } from './db.ts';
import { bearerToken } from './http.ts';

export interface AdminAuthDeps {
  db: Db;
  /** Returns the user id for a valid Supabase Auth access token, or null. */
  verifyAccessToken(token: string): Promise<string | null>;
}

export type AdminCheck =
  | { ok: true; userId: string }
  | { ok: false; status: 401 | 403; code: 'UNAUTHENTICATED' | 'NOT_ADMIN'; message: string };

export async function requireAdmin(req: Request, deps: AdminAuthDeps): Promise<AdminCheck> {
  const token = bearerToken(req);
  // Publishable / anon keys are not user sessions.
  if (!token || token.startsWith('sb_')) {
    return { ok: false, status: 401, code: 'UNAUTHENTICATED', message: 'Sign in as an organiser first.' };
  }
  const userId = await deps.verifyAccessToken(token);
  if (!userId) {
    return { ok: false, status: 401, code: 'UNAUTHENTICATED', message: 'Your session has expired. Sign in again.' };
  }
  const isAdmin = await deps.db.rpc<boolean>('is_admin_user', { p_user_id: userId });
  if (isAdmin !== true) {
    return { ok: false, status: 403, code: 'NOT_ADMIN', message: 'This account is not an organiser account.' };
  }
  return { ok: true, userId };
}
