// True concurrency checks against a real Postgres server (multiple connections).
// Skipped unless TEST_DATABASE_URL points at an empty, disposable database, e.g.
//   TEST_DATABASE_URL=postgres://postgres@localhost:54322/kk_test npm test
// Each run drops and recreates the schema objects it needs.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import pg from 'pg';
import { createAllocations } from '@shared/derangement.ts';
import { MIGRATION_SQL, STUB_SQL } from '../helpers/db';

const url = process.env.TEST_DATABASE_URL;
const suite = url ? describe : describe.skip;

suite('concurrency (real Postgres)', () => {
  let pool: pg.Pool;

  async function service<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
    const client = await pool.connect();
    try {
      await client.query('set role service_role');
      return (await client.query(sql, params)).rows as T[];
    } finally {
      await client.query('reset role');
      client.release();
    }
  }

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url, max: 12 });
  });

  beforeEach(async () => {
    await pool.query(`
      drop schema if exists private cascade;
      drop table if exists public.allocations, public.participants, public.event_settings, public.admins, public.rate_limits cascade;
      drop type if exists public.notification_status cascade;
      drop function if exists public.is_admin, public.is_admin_user, public.get_public_event, public.register_participant,
        public.check_rate_limit, public.draw_snapshot, public.commit_draw, public.claim_notifications,
        public.record_notification_result, public.get_notification_payload, public.mark_notification_sent_manually, public.reset_event cascade;
    `);
    await pool.query(STUB_SQL);
    await pool.query(MIGRATION_SQL);
  });

  afterAll(async () => pool?.end());

  async function addParticipants(n: number) {
    const ids: string[] = [];
    for (let i = 0; i < n; i++) {
      const { rows } = await pool.query(
        `insert into participants (full_name, email, preferences, source) values ($1, $2, 'Tea', 'self') returning id`,
        [`Person ${i}`, `p${i}@example.com`],
      );
      ids.push(rows[0].id);
    }
    return ids;
  }

  it('parallel draw saves: exactly one wins per snapshot, the result is always complete', async () => {
    const ids = await addParticipants(9);
    const attempts = Array.from({ length: 8 }, () =>
      service('select public.commit_draw($1::jsonb, 0) as r', [JSON.stringify(createAllocations(ids))]).then(
        () => 'ok',
        (e: { message: string }) => e.message,
      ),
    );
    const results = await Promise.all(attempts);
    expect(results.filter((r) => r === 'ok')).toHaveLength(1);
    expect(results.filter((r) => r !== 'ok').every((r) => r === 'DRAW_CHANGED')).toBe(true);
    const { rows } = await pool.query('select giver_id, recipient_id from allocations');
    expect(rows).toHaveLength(9);
    expect(new Set(rows.map((r) => r.recipient_id)).size).toBe(9);
  });

  it('a sign-up that lands during a draw save either makes it in or clears the draw', async () => {
    const ids = await addParticipants(6);
    const pairs = createAllocations(ids);
    const holder = await pool.connect();
    try {
      // Hold the draw transaction open, then race a registration against it.
      await holder.query('begin');
      await holder.query('set local role service_role');
      await holder.query('select public.commit_draw($1::jsonb, 0)', [JSON.stringify(pairs)]);
      const registration = service(`select public.register_participant('Late Comer', 'late@example.com', 'Tea') as r`);
      await new Promise((r) => setTimeout(r, 200));
      await holder.query('commit');
      const [{ r }] = await registration;
      // Registration waited for the draw, then saw it was made.
      expect(r).toEqual({ status: 'closed', reason: 'closed_draw' });
    } finally {
      holder.release();
    }
    const { rows } = await pool.query('select count(*)::int as n from allocations');
    expect(rows[0].n).toBe(6);
  });

  it('an organiser adding someone during a draw save leaves no half-finished draw', async () => {
    const ids = await addParticipants(5);
    const holder = await pool.connect();
    try {
      await holder.query('begin');
      await holder.query('set local role service_role');
      await holder.query('select public.commit_draw($1::jsonb, 0)', [JSON.stringify(createAllocations(ids))]);
      const insert = pool.query(`insert into participants (full_name, email, preferences) values ('New Hire', 'new@example.com', 'Tea')`);
      await new Promise((r) => setTimeout(r, 200));
      await holder.query('commit');
      await insert;
    } finally {
      holder.release();
    }
    const [{ n }] = (await pool.query('select count(*)::int as n from allocations')).rows;
    const s = (await pool.query('select draw_generated_at from event_settings')).rows[0];
    // The add waited for the draw, then cleared it so it must be regenerated with everyone.
    expect(n).toBe(0);
    expect(s.draw_generated_at).toBeNull();
  });

  it('parallel send requests never claim the same email twice', async () => {
    const ids = await addParticipants(30);
    await service('select public.commit_draw($1::jsonb, 0)', [JSON.stringify(createAllocations(ids))]);
    const claims = await Promise.all(
      Array.from({ length: 6 }, () =>
        service<{ r: { items: { giver_id: string }[] } }>(`select public.claim_notifications('pending', null, 10) as r`),
      ),
    );
    const claimed = claims.flatMap(([row]) => row.r.items.map((i) => i.giver_id));
    expect(claimed).toHaveLength(30);
    expect(new Set(claimed).size).toBe(30);
  });

  it('a draw cannot be regenerated while emails are being claimed', async () => {
    const ids = await addParticipants(4);
    await service('select public.commit_draw($1::jsonb, 0)', [JSON.stringify(createAllocations(ids))]);
    const results = await Promise.all([
      service(`select public.claim_notifications('pending')`).then(() => 'claimed'),
      service('select public.commit_draw($1::jsonb, 1)', [JSON.stringify(createAllocations(ids))]).then(
        () => 'redrawn',
        (e: { message: string }) => e.message,
      ),
    ]);
    const { rows } = await pool.query('select draw_locked from event_settings');
    expect(rows[0].draw_locked).toBe(true);
    // Either the redraw finished first (then emails went out for the new draw) or it was refused.
    expect(['redrawn', 'DRAW_LOCKED']).toContain(results[1]);
    const statuses = (await pool.query('select notification_status from allocations')).rows.map((r) => r.notification_status);
    expect(statuses).toHaveLength(4);
    expect(statuses.every((s) => s === 'sending')).toBe(true);
  });
});
