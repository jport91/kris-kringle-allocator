// POST /functions/v1/register — public sign-up.
// Validates, rate limits by IP and by email, then inserts through the
// register_participant() database function (which re-checks that registrations are open).
import { DbError, type Db } from '../_shared/db.ts';
import { BodyError, clientIp, corsHeaders, errorResponse, json, readJsonObject, sha256Hex } from '../_shared/http.ts';
import { validateParticipant } from '../_shared/validation.ts';

export interface RegisterConfig {
  db: Db;
  allowedOrigins: string[];
  /** Max sign-ups from one IP per window. Offices share an IP, so keep this generous. */
  ipLimit?: number;
  /** Max attempts for one email address per window. */
  emailLimit?: number;
  windowSeconds?: number;
}

export function createRegisterHandler(config: RegisterConfig) {
  const ipLimit = config.ipLimit ?? 30;
  const emailLimit = config.emailLimit ?? 5;
  const windowSeconds = config.windowSeconds ?? 600;

  return async function handle(req: Request): Promise<Response> {
    const cors = corsHeaders(req, config.allowedOrigins);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (req.method !== 'POST') return errorResponse('METHOD_NOT_ALLOWED', 'Use POST.', 405, cors);

    let body: Record<string, unknown>;
    try {
      body = await readJsonObject(req, 8 * 1024);
    } catch (err) {
      const code = err instanceof BodyError ? err.code : 'INVALID_JSON';
      return errorResponse(code, 'The sign-up form could not be read.', code === 'PAYLOAD_TOO_LARGE' ? 413 : 400, cors);
    }

    // Honeypot: real people never see or fill the "website" field. Pretend it worked.
    if (typeof body.website === 'string' && body.website.trim() !== '') {
      return json({ status: 'ok', full_name: String(body.full_name ?? ''), email: String(body.email ?? '') }, 201, cors);
    }

    const check = validateParticipant(body);
    if (!check.ok) return json({ status: 'invalid', errors: check.errors }, 400, cors);
    const input = check.value;

    try {
      const ipKey = `register:ip:${await sha256Hex(clientIp(req))}`;
      const emailKey = `register:email:${await sha256Hex(input.email)}`;
      const ipOk = await config.db.rpc<boolean>('check_rate_limit', { p_key: ipKey, p_max: ipLimit, p_window_seconds: windowSeconds });
      const emailOk = await config.db.rpc<boolean>('check_rate_limit', {
        p_key: emailKey,
        p_max: emailLimit,
        p_window_seconds: windowSeconds,
      });
      if (!ipOk || !emailOk) return json({ status: 'rate_limited' }, 429, { ...cors, 'Retry-After': String(windowSeconds) });

      const result = await config.db.rpc<{ status: string; reason?: string; full_name?: string; email?: string }>(
        'register_participant',
        { p_full_name: input.full_name, p_email: input.email, p_preferences: input.preferences, p_avoid: input.avoid },
      );

      switch (result.status) {
        case 'ok':
          return json({ status: 'ok', full_name: result.full_name, email: result.email }, 201, cors);
        case 'duplicate':
          return json({ status: 'duplicate' }, 409, cors);
        case 'closed':
          return json({ status: 'closed', reason: result.reason }, 403, cors);
        default:
          return json({ status: 'invalid', errors: {} }, 400, cors);
      }
    } catch (err) {
      console.error('register failed', err instanceof DbError ? `${err.code} ${err.message}` : err);
      return errorResponse('SERVER_ERROR', 'Sign-up failed. Try again in a moment.', 500, cors);
    }
  };
}
