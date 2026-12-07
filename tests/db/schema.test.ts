// Database rules and access policies, run against Postgres (PGlite) with the
// real migration and Supabase-style roles.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createAllocations } from '@shared/derangement.ts';
import { TestDb } from '../helpers/db';

let db: TestDb;
let adminId: string;
let staffId: string;

beforeEach(async () => {
  db = await TestDb.create();
  adminId = await db.createUser('organiser@example.com', true);
  staffId = await db.createUser('staff@example.com', false);
});
afterEach(async () => db.close());

async function commit(ids: string[]) {
  const [{ draw_version }] = await db.query<{ draw_version: number }>('postgres', 'select draw_version from event_settings');
  const pairs = createAllocations(ids);
  await db.query('service_role', 'select public.commit_draw($1::jsonb, $2)', [JSON.stringify(pairs), draw_version]);
  return pairs;
}

describe('unauthorised access', () => {
  it('anon cannot read or write any table', async () => {
    await db.addParticipants(3);
    for (const table of ['participants', 'allocations', 'event_settings', 'admins', 'rate_limits']) {
      const err = await db.fails('anon', `select * from public.${table}`);
      expect(err.code).toBe('42501');
    }
    expect((await db.fails('anon', `insert into public.participants (full_name, email, preferences) values ('X Y','x@y.com','tea')`)).code).toBe('42501');
    expect((await db.fails('anon', `update public.event_settings set registration_open = true`)).code).toBe('42501');
    expect((await db.fails('anon', `delete from public.participants where true`)).code).toBe('42501');
  });

  it('anon can only call get_public_event, which exposes no participant data', async () => {
    await db.addParticipants(2);
    const [{ e }] = await db.query<{ e: Record<string, unknown> }>('anon', 'select public.get_public_event() as e');
    expect(Object.keys(e).sort()).toEqual(
      ['budget_amount', 'event_name', 'exchange_date', 'organiser_message', 'registration_close_date', 'registration_state', 'timezone'].sort(),
    );
    for (const fn of [
      `public.register_participant('A B','a@b.co','tea')`,
      `public.draw_snapshot()`,
      `public.commit_draw('[]'::jsonb, 0)`,
      `public.claim_notifications('pending')`,
      `public.get_notification_payload(gen_random_uuid())`,
      `public.reset_event('RESET')`,
      `public.mark_notification_sent_manually(gen_random_uuid())`,
      `public.check_rate_limit('k', 1, 1)`,
      `public.is_admin_user(gen_random_uuid())`,
    ]) {
      expect((await db.fails('anon', `select ${fn}`)).code, fn).toBe('42501');
    }
  });

  it('a signed-in user who is not an organiser sees nothing and changes nothing', async () => {
    await db.addParticipants(3);
    expect(await db.query('authenticated', 'select * from public.participants', [], staffId)).toEqual([]);
    expect(await db.query('authenticated', 'select * from public.allocations', [], staffId)).toEqual([]);
    expect(await db.query('authenticated', 'select * from public.event_settings', [], staffId)).toEqual([]);
    const [{ is_admin }] = await db.query<{ is_admin: boolean }>('authenticated', 'select public.is_admin()', [], staffId);
    expect(is_admin).toBe(false);

    // RLS blocks the insert outright; updates and deletes silently affect nothing.
    expect((await db.fails('authenticated', `insert into public.participants (full_name, email, preferences) values ('X Y','x@y.com','tea')`, [], staffId)).code).toBe('42501');
    await db.query('authenticated', `update public.event_settings set registration_open = false where id = 1`, [], staffId);
    await db.query('authenticated', `delete from public.participants where true`, [], staffId);
    expect((await db.settings()).registration_open).toBe(true);
    expect((await db.query('postgres', 'select count(*)::int as n from participants'))[0]).toEqual({ n: 3 });

    expect((await db.fails('authenticated', `select public.reset_event('RESET')`, [], staffId)).message).toBe('NOT_ADMIN');
    expect((await db.fails('authenticated', `select public.commit_draw('[]'::jsonb, 0)`, [], staffId)).code).toBe('42501');
  });

  it('an organiser can manage participants and settings, but cannot write allocations or draw fields', async () => {
    const [{ is_admin }] = await db.query<{ is_admin: boolean }>('authenticated', 'select public.is_admin()', [], adminId);
    expect(is_admin).toBe(true);
    await db.query('authenticated', `insert into public.participants (full_name, email, preferences) values ('Ann Lee','ANN@Example.com','Books')`, [], adminId);
    const rows = await db.query<{ email: string; source: string }>('authenticated', 'select email, source from public.participants', [], adminId);
    expect(rows).toEqual([{ email: 'ann@example.com', source: 'admin' }]);

    await db.query('authenticated', `update public.event_settings set budget_amount = 30, registration_open = false where id = 1`, [], adminId);
    expect(Number((await db.settings()).budget_amount)).toBe(30);

    // Column privileges stop tampering with the lock or the draw.
    expect((await db.fails('authenticated', `update public.event_settings set draw_locked = false where id = 1`, [], adminId)).code).toBe('42501');
    expect((await db.fails('authenticated', `update public.event_settings set draw_version = 99 where id = 1`, [], adminId)).code).toBe('42501');
    expect((await db.fails('authenticated', `update public.participants set source = 'self' where true`, [], adminId)).code).toBe('42501');
    const ids = await db.addParticipants(2);
    expect(
      (await db.fails('authenticated', `insert into public.allocations (giver_id, recipient_id, draw_version) values ($1, $2, 1)`, [ids[0], ids[1]], adminId)).code,
    ).toBe('42501');
    expect((await db.fails('authenticated', `update public.allocations set notification_status = 'sent' where true`, [], adminId)).code).toBe('42501');
    expect((await db.fails('authenticated', `select public.commit_draw('[]'::jsonb, 0)`, [], adminId)).code).toBe('42501');
    expect((await db.fails('authenticated', `select * from public.admins`, [], adminId)).code).toBe('42501');
  });
});

describe('registrations', () => {
  const register = (email: string, name = 'Sam Lee') =>
    db.query<{ r: { status: string; reason?: string } }>('service_role', `select public.register_participant($1, $2, 'Coffee') as r`, [name, email]).then((rows) => rows[0].r);

  it('registers, normalises and rejects duplicates (any letter case)', async () => {
    expect(await register('sam@example.com')).toEqual({ status: 'ok', full_name: 'Sam Lee', email: 'sam@example.com' });
    expect(await register('SAM@Example.com ')).toEqual({ status: 'duplicate' });
    expect(await register(' sam@example.com', 'Someone Else')).toEqual({ status: 'duplicate' });
    const rows = await db.query('postgres', 'select full_name, email, source from participants');
    expect(rows).toEqual([{ full_name: 'Sam Lee', email: 'sam@example.com', source: 'self' }]);
  });

  it('rejects invalid data at the database level too', async () => {
    expect(await register('not-an-email')).toEqual({ status: 'invalid' });
    expect(await register('ok@example.com', 'X')).toEqual({ status: 'invalid' });
  });

  it('refuses sign-ups when closed manually', async () => {
    await db.query('postgres', 'update event_settings set registration_open = false');
    expect(await register('a@example.com')).toEqual({ status: 'closed', reason: 'closed_manual' });
  });

  it('closes at the end of the closing date in the event time zone', async () => {
    await db.query('postgres', `update event_settings set registration_close_date = (now() at time zone timezone)::date - 1`);
    expect(await register('a@example.com')).toEqual({ status: 'closed', reason: 'closed_date' });
    await db.query('postgres', `update event_settings set registration_close_date = (now() at time zone timezone)::date`);
    expect((await register('a@example.com')).status).toBe('ok');
  });

  it('refuses sign-ups once the draw is made', async () => {
    const ids = await db.addParticipants(3);
    await commit(ids);
    expect(await register('late@example.com')).toEqual({ status: 'closed', reason: 'closed_draw' });
  });

  it('defaults to the requested dates', async () => {
    const s = await db.settings();
    expect(s.registration_close_date).toEqual(new Date('2026-12-09T00:00:00Z'));
    expect(s.exchange_date).toEqual(new Date('2026-12-16T00:00:00Z'));
  });
});

describe('draw integrity', () => {
  it.each([2, 3, 4, 5, 8, 13])('saves a complete draw for %i participants', async (n) => {
    const ids = await db.addParticipants(n);
    await commit(ids);
    const rows = await db.allocations();
    expect(rows).toHaveLength(n);
    expect(new Set(rows.map((r) => r.recipient_id)).size).toBe(n);
    for (const r of rows) expect(r.giver_id).not.toBe(r.recipient_id);
    const s = await db.settings();
    expect(s.draw_generated_at).not.toBeNull();
    expect(s.registration_open).toBe(false);
  });

  it('requires at least two participants', async () => {
    const [id] = await db.addParticipants(1);
    const err = await db.fails('service_role', `select public.commit_draw($1::jsonb, 0)`, [JSON.stringify([{ giver_id: id, recipient_id: id }])]);
    expect(err.message).toBe('NOT_ENOUGH_PARTICIPANTS');
  });

  it('rejects self-assignment, incomplete or duplicate-recipient draws', async () => {
    const [a, b, c] = await db.addParticipants(3);
    const bad = [
      [{ giver_id: a, recipient_id: a }, { giver_id: b, recipient_id: c }, { giver_id: c, recipient_id: b }],
      [{ giver_id: a, recipient_id: b }, { giver_id: b, recipient_id: a }],
      [{ giver_id: a, recipient_id: b }, { giver_id: b, recipient_id: c }, { giver_id: c, recipient_id: b }],
    ];
    for (const pairs of bad) {
      const err = await db.fails('service_role', `select public.commit_draw($1::jsonb, 0)`, [JSON.stringify(pairs)]);
      expect(['INVALID_DRAW', 'PARTICIPANTS_CHANGED']).toContain(err.message);
    }
    expect(await db.allocations()).toHaveLength(0);
  });

  it('rejects a stale draw version (simultaneous generation)', async () => {
    const ids = await db.addParticipants(4);
    const pairs1 = createAllocations(ids);
    const pairs2 = createAllocations(ids);
    // Both requests read version 0 before either saved.
    await db.query('service_role', 'select public.commit_draw($1::jsonb, 0)', [JSON.stringify(pairs1)]);
    const err = await db.fails('service_role', 'select public.commit_draw($1::jsonb, 0)', [JSON.stringify(pairs2)]);
    expect(err.message).toBe('DRAW_CHANGED');
    const saved = await db.allocations();
    const map = Object.fromEntries(pairs1.map((p) => [p.giver_id, p.recipient_id]));
    for (const r of saved) expect(r.recipient_id).toBe(map[r.giver_id]);
  });

  it('can regenerate before notifications are sent', async () => {
    const ids = await db.addParticipants(5);
    await commit(ids);
    await commit(ids);
    expect((await db.settings()).draw_version).toBe(2);
    expect(await db.allocations()).toHaveLength(5);
  });

  it('cannot regenerate a draw once notifications have started', async () => {
    const ids = await db.addParticipants(4);
    await commit(ids);
    await db.query('service_role', `select public.claim_notifications('pending', null, 1)`);
    const before = await db.allocations();
    expect((await db.settings()).draw_locked).toBe(true);
    const err = await db.fails('service_role', 'select public.commit_draw($1::jsonb, 1)', [JSON.stringify(createAllocations(ids))]);
    expect(err.message).toBe('DRAW_LOCKED');
    expect(err.code).toBe('PT409');
    expect((await db.allocations()).map((r) => r.recipient_id)).toEqual(before.map((r) => r.recipient_id));
  });

  it('adding or removing a participant clears an unsent draw', async () => {
    const ids = await db.addParticipants(4);
    await commit(ids);
    await db.query('authenticated', `insert into public.participants (full_name, email, preferences) values ('New Person','new@example.com','Tea')`, [], adminId);
    expect(await db.allocations()).toHaveLength(0);
    expect((await db.settings()).draw_generated_at).toBeNull();

    await commit([...ids, ...(await db.query<{ id: string }>('postgres', `select id from participants where email = 'new@example.com'`)).map((r) => r.id)]);
    await db.query('authenticated', `delete from public.participants where email = 'new@example.com'`, [], adminId);
    expect(await db.allocations()).toHaveLength(0);
  });

  it('blocks adding or removing participants after notifications start, but allows fixing details', async () => {
    const ids = await db.addParticipants(3);
    await commit(ids);
    await db.query('service_role', `select public.claim_notifications('pending')`);
    expect((await db.fails('authenticated', `insert into public.participants (full_name, email, preferences) values ('Late Person','late@example.com','Tea')`, [], adminId)).message).toBe('DRAW_LOCKED');
    expect((await db.fails('authenticated', `delete from public.participants where id = $1`, [ids[0]], adminId)).message).toBe('DRAW_LOCKED');
    await db.query('authenticated', `update public.participants set email = 'fixed@example.com' where id = $1`, [ids[0]], adminId);
    expect(await db.allocations()).toHaveLength(3);
  });
});

describe('notifications', () => {
  it('claims each pending notification once and tracks results', async () => {
    const ids = await db.addParticipants(5);
    await commit(ids);
    const claim1 = (await db.query<{ r: { items: { giver_id: string }[]; remaining: number } }>('service_role', `select public.claim_notifications('pending', null, 3) as r`))[0].r;
    expect(claim1.items).toHaveLength(3);
    expect(claim1.remaining).toBe(2);
    const claim2 = (await db.query<{ r: { items: { giver_id: string }[]; remaining: number } }>('service_role', `select public.claim_notifications('pending', null, 3) as r`))[0].r;
    expect(claim2.items).toHaveLength(2);
    expect(new Set([...claim1.items, ...claim2.items].map((i) => i.giver_id)).size).toBe(5);

    await db.query('service_role', 'select public.record_notification_result($1, true, null, $2)', [claim1.items[0].giver_id, 'msg_1']);
    await db.query('service_role', 'select public.record_notification_result($1, false, $2)', [claim1.items[1].giver_id, 'Mailbox full']);
    const rows = await db.query<{ notification_status: string; notification_error: string | null }>(
      'postgres', 'select notification_status, notification_error from allocations where giver_id = any($1::uuid[]) order by notification_status', [[claim1.items[0].giver_id, claim1.items[1].giver_id]],
    );
    expect(rows).toEqual([
      { notification_status: 'sent', notification_error: null },
      { notification_status: 'failed', notification_error: 'Mailbox full' },
    ]);
  });

  it('each payload carries only that giver and their own recipient', async () => {
    const ids = await db.addParticipants(4);
    const pairs = await commit(ids);
    const { r } = (await db.query<{ r: { items: Record<string, unknown>[] } }>('service_role', `select public.claim_notifications('pending') as r`))[0];
    for (const item of r.items) {
      const expected = pairs.find((p) => p.giver_id === item.giver_id)!;
      const [recipient] = await db.query<{ full_name: string }>('postgres', 'select full_name from participants where id = $1', [expected.recipient_id]);
      expect(item.recipient_name).toBe(recipient.full_name);
      expect(Object.keys(item).sort()).toEqual(
        ['attempt', 'draw_version', 'giver_email', 'giver_id', 'giver_name', 'recipient_avoid', 'recipient_name', 'recipient_preferences'].sort(),
      );
    }
  });

  it('refuses to send before a draw exists', async () => {
    await db.addParticipants(3);
    expect((await db.fails('service_role', `select public.claim_notifications('pending')`)).message).toBe('NO_DRAW');
    expect((await db.settings()).draw_locked).toBe(false);
  });

  it('manual "mark as sent" works for organisers only and locks the draw', async () => {
    const ids = await db.addParticipants(3);
    await commit(ids);
    expect((await db.fails('authenticated', 'select public.mark_notification_sent_manually($1)', [ids[0]], staffId)).message).toBe('NOT_ADMIN');
    await db.query('authenticated', 'select public.mark_notification_sent_manually($1)', [ids[0]], adminId);
    const [row] = await db.query<{ notification_status: string; notification_method: string }>('postgres', 'select notification_status, notification_method from allocations where giver_id = $1', [ids[0]]);
    expect(row).toEqual({ notification_status: 'sent', notification_method: 'manual' });
    expect((await db.settings()).draw_locked).toBe(true);
  });
});

describe('annual reset', () => {
  it('requires an organiser and the exact confirmation word', async () => {
    await db.addParticipants(3);
    expect((await db.fails('authenticated', `select public.reset_event('RESET')`, [], staffId)).message).toBe('NOT_ADMIN');
    expect((await db.fails('authenticated', `select public.reset_event('reset')`, [], adminId)).message).toBe('INVALID_CONFIRMATION');
    expect((await db.fails('authenticated', `select public.reset_event(null)`, [], adminId)).message).toBe('INVALID_CONFIRMATION');
    expect((await db.query('postgres', 'select count(*)::int as n from participants'))[0]).toEqual({ n: 3 });
  });

  it('clears everything, even a locked draw, and reopens registrations', async () => {
    const ids = await db.addParticipants(4);
    await commit(ids);
    await db.query('service_role', `select public.claim_notifications('pending')`);
    await db.query('authenticated', `select public.reset_event('RESET')`, [], adminId);
    expect((await db.query('postgres', 'select count(*)::int as n from participants'))[0]).toEqual({ n: 0 });
    expect(await db.allocations()).toHaveLength(0);
    const s = await db.settings();
    expect(s).toMatchObject({ draw_locked: false, draw_generated_at: null, registration_open: true, registration_close_date: null });
    // Guard is active again after the reset.
    const more = await db.addParticipants(2, 'next');
    await commit(more);
    await db.query('service_role', `select public.claim_notifications('pending')`);
    expect((await db.fails('postgres', `delete from public.participants where id = $1`, [more[0]])).message).toBe('DRAW_LOCKED');
  });
});

describe('rate limiting', () => {
  it('allows up to the limit per window', async () => {
    const results: boolean[] = [];
    for (let i = 0; i < 4; i++) {
      const [{ ok }] = await db.query<{ ok: boolean }>('service_role', `select public.check_rate_limit('k1', 3, 600) as ok`);
      results.push(ok);
    }
    expect(results).toEqual([true, true, true, false]);
    await db.query('postgres', `update rate_limits set window_start = now() - interval '11 minutes'`);
    const [{ ok }] = await db.query<{ ok: boolean }>('service_role', `select public.check_rate_limit('k1', 3, 600) as ok`);
    expect(ok).toBe(true);
  });
});

describe('settings', () => {
  it('rejects an unknown time zone and trims text', async () => {
    expect((await db.fails('authenticated', `update public.event_settings set timezone = 'Mars/Olympus' where id = 1`, [], adminId)).message).toMatch(/time zone/);
    await db.query('authenticated', `update public.event_settings set event_name = '  Party  ', organiser_message = '   ' where id = 1`, [], adminId);
    expect(await db.settings()).toMatchObject({ event_name: 'Party', organiser_message: null });
  });
});
