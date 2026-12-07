// Minimal database interface used by the Edge Function handlers. In production
// it wraps supabase-js (see supabase.ts); in tests it runs against Postgres.

export class DbError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'DbError';
  }
}

export interface Db {
  /** Calls a Postgres function by name with named arguments. Throws DbError. */
  rpc<T = unknown>(fn: string, args?: Record<string, unknown>): Promise<T>;
}

/** Custom errors raised in SQL use SQLSTATE PTxxx, where xxx is the HTTP status. */
export function httpStatusForDbError(error: DbError): number {
  const match = /^PT(\d{3})$/.exec(error.code);
  return match ? Number(match[1]) : 500;
}
