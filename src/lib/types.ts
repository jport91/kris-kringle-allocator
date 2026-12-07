import type { FieldErrors, ParticipantInput } from '@shared/validation.ts';

export type { FieldErrors, ParticipantInput };

export type RegistrationState = 'open' | 'closed_manual' | 'closed_date' | 'closed_draw';

export interface PublicEvent {
  event_name: string;
  budget_amount: number;
  registration_close_date: string | null; // YYYY-MM-DD
  exchange_date: string | null; // YYYY-MM-DD
  organiser_message: string | null;
  timezone: string;
  registration_state: RegistrationState;
}

export interface EventSettings {
  event_name: string;
  budget_amount: number;
  registration_close_date: string | null;
  exchange_date: string | null;
  organiser_message: string | null;
  timezone: string;
  registration_open: boolean;
  draw_generated_at: string | null;
  draw_version: number;
  draw_locked: boolean;
  draw_locked_at: string | null;
  updated_at: string;
}

export type SettingsInput = Pick<
  EventSettings,
  'event_name' | 'budget_amount' | 'registration_close_date' | 'exchange_date' | 'organiser_message' | 'timezone'
>;

export interface Participant {
  id: string;
  full_name: string;
  email: string;
  preferences: string;
  avoid: string | null;
  source: 'self' | 'admin';
  created_at: string;
  updated_at: string;
}

export type NotificationStatus = 'not_sent' | 'sending' | 'sent' | 'failed';

export interface NotificationInfo {
  giver_id: string;
  notification_status: NotificationStatus;
  notification_error: string | null;
  notified_at: string | null;
  notification_method: 'email' | 'manual' | null;
  notification_attempts: number;
  last_attempt_at: string | null;
}

export interface DashboardData {
  settings: EventSettings;
  registrationState: RegistrationState;
  participants: Participant[];
  notifications: Record<string, NotificationInfo>;
}

export type RegisterResult =
  | { status: 'ok'; full_name: string; email: string }
  | { status: 'duplicate' }
  | { status: 'closed'; reason: RegistrationState }
  | { status: 'invalid'; errors: FieldErrors }
  | { status: 'rate_limited' };

export type SendMode = 'pending' | 'failed' | 'one';

export interface SendBatchResult {
  sent: number;
  failed: number;
  remaining: number;
  /** Server time marking the start of a retry round; pass back on the next call. */
  retry_before: string;
  results: { participant_id: string; status: 'sent' | 'failed'; error?: string }[];
}

export interface EmailPreview {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export interface AdminSession {
  email: string;
}

export interface Api {
  getPublicEvent(): Promise<PublicEvent>;
  register(input: ParticipantInput & { website?: string }): Promise<RegisterResult>;

  getSession(): Promise<AdminSession | null>;
  onAuthChange(callback: (session: AdminSession | null) => void): () => void;
  signIn(email: string, password: string): Promise<void>;
  signOut(): Promise<void>;
  isAdmin(): Promise<boolean>;

  loadDashboard(): Promise<DashboardData>;
  revealAllocations(): Promise<Record<string, string>>;
  addParticipant(input: ParticipantInput): Promise<void>;
  updateParticipant(id: string, input: ParticipantInput): Promise<void>;
  deleteParticipant(id: string): Promise<void>;
  updateSettings(input: SettingsInput): Promise<void>;
  setRegistrationOpen(open: boolean): Promise<void>;
  generateDraw(): Promise<{ count: number }>;
  sendEmails(options: { mode: SendMode; participantId?: string; retryBefore?: string }): Promise<SendBatchResult>;
  previewEmail(participantId: string): Promise<EmailPreview>;
  markSentManually(participantId: string): Promise<void>;
  resetEvent(confirmation: string): Promise<void>;
}

/** Error with a stable code and a message that is safe to show to the organiser. */
export class ApiError extends Error {
  constructor(
    message: string,
    public readonly code: string = 'UNKNOWN',
    public readonly fieldErrors?: FieldErrors,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}
