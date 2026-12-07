// Edge Function handlers, exercised end to end against Postgres (PGlite)
// with the real migration. Only Supabase Auth and Resend are replaced.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createRegisterHandler } from '../supabase/functions/register/handler.ts';
import { createGenerateDrawHandler } from '../supabase/functions/generate-draw/handler.ts';
import { createSendEmailsHandler } from '../supabase/functions/send-emails/handler.ts';
import type { OutgoingEmail, SendOutcome } from '@shared/resend.ts';
import { sendViaResend } from '@shared/resend.ts';
import { TestDb } from './helpers/db';

let db: TestDb;
let adminId: string;
let staffId: string;
const tokens = new Map<string, string>();

beforeEach(async () => {
  db = await TestDb.create();
  adminId = await db.createUser('organiser@example.com', true);
  staffId = await db.createUser('staff@example.com');
  tokens.clear();
  tokens.set('admin-token', adminId);
  tokens.set('staff-token', staffId);
});
afterEach(async () => db.close());

const verifyAccessToken = async (token: string) => tokens.get(token) ?? null;
const noSleep = async () => {};

function post(body: unknown, token?: string, headers: Record<string, string> = {}) {
  return new Request('https://example.supabase.co/functions/v1/x', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
    body: JSON.stringify(body),
  });
}

const signup = (name: string, email: string, extra: Record<string, unknown> = {}) => ({
  full_name: name,
  email,
  preferences: 'Coffee, chocolate',
  ...extra,
});

function registerHandler(opts: { ipLimit?: number } = {}) {
  return createRegisterHandler({ db: db.serviceDb(), allowedOrigins: ['*'], ...opts });
}
function drawHandler() {
  return createGenerateDrawHandler({ db: db.serviceDb(), verifyAccessToken, allowedOrigins: ['*'] });
}
function emailHandler(sendEmail: (e: OutgoingEmail) => Promise<SendOutcome>, batchSize = 10) {
  return createSendEmailsHandler({
    db: db.serviceDb(),
    verifyAccessToken,
    allowedOrigins: ['*'],
    sendEmail,
    emailFrom: 'Kris Kringle <kk@example.com>',
    batchSize,
    sleep: noSleep,
  });
}

describe('register function', () => {
  it('registers a participant', async () => {
    const res = await registerHandler()(post(signup('Sarah Mitchell', 'Sarah@Example.com')));
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ status: 'ok', full_name: 'Sarah Mitchell', email: 'sarah@example.com' });
  });

  it('rejects duplicate registrations', async () => {
    const handle = registerHandler();
    await handle(post(signup('Sarah Mitchell', 'sarah@example.com')));
    const res = await handle(post(signup('Sarah M', 'SARAH@example.com')));
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ status: 'duplicate' });
    expect((await db.query('postgres', 'select count(*)::int as n from participants'))[0]).toEqual({ n: 1 });
  });

  it('rejects registrations when closed', async () => {
    await db.query('postgres', 'update event_settings set registration_open = false');
    const res = await registerHandler()(post(signup('Late Larry', 'larry@example.com')));
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ status: 'closed', reason: 'closed_manual' });
  });

  it('validates input and returns field errors', async () => {
    const res = await registerHandler()(post({ full_name: '', email: 'nope', preferences: '' }));
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.status).toBe('invalid');
    expect(Object.keys(body.errors).sort()).toEqual(['email', 'full_name', 'preferences']);
  });

  it('silently drops bot submissions (honeypot)', async () => {
    const res = await registerHandler()(post(signup('Bot Bot', 'bot@example.com', { website: 'http://spam' })));
    expect(res.status).toBe(201);
    expect((await db.query('postgres', 'select count(*)::int as n from participants'))[0]).toEqual({ n: 0 });
  });

  it('rate limits by IP', async () => {
    const handle = registerHandler({ ipLimit: 3 });
    const statuses: number[] = [];
    for (let i = 0; i < 5; i++) {
      const res = await handle(post(signup(`Person ${i}`, `p${i}@example.com`), undefined, { 'x-forwarded-for': '203.0.113.9' }));
      statuses.push(res.status);
    }
    expect(statuses).toEqual([201, 201, 201, 429, 429]);
    const other = await handle(post(signup('Other Office', 'other@example.com'), undefined, { 'x-forwarded-for': '198.51.100.1' }));
    expect(other.status).toBe(201);
  });

  it('refuses oversized and malformed bodies', async () => {
    const big = await registerHandler()(post({ ...signup('A B', 'a@b.co'), preferences: 'x'.repeat(20000) }));
    expect(big.status).toBe(413);
    const bad = await registerHandler()(
      new Request('https://x/functions/v1/register', { method: 'POST', body: '{not json', headers: { 'content-type': 'application/json' } }),
    );
    expect(bad.status).toBe(400);
  });

  it('answers CORS preflight', async () => {
    const res = await registerHandler()(
      new Request('https://x/functions/v1/register', { method: 'OPTIONS', headers: { 'access-control-request-headers': 'authorization, apikey, content-type, x-client-info' } }),
    );
    expect(res.status).toBe(204);
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
    expect(res.headers.get('access-control-allow-headers')).toContain('apikey');
  });
});

describe('generate-draw function', () => {
  it('rejects callers who are not signed in, use a public key, or are not organisers', async () => {
    await db.addParticipants(3);
    const handle = drawHandler();
    const none = await handle(post({}));
    expect(none.status).toBe(401);
    const publicKey = await handle(post({}, 'sb_publishable_abc123'));
    expect(publicKey.status).toBe(401);
    const forged = await handle(post({}, 'made-up-token'));
    expect(forged.status).toBe(401);
    const staff = await handle(post({}, 'staff-token'));
    expect(staff.status).toBe(403);
    expect((await staff.json()).error.code).toBe('NOT_ADMIN');
    expect(await db.allocations()).toHaveLength(0);
  });

  it.each([2, 3, 6, 7, 20, 21])('creates a valid draw for %i participants', async (n) => {
    const ids = await db.addParticipants(n);
    const res = await drawHandler()(post({}, 'admin-token'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ count: n, draw_version: 1 });
    const rows = await db.allocations();
    expect(rows.map((r) => r.giver_id).sort()).toEqual([...ids].sort());
    expect(new Set(rows.map((r) => r.recipient_id)).size).toBe(n);
    for (const r of rows) expect(r.giver_id).not.toBe(r.recipient_id);
  });

  it('needs at least two participants', async () => {
    await db.addParticipants(1);
    const res = await drawHandler()(post({}, 'admin-token'));
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe('NOT_ENOUGH_PARTICIPANTS');
  });

  it('can regenerate before sending, but not after', async () => {
    await db.addParticipants(4);
    const handle = drawHandler();
    expect((await handle(post({}, 'admin-token'))).status).toBe(200);
    expect((await handle(post({}, 'admin-token'))).status).toBe(200);
    expect((await db.settings()).draw_version).toBe(2);

    await emailHandler(async () => ({ ok: true, id: 'x' }))(post({ action: 'send', mode: 'pending' }, 'admin-token'));
    const before = await db.allocations();
    const res = await handle(post({}, 'admin-token'));
    expect(res.status).toBe(409);
    expect((await res.json()).error.code).toBe('DRAW_LOCKED');
    expect(await db.allocations()).toEqual(before);
  });

  it('simultaneous requests never produce conflicting allocations', async () => {
    await db.addParticipants(6);
    const handle = drawHandler();
    const responses = await Promise.all([1, 2, 3].map(() => handle(post({}, 'admin-token'))));
    const bodies = await Promise.all(responses.map((r) => r.json()));
    // Requests that read the same snapshot as a winner are rejected rather than overwriting it.
    expect(responses.some((r) => r.status === 200)).toBe(true);
    responses.forEach((r, i) => {
      if (r.status !== 200) {
        expect(r.status).toBe(409);
        expect(bodies[i].error.code).toBe('DRAW_CHANGED');
      }
    });
    const winners = responses.filter((r) => r.status === 200).length;
    expect((await db.settings()).draw_version).toBe(winners);
    const rows = await db.allocations();
    expect(rows).toHaveLength(6);
    expect(new Set(rows.map((r) => r.recipient_id)).size).toBe(6);
    expect(new Set(rows.map((r) => (r as { draw_version?: number }).draw_version)).size).toBe(1);
  });
});

describe('send-emails function', () => {
  async function setupDraw(n: number) {
    const ids = await db.addParticipants(n);
    await drawHandler()(post({}, 'admin-token'));
    return ids;
  }

  it('is organiser-only', async () => {
    await setupDraw(3);
    const send = emailHandler(async () => ({ ok: true, id: 'x' }));
    expect((await send(post({ action: 'send', mode: 'pending' }))).status).toBe(401);
    expect((await send(post({ action: 'send', mode: 'pending' }, 'staff-token'))).status).toBe(403);
    expect((await send(post({ action: 'preview', participantId: (await db.allocations())[0].giver_id }, 'staff-token'))).status).toBe(403);
    expect((await db.settings()).draw_locked).toBe(false);
  });

  it('sends each person one email naming only their own recipient', async () => {
    const ids = await setupDraw(5);
    const sent: OutgoingEmail[] = [];
    const res = await emailHandler(async (e) => {
      sent.push(e);
      return { ok: true, id: `msg-${sent.length}` };
    })(post({ action: 'send', mode: 'pending' }, 'admin-token'));
    const body = await res.json();
    expect(body).toMatchObject({ sent: 5, failed: 0, remaining: 0 });
    expect(sent).toHaveLength(5);

    const people = await db.query<{ id: string; full_name: string; email: string }>('postgres', 'select id, full_name, email from participants');
    const byId = Object.fromEntries(people.map((p) => [p.id, p]));
    const allocations = await db.allocations();
    for (const a of allocations) {
      const giver = byId[a.giver_id];
      const email = sent.find((e) => e.to === giver.email)!;
      expect(email.subject).toBe('Your Kris Kringle Recipient Is Here! 🎅');
      expect(email.text).toContain(`Your secret recipient is: ${byId[a.recipient_id].full_name}`);
      for (const other of people) {
        if (other.id !== a.recipient_id && other.id !== a.giver_id) expect(email.text).not.toContain(other.full_name);
      }
      expect(email.idempotencyKey).toMatch(/^kk-.+-v1-a1$/);
    }
    expect(allocations.every((a) => a.notification_status === 'sent')).toBe(true);
    expect((await db.settings()).draw_locked).toBe(true);
    expect(ids).toHaveLength(5);
  });

  it('works through large lists in batches', async () => {
    await setupDraw(23);
    const send = emailHandler(async () => ({ ok: true, id: 'x' }), 10);
    const remaining: number[] = [];
    let retryBefore: string | undefined;
    for (let i = 0; i < 5; i++) {
      const body = await (await send(post({ action: 'send', mode: 'pending', retryBefore }, 'admin-token'))).json();
      retryBefore = body.retry_before;
      remaining.push(body.remaining);
      if (body.remaining === 0) break;
    }
    expect(remaining).toEqual([13, 3, 0]);
    expect((await db.allocations()).every((a) => a.notification_status === 'sent')).toBe(true);
  });

  it('records failed notifications, retries them without changing allocations, and resends individuals', async () => {
    await setupDraw(6);
    const before = (await db.allocations()).map((a) => [a.giver_id, a.recipient_id]);
    const people = await db.query<{ id: string; email: string }>('postgres', 'select id, email from participants order by email');
    const bouncing = new Set([people[1].email, people[4].email]);

    const res = await emailHandler(async (e) =>
      bouncing.has(e.to) ? { ok: false, retryable: false, status: 422, error: 'Recipient address rejected' } : { ok: true, id: 'ok' },
    )(post({ action: 'send', mode: 'pending' }, 'admin-token'));
    expect(await res.json()).toMatchObject({ sent: 4, failed: 2, remaining: 0 });

    const failed = (await db.allocations()).filter((a) => a.notification_status === 'failed');
    expect(failed).toHaveLength(2);
    expect(failed.every((a) => a.notification_error === 'Recipient address rejected')).toBe(true);

    // Retry failed: still bouncing for one of them.
    bouncing.delete(people[1].email);
    const retry = await emailHandler(async (e) =>
      bouncing.has(e.to) ? { ok: false, retryable: false, error: 'Still rejected' } : { ok: true, id: 'ok2' },
    )(post({ action: 'send', mode: 'failed' }, 'admin-token'));
    expect(await retry.json()).toMatchObject({ sent: 1, failed: 1, remaining: 0 });

    // Fix the address, then resend just that person.
    const stillFailed = (await db.allocations()).find((a) => a.notification_status === 'failed')!;
    await db.query('authenticated', `update public.participants set email = 'fixed@example.com' where id = $1`, [stillFailed.giver_id], adminId);
    const sentTo: string[] = [];
    const one = await emailHandler(async (e) => {
      sentTo.push(e.to);
      return { ok: true, id: 'ok3' };
    })(post({ action: 'send', mode: 'one', participantId: stillFailed.giver_id }, 'admin-token'));
    expect(await one.json()).toMatchObject({ sent: 1, failed: 0 });
    expect(sentTo).toEqual(['fixed@example.com']);

    // Resend to someone already sent also works, and allocations never changed.
    const anySent = (await db.allocations()).find((a) => a.giver_id !== stillFailed.giver_id && a.notification_status === 'sent')!;
    const again = await emailHandler(async () => ({ ok: true, id: 'ok4' }))(post({ action: 'send', mode: 'one', participantId: anySent.giver_id }, 'admin-token'));
    expect((await again.json()).sent).toBe(1);
    const after = await db.allocations();
    expect(after.map((a) => [a.giver_id, a.recipient_id])).toEqual(before);
    expect(after.every((a) => a.notification_status === 'sent')).toBe(true);
    expect(after.find((a) => a.giver_id === anySent.giver_id)!.notification_attempts).toBe(anySent.notification_attempts + 1);
  });

  it('retries a failed round once per click, not in an endless loop', async () => {
    await setupDraw(15);
    const alwaysFail = emailHandler(async () => ({ ok: false, retryable: false, error: 'Down' }), 10);
    let body = await (await alwaysFail(post({ action: 'send', mode: 'pending' }, 'admin-token'))).json();
    while (body.remaining > 0) body = await (await alwaysFail(post({ action: 'send', mode: 'pending', retryBefore: body.retry_before }, 'admin-token'))).json();
    expect((await db.allocations()).every((a) => a.notification_status === 'failed')).toBe(true);

    let calls = 0;
    let rounds = 0;
    let retryBefore: string | undefined;
    const counting = emailHandler(async () => {
      calls++;
      return { ok: false, retryable: false, error: 'Down' };
    }, 10);
    do {
      body = await (await counting(post({ action: 'send', mode: 'failed', retryBefore }, 'admin-token'))).json();
      retryBefore = body.retry_before;
      rounds++;
    } while (body.remaining > 0 && rounds < 10);
    expect(calls).toBe(15);
    expect(rounds).toBe(2);
  });

  it('retries once on a rate limit (429) before marking as failed', async () => {
    await setupDraw(2);
    let calls = 0;
    const res = await emailHandler(async () => {
      calls++;
      return calls === 1 ? { ok: false, retryable: true, status: 429, error: 'Too many requests', retryAfterMs: 1000 } : { ok: true, id: 'x' };
    })(post({ action: 'send', mode: 'pending' }, 'admin-token'));
    expect(await res.json()).toMatchObject({ sent: 2, failed: 0 });
    expect(calls).toBe(3);
  });

  it('does not lock the draw when email is not configured', async () => {
    await setupDraw(3);
    const handle = createSendEmailsHandler({ db: db.serviceDb(), verifyAccessToken, allowedOrigins: ['*'] });
    const res = await handle(post({ action: 'send', mode: 'pending' }, 'admin-token'));
    expect(res.status).toBe(500);
    expect((await res.json()).error.code).toBe('EMAIL_NOT_CONFIGURED');
    expect((await db.settings()).draw_locked).toBe(false);
  });

  it('refuses to send before a draw is made', async () => {
    await db.addParticipants(3);
    const res = await emailHandler(async () => ({ ok: true, id: 'x' }))(post({ action: 'send', mode: 'pending' }, 'admin-token'));
    expect(res.status).toBe(409);
    expect((await res.json()).error.code).toBe('NO_DRAW');
  });

  it('previews the manual copy email without sending or locking', async () => {
    await setupDraw(3);
    const [first] = await db.allocations();
    let sends = 0;
    const res = await emailHandler(async () => {
      sends++;
      return { ok: true, id: 'x' };
    })(post({ action: 'preview', participantId: first.giver_id }, 'admin-token'));
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.subject).toBe('Your Kris Kringle Recipient Is Here! 🎅');
    expect(body.text).toContain('Your secret recipient is:');
    expect(body.to).toMatch(/@example\.com$/);
    expect(sends).toBe(0);
    expect((await db.settings()).draw_locked).toBe(false);
  });
});

describe('Resend client', () => {
  it('sends the expected request and reads the id', async () => {
    let captured: { url: string; init: RequestInit } | null = null;
    const outcome = await sendViaResend(
      're_test',
      { from: 'KK <kk@x.com>', to: 'a@x.com', subject: 'S', html: '<p>h</p>', text: 't', replyTo: 'org@x.com', idempotencyKey: 'kk-1' },
      async (url, init) => {
        captured = { url, init };
        return new Response(JSON.stringify({ id: 'abc' }), { status: 200 });
      },
    );
    expect(outcome).toEqual({ ok: true, id: 'abc' });
    expect(captured!.url).toBe('https://api.resend.com/emails');
    const headers = captured!.init.headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer re_test');
    expect(headers['Idempotency-Key']).toBe('kk-1');
    expect(JSON.parse(captured!.init.body as string)).toMatchObject({ to: ['a@x.com'], reply_to: 'org@x.com' });
  });

  it('reports API errors, rate limits and network failures', async () => {
    const invalid = await sendViaResend('k', { from: 'f', to: 't', subject: 's', html: 'h', text: 't' }, async () =>
      new Response(JSON.stringify({ name: 'validation_error', message: 'Invalid `to` field' }), { status: 422 }),
    );
    expect(invalid).toMatchObject({ ok: false, retryable: false, error: 'Invalid `to` field' });
    const limited = await sendViaResend('k', { from: 'f', to: 't', subject: 's', html: 'h', text: 't' }, async () =>
      new Response(JSON.stringify({ message: 'Too many requests' }), { status: 429, headers: { 'retry-after': '2' } }),
    );
    expect(limited).toMatchObject({ ok: false, retryable: true, retryAfterMs: 2000 });
    const offline = await sendViaResend('k', { from: 'f', to: 't', subject: 's', html: 'h', text: 't' }, async () => {
      throw new Error('ECONNRESET');
    });
    expect(offline).toMatchObject({ ok: false, retryable: true });
  });
});
