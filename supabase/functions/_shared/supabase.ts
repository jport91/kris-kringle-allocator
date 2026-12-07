// Deno-only wiring: supabase-js clients for the Edge Functions.
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { DbError, type Db } from './db.ts';

/**
 * The server-side key. Supabase injects SUPABASE_SECRET_KEYS (new sb_secret_ keys)
 * and, on projects that still have them, SUPABASE_SERVICE_ROLE_KEY (legacy).
 */
function secretKey(): string {
  const keys = Deno.env.get('SUPABASE_SECRET_KEYS');
  if (keys) {
    try {
      const parsed = JSON.parse(keys) as Record<string, string>;
      const key = parsed.default ?? Object.values(parsed)[0];
      if (key) return key;
    } catch {
      /* fall back to the legacy key */
    }
  }
  const legacy = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (legacy) return legacy;
  throw new Error('No Supabase secret key found in the Edge Function environment.');
}

export function createServiceClient(): SupabaseClient {
  const url = Deno.env.get('SUPABASE_URL');
  if (!url) throw new Error('SUPABASE_URL is not set.');
  return createClient(url, secretKey(), {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

export function createServiceDb(client: SupabaseClient): Db {
  return {
    async rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
      const { data, error } = await client.rpc(fn, args);
      if (error) throw new DbError(error.code ?? 'UNKNOWN', error.message);
      return data as T;
    },
  };
}

/** Validates a user's access token with Supabase Auth and returns their id. */
export function createTokenVerifier(client: SupabaseClient) {
  return async (token: string): Promise<string | null> => {
    const { data, error } = await client.auth.getUser(token);
    if (error || !data.user) return null;
    return data.user.id;
  };
}

export function env(name: string): string | undefined {
  const value = Deno.env.get(name);
  return value && value.trim() ? value.trim() : undefined;
}

export function envNumber(name: string, fallback: number): number {
  const value = Number(env(name));
  return Number.isFinite(value) && value > 0 ? value : fallback;
}
