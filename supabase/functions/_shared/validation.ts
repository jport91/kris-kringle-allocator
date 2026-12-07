// Shared participant validation. Pure TypeScript with no runtime-specific
// imports, so it runs in the browser (form feedback), in Deno (Edge
// Functions) and in Node (tests). The database repeats these rules as
// CHECK constraints, so nothing invalid can be stored even if this is bypassed.

export interface ParticipantInput {
  full_name: string;
  email: string;
  preferences: string;
  avoid: string | null;
}

export type ParticipantField = keyof ParticipantInput;
export type FieldErrors = Partial<Record<ParticipantField, string>>;

export type ValidationResult =
  | { ok: true; value: ParticipantInput }
  | { ok: false; errors: FieldErrors };

export const LIMITS = {
  nameMin: 2,
  nameMax: 100,
  emailMax: 254,
  preferencesMin: 2,
  preferencesMax: 1000,
  avoidMax: 500,
} as const;

// Deliberately simple: one @, no spaces, a dot in the domain and a TLD of 2+ chars.
// Must stay in step with the participants_email_format CHECK in the migration.
export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

// Control characters other than tab and newline.
const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

export function cleanSingleLine(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.replace(CONTROL_CHARS, '').replace(/\s+/g, ' ').trim();
}

export function cleanMultiLine(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value
    .replace(/\r\n?/g, '\n')
    .replace(CONTROL_CHARS, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function normaliseEmail(value: unknown): string {
  return cleanSingleLine(value).toLowerCase();
}

export function validateParticipant(raw: Record<string, unknown>): ValidationResult {
  const full_name = cleanSingleLine(raw.full_name);
  const email = normaliseEmail(raw.email);
  const preferences = cleanMultiLine(raw.preferences);
  const avoidRaw = cleanMultiLine(raw.avoid);
  const avoid = avoidRaw.length > 0 ? avoidRaw : null;

  const errors: FieldErrors = {};

  if (!full_name) errors.full_name = 'Enter your full name.';
  else if (full_name.length < LIMITS.nameMin) errors.full_name = 'Name is too short.';
  else if (full_name.length > LIMITS.nameMax) errors.full_name = `Keep your name under ${LIMITS.nameMax} characters.`;

  if (!email) errors.email = 'Enter your email address.';
  else if (email.length > LIMITS.emailMax || !EMAIL_PATTERN.test(email))
    errors.email = 'Enter a valid email address, like name@company.com.';

  if (!preferences) errors.preferences = 'Add a few things you would enjoy.';
  else if (preferences.length < LIMITS.preferencesMin) errors.preferences = 'Add a little more detail.';
  else if (preferences.length > LIMITS.preferencesMax)
    errors.preferences = `Keep this under ${LIMITS.preferencesMax} characters.`;

  if (avoid && avoid.length > LIMITS.avoidMax) errors.avoid = `Keep this under ${LIMITS.avoidMax} characters.`;

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, value: { full_name, email, preferences, avoid } };
}
