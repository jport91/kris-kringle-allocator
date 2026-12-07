-- =============================================================================
-- Kris Kringle Allocator: schema, rules, functions and access policies
--
-- Apply with `supabase db push`, or paste the whole file into the Supabase
-- SQL editor and run it once.
--
-- Security model
--   * anon (the public sign-up page) can call get_public_event() and nothing
--     else. Registrations go through the `register` Edge Function.
--   * authenticated users can only read or change data when their user id is
--     in public.admins (checked by row level security on every table).
--   * The draw, emails and rate limiting run in Edge Functions using the
--     service role, through the functions below that only service_role may
--     execute.
--   * Locking and draw-integrity rules are enforced here in the database, so
--     they hold however the data is reached.
-- =============================================================================

create schema if not exists private;
revoke all on schema private from public;

-- -----------------------------------------------------------------------------
-- Types and tables
-- -----------------------------------------------------------------------------

create type public.notification_status as enum ('not_sent', 'sending', 'sent', 'failed');

-- One row only (id = 1): the current event.
create table public.event_settings (
  id smallint primary key default 1 constraint event_settings_singleton check (id = 1),
  event_name text not null default 'Kris Kringle 2026'
    constraint event_settings_name_length check (char_length(event_name) between 1 and 120),
  budget_amount numeric(10, 2) not null default 25
    constraint event_settings_budget_range check (budget_amount >= 0 and budget_amount <= 100000),
  registration_close_date date default '2026-12-09',
  exchange_date date default '2026-12-16',
  organiser_message text
    constraint event_settings_message_length check (organiser_message is null or char_length(organiser_message) <= 2000),
  registration_open boolean not null default true,
  timezone text not null default 'Australia/Melbourne',
  draw_generated_at timestamptz,
  draw_version integer not null default 0,
  draw_locked boolean not null default false,
  draw_locked_at timestamptz,
  updated_at timestamptz not null default now()
);

insert into public.event_settings (id) values (1);

create table public.participants (
  id uuid primary key default gen_random_uuid(),
  full_name text not null
    constraint participants_name_length check (char_length(full_name) between 2 and 100),
  email text not null
    constraint participants_email_format check (
      char_length(email) <= 254 and email = lower(email) and email ~ '^[^\s@]+@[^\s@]+\.[^\s@]{2,}$'
    ),
  preferences text not null
    constraint participants_preferences_length check (char_length(preferences) between 2 and 1000),
  avoid text
    constraint participants_avoid_length check (avoid is null or char_length(avoid) <= 500),
  source text not null default 'admin'
    constraint participants_source check (source in ('self', 'admin')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- Emails are stored lower-cased (see trigger), so this also blocks case variants.
  constraint participants_email_key unique (email)
);

create index participants_created_at_idx on public.participants (created_at);

-- One row per giver. Unique giver (primary key) and unique recipient mean
-- everyone gives exactly one gift and receives exactly one gift.
create table public.allocations (
  giver_id uuid primary key references public.participants (id) on delete cascade,
  recipient_id uuid not null references public.participants (id) on delete cascade,
  draw_version integer not null,
  notification_status public.notification_status not null default 'not_sent',
  notification_method text constraint allocations_method check (notification_method in ('email', 'manual')),
  notification_attempts integer not null default 0,
  notification_error text,
  notified_at timestamptz,
  last_attempt_at timestamptz,
  provider_message_id text,
  created_at timestamptz not null default now(),
  constraint allocations_recipient_key unique (recipient_id),
  constraint allocations_no_self check (giver_id <> recipient_id)
);

-- Organiser accounts. Add a row here (see README) to make a Supabase Auth user an organiser.
create table public.admins (
  user_id uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

-- Fixed-window counters for the public sign-up endpoint. Keys are hashed.
create table public.rate_limits (
  key text primary key,
  window_start timestamptz not null default now(),
  hits integer not null default 1
);

create index rate_limits_window_start_idx on public.rate_limits (window_start);

-- -----------------------------------------------------------------------------
-- Helpers
-- -----------------------------------------------------------------------------

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.admins a where a.user_id = (select auth.uid()));
$$;

-- Used by Edge Functions after they verify the caller's access token.
create or replace function public.is_admin_user(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.admins a where a.user_id = p_user_id);
$$;

-- 'open' | 'closed_manual' | 'closed_date' | 'closed_draw'
-- Registrations close at the end of the closing date in the event's time zone.
create or replace function private.registration_state(s public.event_settings)
returns text
language sql
stable
set search_path = ''
as $$
  select case
    when s.draw_generated_at is not null or s.draw_locked then 'closed_draw'
    when not s.registration_open then 'closed_manual'
    when s.registration_close_date is not null
      and now() >= ((s.registration_close_date + 1)::timestamp at time zone s.timezone) then 'closed_date'
    else 'open'
  end;
$$;

-- -----------------------------------------------------------------------------
-- Triggers
-- -----------------------------------------------------------------------------

create or replace function private.normalise_participant()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.full_name := btrim(regexp_replace(coalesce(new.full_name, ''), '\s+', ' ', 'g'));
  new.email := lower(btrim(coalesce(new.email, '')));
  new.preferences := btrim(coalesce(new.preferences, ''));
  new.avoid := nullif(btrim(coalesce(new.avoid, '')), '');
  new.updated_at := now();
  return new;
end;
$$;

create trigger participants_normalise
  before insert or update on public.participants
  for each row execute function private.normalise_participant();

-- Adding or removing a participant:
--   * is refused once notifications have started (the draw is locked);
--   * otherwise clears any existing draw, which must then be regenerated.
-- Takes the settings row lock, so it can never interleave with a draw being saved.
create or replace function private.guard_participant_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.event_settings;
begin
  if current_setting('kk.resetting', true) = 'on' then
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  select * into s from public.event_settings where id = 1 for update;

  if s.draw_locked then
    raise exception 'DRAW_LOCKED'
      using errcode = 'PT409',
            hint = 'Notifications have been sent, so participants can no longer be added or removed.';
  end if;

  if s.draw_generated_at is not null then
    delete from public.allocations where true;
    update public.event_settings set draw_generated_at = null where id = 1;
  end if;

  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

create trigger participants_guard
  before insert or delete on public.participants
  for each row execute function private.guard_participant_change();

create or replace function private.prepare_settings()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- Raises "time zone ... not recognized" for an invalid zone.
  perform now() at time zone new.timezone;
  new.event_name := btrim(new.event_name);
  new.organiser_message := nullif(btrim(coalesce(new.organiser_message, '')), '');
  new.updated_at := now();
  return new;
end;
$$;

create trigger event_settings_prepare
  before update on public.event_settings
  for each row execute function private.prepare_settings();

-- -----------------------------------------------------------------------------
-- Public (anon) API
-- -----------------------------------------------------------------------------

create or replace function public.get_public_event()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'event_name', s.event_name,
    'budget_amount', s.budget_amount,
    'registration_close_date', s.registration_close_date,
    'exchange_date', s.exchange_date,
    'organiser_message', s.organiser_message,
    'timezone', s.timezone,
    'registration_state', private.registration_state(s)
  )
  from public.event_settings s
  where s.id = 1;
$$;

-- -----------------------------------------------------------------------------
-- Service-role API (called only by Edge Functions)
-- -----------------------------------------------------------------------------

create or replace function public.register_participant(
  p_full_name text,
  p_email text,
  p_preferences text,
  p_avoid text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.event_settings;
  v_state text;
  v_row public.participants;
begin
  select * into s from public.event_settings where id = 1 for update;
  v_state := private.registration_state(s);
  if v_state <> 'open' then
    return jsonb_build_object('status', 'closed', 'reason', v_state);
  end if;

  begin
    insert into public.participants (full_name, email, preferences, avoid, source)
    values (p_full_name, p_email, p_preferences, p_avoid, 'self')
    returning * into v_row;
  exception
    when unique_violation then
      return jsonb_build_object('status', 'duplicate');
    when check_violation or not_null_violation then
      return jsonb_build_object('status', 'invalid');
  end;

  return jsonb_build_object('status', 'ok', 'full_name', v_row.full_name, 'email', v_row.email);
end;
$$;

-- Returns true while the key is under p_max hits in the current window.
create or replace function public.check_rate_limit(p_key text, p_max integer, p_window_seconds integer)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_hits integer;
  v_window interval := make_interval(secs => p_window_seconds);
begin
  insert into public.rate_limits as r (key, window_start, hits)
  values (p_key, now(), 1)
  on conflict (key) do update
    set hits = case when r.window_start <= now() - v_window then 1 else r.hits + 1 end,
        window_start = case when r.window_start <= now() - v_window then now() else r.window_start end
  returning hits into v_hits;

  delete from public.rate_limits where window_start < now() - interval '1 day';
  return v_hits <= p_max;
end;
$$;

-- Participant ids and the current draw version, read before computing a draw.
create or replace function public.draw_snapshot()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'participant_ids', coalesce((select jsonb_agg(p.id order by p.created_at, p.id) from public.participants p), '[]'::jsonb),
    'draw_version', s.draw_version,
    'draw_locked', s.draw_locked
  )
  from public.event_settings s
  where s.id = 1;
$$;

-- Atomically replaces the draw. Rejects the save if:
--   * notifications have started (DRAW_LOCKED),
--   * another draw was saved since the snapshot (DRAW_CHANGED),
--   * participants were added or removed since the snapshot (PARTICIPANTS_CHANGED),
--   * the pairs are not a complete derangement of the current participants (INVALID_DRAW).
create or replace function public.commit_draw(p_pairs jsonb, p_expected_version integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.event_settings;
  v_participants integer;
  v_pairs integer;
  v_givers integer;
  v_recipients integer;
  v_self integer;
begin
  select * into s from public.event_settings where id = 1 for update;

  if s.draw_locked then
    raise exception 'DRAW_LOCKED' using errcode = 'PT409';
  end if;
  if s.draw_version <> p_expected_version then
    raise exception 'DRAW_CHANGED' using errcode = 'PT409';
  end if;

  select count(*) into v_participants from public.participants;
  if v_participants < 2 then
    raise exception 'NOT_ENOUGH_PARTICIPANTS' using errcode = 'PT400';
  end if;
  if p_pairs is null or jsonb_typeof(p_pairs) <> 'array' then
    raise exception 'INVALID_DRAW' using errcode = 'PT400';
  end if;

  with pairs as (
    select (e ->> 'giver_id')::uuid as giver_id, (e ->> 'recipient_id')::uuid as recipient_id
    from jsonb_array_elements(p_pairs) e
  )
  select
    count(*),
    count(distinct p.giver_id) filter (where g.id is not null),
    count(distinct p.recipient_id) filter (where r.id is not null),
    count(*) filter (where p.giver_id = p.recipient_id)
  into v_pairs, v_givers, v_recipients, v_self
  from pairs p
  left join public.participants g on g.id = p.giver_id
  left join public.participants r on r.id = p.recipient_id;

  if v_self > 0 then
    raise exception 'INVALID_DRAW' using errcode = 'PT400', detail = 'A participant was assigned to themselves.';
  end if;
  if v_pairs <> v_participants or v_givers <> v_participants or v_recipients <> v_participants then
    raise exception 'PARTICIPANTS_CHANGED' using errcode = 'PT409';
  end if;

  delete from public.allocations where true;

  insert into public.allocations (giver_id, recipient_id, draw_version)
  select (e ->> 'giver_id')::uuid, (e ->> 'recipient_id')::uuid, s.draw_version + 1
  from jsonb_array_elements(p_pairs) e;

  update public.event_settings
  set draw_generated_at = now(),
      draw_version = s.draw_version + 1,
      registration_open = false
  where id = 1;

  return jsonb_build_object('count', v_participants, 'draw_version', s.draw_version + 1);
end;
$$;

-- Shared payload builder for email sending and previews.
create or replace function private.notification_payload(p_giver_id uuid)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'giver_id', a.giver_id,
    'giver_name', g.full_name,
    'giver_email', g.email,
    'recipient_name', r.full_name,
    'recipient_preferences', r.preferences,
    'recipient_avoid', r.avoid,
    'attempt', a.notification_attempts,
    'draw_version', a.draw_version
  )
  from public.allocations a
  join public.participants g on g.id = a.giver_id
  join public.participants r on r.id = a.recipient_id
  where a.giver_id = p_giver_id;
$$;

create or replace function private.event_payload()
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object('event_name', s.event_name, 'budget_amount', s.budget_amount, 'exchange_date', s.exchange_date)
  from public.event_settings s
  where s.id = 1;
$$;

-- Claims a batch of notifications to send and locks the draw.
--   p_mode 'pending': never-sent notifications
--   p_mode 'failed' : failed (or interrupted) notifications not yet retried since p_retry_before
--   p_mode 'one'    : a single giver, whatever its status (resend)
-- Claimed rows move to 'sending', so a second click or a second tab cannot
-- send the same email twice.
create or replace function public.claim_notifications(
  p_mode text,
  p_giver_id uuid default null,
  p_limit integer default 10,
  p_retry_before timestamptz default now()
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.event_settings;
  v_allocations integer;
  v_participants integer;
  v_stale constant interval := interval '3 minutes';
  v_ids uuid[];
  v_items jsonb;
  v_remaining integer;
begin
  if p_mode not in ('pending', 'failed', 'one') or (p_mode = 'one' and p_giver_id is null) then
    raise exception 'INVALID_MODE' using errcode = 'PT400';
  end if;

  select * into s from public.event_settings where id = 1 for update;
  select count(*) into v_allocations from public.allocations;
  select count(*) into v_participants from public.participants;
  if s.draw_generated_at is null or v_allocations = 0 or v_allocations <> v_participants then
    raise exception 'NO_DRAW' using errcode = 'PT409';
  end if;

  if not s.draw_locked then
    update public.event_settings set draw_locked = true, draw_locked_at = now() where id = 1;
  end if;

  with candidates as (
    select a.giver_id
    from public.allocations a
    where case p_mode
      when 'pending' then a.notification_status = 'not_sent'
      when 'failed' then
        (a.notification_status = 'failed' or (a.notification_status = 'sending' and a.last_attempt_at < now() - v_stale))
        and (a.last_attempt_at is null or a.last_attempt_at < p_retry_before)
      else
        a.giver_id = p_giver_id
        and (a.notification_status <> 'sending' or a.last_attempt_at < now() - v_stale)
    end
    order by a.created_at, a.giver_id
    limit greatest(1, least(coalesce(p_limit, 10), 50))
    for update skip locked
  ),
  claimed as (
    update public.allocations a
    set notification_status = 'sending',
        notification_attempts = a.notification_attempts + 1,
        notification_error = null,
        last_attempt_at = now()
    from candidates c
    where a.giver_id = c.giver_id
    returning a.giver_id
  )
  select array_agg(giver_id) into v_ids from claimed;

  select coalesce(jsonb_agg(private.notification_payload(id)), '[]'::jsonb)
  into v_items
  from unnest(coalesce(v_ids, '{}'::uuid[])) as id;

  select count(*) into v_remaining
  from public.allocations a
  where case p_mode
    when 'pending' then a.notification_status = 'not_sent'
    when 'failed' then a.notification_status = 'failed' and (a.last_attempt_at is null or a.last_attempt_at < p_retry_before)
    else false
  end;

  return jsonb_build_object('event', private.event_payload(), 'items', v_items, 'remaining', v_remaining);
end;
$$;

create or replace function public.record_notification_result(
  p_giver_id uuid,
  p_success boolean,
  p_error text default null,
  p_provider_id text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.allocations
  set notification_status = case when p_success then 'sent' else 'failed' end::public.notification_status,
      notification_method = case when p_success then 'email' else notification_method end,
      notified_at = case when p_success then now() else notified_at end,
      notification_error = case when p_success then null else left(coalesce(p_error, 'Unknown error'), 500) end,
      provider_message_id = coalesce(p_provider_id, provider_message_id)
  where giver_id = p_giver_id
    and notification_status = 'sending';
end;
$$;

-- Email content for the organiser's manual copy option. Does not send or lock.
create or replace function public.get_notification_payload(p_giver_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_item jsonb := private.notification_payload(p_giver_id);
begin
  if v_item is null then
    raise exception 'NOT_FOUND' using errcode = 'PT404';
  end if;
  return jsonb_build_object('event', private.event_payload(), 'item', v_item);
end;
$$;

-- -----------------------------------------------------------------------------
-- Organiser API (authenticated + admin check inside)
-- -----------------------------------------------------------------------------

-- Backup option: the organiser sent the email themselves. Locks the draw like a send.
create or replace function public.mark_notification_sent_manually(p_giver_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.event_settings;
begin
  if not public.is_admin() then
    raise exception 'NOT_ADMIN' using errcode = 'PT403';
  end if;

  select * into s from public.event_settings where id = 1 for update;
  if s.draw_generated_at is null then
    raise exception 'NO_DRAW' using errcode = 'PT409';
  end if;

  update public.allocations
  set notification_status = 'sent',
      notification_method = 'manual',
      notification_error = null,
      notified_at = now()
  where giver_id = p_giver_id
    and notification_status <> 'sending';
  if not found then
    raise exception 'NOT_FOUND' using errcode = 'PT404';
  end if;

  if not s.draw_locked then
    update public.event_settings set draw_locked = true, draw_locked_at = now() where id = 1;
  end if;
end;
$$;

-- Annual reset: deletes every participant, allocation and rate-limit counter,
-- unlocks the draw and reopens registrations. Requires p_confirmation = 'RESET'.
create or replace function public.reset_event(p_confirmation text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'NOT_ADMIN' using errcode = 'PT403';
  end if;
  if p_confirmation is distinct from 'RESET' then
    raise exception 'INVALID_CONFIRMATION' using errcode = 'PT400';
  end if;

  perform 1 from public.event_settings where id = 1 for update;

  perform set_config('kk.resetting', 'on', true);
  delete from public.allocations where true;
  delete from public.participants where true;
  delete from public.rate_limits where true;
  perform set_config('kk.resetting', 'off', true);

  update public.event_settings
  set registration_close_date = null,
      exchange_date = null,
      registration_open = true,
      draw_generated_at = null,
      draw_locked = false,
      draw_locked_at = null
  where id = 1;
end;
$$;

-- -----------------------------------------------------------------------------
-- Privileges
-- -----------------------------------------------------------------------------

alter table public.event_settings enable row level security;
alter table public.participants enable row level security;
alter table public.allocations enable row level security;
alter table public.admins enable row level security;
alter table public.rate_limits enable row level security;

-- Start from nothing, then grant only what each role needs.
revoke all on table public.event_settings, public.participants, public.allocations, public.admins, public.rate_limits
  from public, anon, authenticated;

grant select on table public.event_settings to authenticated;
grant update (event_name, budget_amount, registration_close_date, exchange_date, organiser_message, registration_open, timezone)
  on table public.event_settings to authenticated;

grant select, delete on table public.participants to authenticated;
grant insert (full_name, email, preferences, avoid) on table public.participants to authenticated;
grant update (full_name, email, preferences, avoid) on table public.participants to authenticated;

-- Read-only for organisers. Draws and statuses change only through the functions above.
grant select on table public.allocations to authenticated;

grant all on table public.event_settings, public.participants, public.allocations, public.admins, public.rate_limits
  to service_role;

-- Row level security: organisers only. anon has no table access at all.
create policy "Organisers read settings" on public.event_settings
  for select to authenticated using ((select public.is_admin()));
create policy "Organisers update settings" on public.event_settings
  for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));

create policy "Organisers read participants" on public.participants
  for select to authenticated using ((select public.is_admin()));
create policy "Organisers add participants" on public.participants
  for insert to authenticated with check ((select public.is_admin()));
create policy "Organisers edit participants" on public.participants
  for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "Organisers remove participants" on public.participants
  for delete to authenticated using ((select public.is_admin()));

create policy "Organisers read allocations" on public.allocations
  for select to authenticated using ((select public.is_admin()));

-- admins and rate_limits: no policies, so only service_role (and the SQL editor) can touch them.

-- Functions: revoke the default EXECUTE, then grant per role.
revoke execute on function
  public.is_admin(),
  public.is_admin_user(uuid),
  public.get_public_event(),
  public.register_participant(text, text, text, text),
  public.check_rate_limit(text, integer, integer),
  public.draw_snapshot(),
  public.commit_draw(jsonb, integer),
  public.claim_notifications(text, uuid, integer, timestamptz),
  public.record_notification_result(uuid, boolean, text, text),
  public.get_notification_payload(uuid),
  public.mark_notification_sent_manually(uuid),
  public.reset_event(text)
  from public, anon, authenticated;

revoke execute on all functions in schema private from public, anon, authenticated;

grant execute on function public.get_public_event() to anon, authenticated, service_role;
grant execute on function public.is_admin() to authenticated;
grant execute on function public.mark_notification_sent_manually(uuid) to authenticated;
grant execute on function public.reset_event(text) to authenticated;

grant execute on function
  public.is_admin_user(uuid),
  public.register_participant(text, text, text, text),
  public.check_rate_limit(text, integer, integer),
  public.draw_snapshot(),
  public.commit_draw(jsonb, integer),
  public.claim_notifications(text, uuid, integer, timestamptz),
  public.record_notification_result(uuid, boolean, text, text),
  public.get_notification_payload(uuid)
  to service_role;
