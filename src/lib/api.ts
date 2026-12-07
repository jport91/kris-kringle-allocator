import { FunctionsFetchError, FunctionsHttpError, FunctionsRelayError, type PostgrestError } from '@supabase/supabase-js';
import { getSupabase } from './supabase';
import {
  ApiError,
  type AdminSession,
  type Api,
  type DashboardData,
  type EmailPreview,
  type EventSettings,
  type NotificationInfo,
  type Participant,
  type ParticipantInput,
  type PublicEvent,
  type RegisterResult,
  type SendBatchResult,
} from './types';

const FRIENDLY: Record<string, string> = {
  DRAW_LOCKED: 'Emails have already gone out, so the draw and participant list are locked.',
  DRAW_CHANGED: 'The draw was changed at the same time from another window. Refresh and try again.',
  NO_DRAW: 'Generate the draw before sending emails.',
  NOT_ENOUGH_PARTICIPANTS: 'You need at least two participants to make the draw.',
  NOT_ADMIN: 'This account is not an organiser account.',
  UNAUTHENTICATED: 'Your session has expired. Sign in again.',
  INVALID_CONFIRMATION: 'Type RESET to confirm.',
  DUPLICATE_EMAIL: 'That email address is already registered.',
  EMAIL_NOT_CONFIGURED: 'Email sending is not set up yet. Add RESEND_API_KEY and EMAIL_FROM to your Edge Function secrets.',
  NETWORK: "Couldn't reach the server. Check your connection and try again.",
  RATE_LIMITED: 'Too many attempts. Wait a few minutes and try again.',
  NOT_FOUND: 'That participant no longer exists. Refresh the page.',
};

function friendly(code: string, fallback?: string): string {
  return FRIENDLY[code] ?? fallback ?? 'Something went wrong. Try again.';
}

function fromPostgrest(error: PostgrestError): ApiError {
  if (error.code === '23505') return new ApiError(friendly('DUPLICATE_EMAIL'), 'DUPLICATE_EMAIL');
  if (error.code === '23514') return new ApiError('Some details are missing or too long. Check the form and try again.', 'INVALID');
  if (error.code === '42501') return new ApiError('You do not have permission to do that.', 'FORBIDDEN');
  if (error.code === 'PGRST301' || error.code === 'PGRST303') return new ApiError(friendly('UNAUTHENTICATED'), 'UNAUTHENTICATED');
  if (error.code?.startsWith('PT') && FRIENDLY[error.message]) return new ApiError(friendly(error.message), error.message);
  return new ApiError(error.message || friendly('UNKNOWN'), error.code || 'UNKNOWN');
}

async function functionErrorBody(error: unknown): Promise<Record<string, unknown> | null> {
  if (error instanceof FunctionsHttpError) {
    try {
      return (await (error.context as Response).json()) as Record<string, unknown>;
    } catch {
      return null;
    }
  }
  return null;
}

async function fromFunctionError(error: unknown): Promise<ApiError> {
  if (error instanceof FunctionsFetchError || error instanceof FunctionsRelayError) {
    return new ApiError(friendly('NETWORK'), 'NETWORK');
  }
  const body = await functionErrorBody(error);
  const detail = body?.error as { code?: string; message?: string } | undefined;
  if (detail?.code) return new ApiError(friendly(detail.code, detail.message), detail.code);
  return new ApiError(friendly('UNKNOWN'), 'UNKNOWN');
}

async function invoke<T>(name: string, body: Record<string, unknown>): Promise<T> {
  const { data, error } = await getSupabase().functions.invoke<T>(name, { body });
  if (error) throw await fromFunctionError(error);
  return data as T;
}

function toSession(email: string | undefined | null): AdminSession | null {
  return email ? { email } : null;
}

const SETTINGS_COLUMNS =
  'event_name,budget_amount,registration_close_date,exchange_date,organiser_message,timezone,registration_open,draw_generated_at,draw_version,draw_locked,draw_locked_at,updated_at';
const PARTICIPANT_COLUMNS = 'id,full_name,email,preferences,avoid,source,created_at,updated_at';
const NOTIFICATION_COLUMNS =
  'giver_id,notification_status,notification_error,notified_at,notification_method,notification_attempts,last_attempt_at';

// A send that has been "sending" for over 3 minutes was interrupted (for example the
// function timed out). The server treats it as retryable, so show it as failed.
const STALE_SENDING_MS = 3 * 60 * 1000;
function normaliseNotification(row: NotificationInfo): NotificationInfo {
  if (row.notification_status === 'sending' && row.last_attempt_at && Date.now() - Date.parse(row.last_attempt_at) > STALE_SENDING_MS) {
    return { ...row, notification_status: 'failed', notification_error: row.notification_error ?? 'Sending was interrupted. Retry.' };
  }
  return row;
}

export const api: Api = {
  async getPublicEvent() {
    const { data, error } = await getSupabase().rpc('get_public_event');
    if (error) throw fromPostgrest(error);
    const event = data as PublicEvent;
    return { ...event, budget_amount: Number(event.budget_amount) };
  },

  async register(input) {
    const { data, error } = await getSupabase().functions.invoke<RegisterResult>('register', { body: input });
    if (!error) return data as RegisterResult;
    const body = await functionErrorBody(error);
    if (body && typeof body.status === 'string') return body as unknown as RegisterResult;
    throw await fromFunctionError(error);
  },

  async getSession() {
    const { data } = await getSupabase().auth.getSession();
    return toSession(data.session?.user.email);
  },

  onAuthChange(callback) {
    const { data } = getSupabase().auth.onAuthStateChange((_event, session) => callback(toSession(session?.user.email)));
    return () => data.subscription.unsubscribe();
  },

  async signIn(email, password) {
    const { error } = await getSupabase().auth.signInWithPassword({ email: email.trim(), password });
    if (error) {
      if (error.status === 400 || error.code === 'invalid_credentials') {
        throw new ApiError('That email and password combination is not recognised.', 'INVALID_CREDENTIALS');
      }
      if (error.status === 429) throw new ApiError(friendly('RATE_LIMITED'), 'RATE_LIMITED');
      throw new ApiError(error.message, error.code ?? 'AUTH_ERROR');
    }
  },

  async signOut() {
    await getSupabase().auth.signOut();
  },

  async isAdmin() {
    const { data, error } = await getSupabase().rpc('is_admin');
    if (error) throw fromPostgrest(error);
    return data === true;
  },

  async loadDashboard(): Promise<DashboardData> {
    const sb = getSupabase();
    const [settingsRes, eventRes, participantsRes, notificationsRes] = await Promise.all([
      sb.from('event_settings').select(SETTINGS_COLUMNS).eq('id', 1).single(),
      sb.rpc('get_public_event'),
      sb.from('participants').select(PARTICIPANT_COLUMNS).order('created_at', { ascending: true }),
      // Deliberately excludes recipient_id: allocations stay hidden until revealed.
      sb.from('allocations').select(NOTIFICATION_COLUMNS),
    ]);
    for (const res of [settingsRes, eventRes, participantsRes, notificationsRes]) {
      if (res.error) throw fromPostgrest(res.error);
    }
    const settings = settingsRes.data as unknown as EventSettings;
    const notifications: Record<string, NotificationInfo> = {};
    for (const row of (notificationsRes.data ?? []) as NotificationInfo[]) notifications[row.giver_id] = normaliseNotification(row);
    return {
      settings: { ...settings, budget_amount: Number(settings.budget_amount) },
      registrationState: (eventRes.data as PublicEvent).registration_state,
      participants: (participantsRes.data ?? []) as Participant[],
      notifications,
    };
  },

  async revealAllocations() {
    const { data, error } = await getSupabase().from('allocations').select('giver_id,recipient_id');
    if (error) throw fromPostgrest(error);
    const map: Record<string, string> = {};
    for (const row of data ?? []) map[row.giver_id as string] = row.recipient_id as string;
    return map;
  },

  async addParticipant(input: ParticipantInput) {
    const { error } = await getSupabase().from('participants').insert(input);
    if (error) throw fromPostgrest(error);
  },

  async updateParticipant(id, input) {
    const { data, error } = await getSupabase().from('participants').update(input).eq('id', id).select('id');
    if (error) throw fromPostgrest(error);
    if (!data?.length) throw new ApiError(friendly('NOT_FOUND'), 'NOT_FOUND');
  },

  async deleteParticipant(id) {
    const { error } = await getSupabase().from('participants').delete().eq('id', id);
    if (error) throw fromPostgrest(error);
  },

  async updateSettings(input) {
    const { error } = await getSupabase().from('event_settings').update(input).eq('id', 1);
    if (error) throw fromPostgrest(error);
  },

  async setRegistrationOpen(open) {
    const { error } = await getSupabase().from('event_settings').update({ registration_open: open }).eq('id', 1);
    if (error) throw fromPostgrest(error);
  },

  generateDraw() {
    return invoke<{ count: number }>('generate-draw', {});
  },

  sendEmails({ mode, participantId, retryBefore }) {
    return invoke<SendBatchResult>('send-emails', { action: 'send', mode, participantId, retryBefore });
  },

  previewEmail(participantId) {
    return invoke<EmailPreview>('send-emails', { action: 'preview', participantId });
  },

  async markSentManually(participantId) {
    const { error } = await getSupabase().rpc('mark_notification_sent_manually', { p_giver_id: participantId });
    if (error) throw fromPostgrest(error);
  },

  async resetEvent(confirmation) {
    const { error } = await getSupabase().rpc('reset_event', { p_confirmation: confirmation });
    if (error) throw fromPostgrest(error);
  },
};
