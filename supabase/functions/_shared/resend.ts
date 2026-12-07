// Minimal Resend client (https://resend.com/docs/api-reference/emails/send-email).
// Uses fetch directly so there is no SDK dependency to keep up to date.

export interface OutgoingEmail {
  from: string;
  to: string;
  subject: string;
  html: string;
  text: string;
  replyTo?: string;
  idempotencyKey?: string;
}

export type SendOutcome =
  | { ok: true; id: string }
  | { ok: false; error: string; retryable: boolean; status?: number; retryAfterMs?: number };

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

export const RESEND_ENDPOINT = 'https://api.resend.com/emails';

export async function sendViaResend(apiKey: string, email: OutgoingEmail, fetchImpl: FetchLike = fetch): Promise<SendOutcome> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${apiKey}`,
    'Content-Type': 'application/json',
  };
  if (email.idempotencyKey) headers['Idempotency-Key'] = email.idempotencyKey.slice(0, 256);

  const body: Record<string, unknown> = {
    from: email.from,
    to: [email.to],
    subject: email.subject,
    html: email.html,
    text: email.text,
  };
  if (email.replyTo) body.reply_to = email.replyTo;

  let response: Response;
  try {
    response = await fetchImpl(RESEND_ENDPOINT, { method: 'POST', headers, body: JSON.stringify(body) });
  } catch (err) {
    return { ok: false, retryable: true, error: `Could not reach the email service: ${err instanceof Error ? err.message : String(err)}` };
  }

  let payload: Record<string, unknown> = {};
  try {
    payload = (await response.json()) as Record<string, unknown>;
  } catch {
    /* non-JSON body */
  }

  if (response.ok && typeof payload.id === 'string') return { ok: true, id: payload.id };

  const message = typeof payload.message === 'string' ? payload.message : `Email service returned HTTP ${response.status}`;
  const retryAfterSeconds = Number(response.headers.get('retry-after'));
  return {
    ok: false,
    status: response.status,
    retryable: response.status === 429 || response.status >= 500,
    retryAfterMs: Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0 ? retryAfterSeconds * 1000 : undefined,
    error: message,
  };
}
