import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { DbError, type Db } from '@shared/db.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..');
export const STUB_SQL = readFileSync(join(HERE, 'supabase-stub.sql'), 'utf8');
export const MIGRATION_SQL = readdirSync(join(ROOT, 'supabase', 'migrations'))
  .filter((f) => f.endsWith('.sql'))
  .sort()
  .map((f) => readFileSync(join(ROOT, 'supabase', 'migrations', f), 'utf8'))
  .join('\n');

export type Role = 'anon' | 'authenticated' | 'service_role' | 'postgres';

export class TestDb {
  constructor(public readonly pg: PGlite) {}

  static async create(): Promise<TestDb> {
    const pg = new PGlite();
    await pg.exec(STUB_SQL);
    await pg.exec(MIGRATION_SQL);
    return new TestDb(pg);
  }

  /** Runs one statement as a Supabase role, optionally as a signed-in user. */
  async query<T = Record<string, unknown>>(role: Role, sql: string, params: unknown[] = [], userId?: string): Promise<T[]> {
    await this.pg.query(`select set_config('request.jwt.claims', $1, false)`, [
      userId ? JSON.stringify({ sub: userId, role }) : '',
    ]);
    if (role !== 'postgres') await this.pg.exec(`set role ${role}`);
    try {
      const result = await this.pg.query<T>(sql, params);
      return result.rows;
    } finally {
      await this.pg.exec('reset role');
    }
  }

  /** Expects the statement to fail and returns the Postgres error. */
  async fails(role: Role, sql: string, params: unknown[] = [], userId?: string): Promise<{ code: string; message: string }> {
    try {
      await this.query(role, sql, params, userId);
    } catch (err) {
      const e = err as { code?: string; message?: string };
      return { code: e.code ?? '', message: e.message ?? '' };
    }
    throw new Error(`Expected failure: ${sql}`);
  }

  /** Same shape as supabase-js .rpc() via the service role, for Edge Function handlers. */
  serviceDb(): Db {
    return {
      rpc: async <T>(fn: string, args: Record<string, unknown> = {}): Promise<T> => {
        const keys = Object.keys(args);
        const named = keys.map((k, i) => `${k} => $${i + 1}`).join(', ');
        const values = keys.map((k) => {
          const v = args[k];
          return v !== null && typeof v === 'object' ? JSON.stringify(v) : v;
        });
        try {
          const rows = await this.query<{ result: T }>('service_role', `select public.${fn}(${named}) as result`, values);
          return rows[0]?.result as T;
        } catch (err) {
          const e = err as { code?: string; message?: string };
          throw new DbError(e.code ?? 'UNKNOWN', e.message ?? String(err));
        }
      },
    };
  }

  async createUser(email: string, admin = false): Promise<string> {
    const [row] = await this.query<{ id: string }>('postgres', 'insert into auth.users (email) values ($1) returning id', [email]);
    if (admin) await this.query('postgres', 'insert into public.admins (user_id) values ($1)', [row.id]);
    return row.id;
  }

  async addParticipants(count: number, prefix = 'person'): Promise<string[]> {
    const ids: string[] = [];
    for (let i = 1; i <= count; i++) {
      const [row] = await this.query<{ id: string }>(
        'postgres',
        `insert into public.participants (full_name, email, preferences, source) values ($1, $2, $3, 'self') returning id`,
        [`${prefix} ${i}`, `${prefix}${i}@example.com`, `Gift idea ${i}, coffee`],
      );
      ids.push(row.id);
    }
    return ids;
  }

  async settings(): Promise<Record<string, unknown>> {
    const [row] = await this.query('postgres', 'select * from public.event_settings where id = 1');
    return row;
  }

  async allocations(): Promise<{ giver_id: string; recipient_id: string; notification_status: string; notification_error: string | null; notification_attempts: number }[]> {
    return this.query('postgres', 'select * from public.allocations order by giver_id');
  }

  async close() {
    await this.pg.close();
  }
}
