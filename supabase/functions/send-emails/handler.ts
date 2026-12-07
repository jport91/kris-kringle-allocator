// POST /functions/v1/send-emails — organiser only.
//   { action: 'send', mode: 'pending' | 'failed' | 'one', participantId?, retryBefore? }
//     (retryBefore: pass back the retry_before from the first response so a
//     'failed' round retries each failure once, using the server's clock.)
//     Claims a small batch, emails each giver their own recipient only, records
//     each result, and returns { sent, failed, remaining, results }. The
//     dashboard calls again while remaining > 0, so large lists never time out.
//   { action: 'preview', participantId }
//     Returns the rendered email for the manual copy option. Sends nothing.
import { requireAdmin, type AdminAuthDeps } from '../_shared/auth.ts';
import { DbError, httpStatusForDbError } from '../_shared/db.ts';
import { buildKrisKringleEmail, type EmailEventInfo } from '../_shared/email.ts';
import { BodyError, corsHeaders, errorResponse, json, readJsonObject } from '../_shared/http.ts';
import { sendViaResend, type FetchLike, type OutgoingEmail, type SendOutcome } from '../_shared/resend.ts';

export interface SendEmailsConfig extends AdminAuthDeps {
  allowedOrigins: string[];
  resendApiKey?: string;
  emailFrom?: string;
  emailReplyTo?: string;
  batchSize?: number;
  /** Pause between emails, to stay under the email provider's rate limit. */
  delayMs?: number;
  fetchImpl?: FetchLike;
  sendEmail?: (email: OutgoingEmail) => Promise<SendOutcome>;
  sleep?: (ms: number) => Promise<void>;
}

interface NotificationItem {
  giver_id: string;
  giver_name: string;
  giver_email: string;
  recipient_name: string;
  recipient_preferences: string;
  recipient_avoid: string | null;
  attempt: number;
  draw_version: number;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const MESSAGES: Record<string, string> = {
  NO_DRAW: 'Generate the draw before sending emails.',
  NOT_FOUND: 'That participant has no allocation. Refresh the page.',
  INVALID_MODE: 'Unknown send option.',
};

export function createSendEmailsHandler(config: SendEmailsConfig) {
  const batchSize = config.batchSize ?? 10;
  const delayMs = config.delayMs ?? 250;
  const sleep = config.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const send =
    config.sendEmail ??
    ((email: OutgoingEmail) => sendViaResend(config.resendApiKey ?? '', email, config.fetchImpl ?? fetch));

  function render(event: EmailEventInfo, item: NotificationItem) {
    return buildKrisKringleEmail(event, {
      giver_name: item.giver_name,
      recipient_name: item.recipient_name,
      recipient_preferences: item.recipient_preferences,
      recipient_avoid: item.recipient_avoid,
    });
  }

  async function sendWithRetry(email: OutgoingEmail): Promise<SendOutcome> {
    const first = await send(email);
    if (first.ok || !first.retryable) return first;
    await sleep(Math.min(first.retryAfterMs ?? 1000, 5000));
    return send(email);
  }

  return async function handle(req: Request): Promise<Response> {
    const cors = corsHeaders(req, config.allowedOrigins);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (req.method !== 'POST') return errorResponse('METHOD_NOT_ALLOWED', 'Use POST.', 405, cors);

    try {
      const auth = await requireAdmin(req, config);
      if (!auth.ok) return errorResponse(auth.code, auth.message, auth.status, cors);

      let body: Record<string, unknown>;
      try {
        body = await readJsonObject(req);
      } catch (err) {
        return errorResponse(err instanceof BodyError ? err.code : 'INVALID_JSON', 'Invalid request.', 400, cors);
      }

      const participantId = typeof body.participantId === 'string' ? body.participantId : undefined;
      if (participantId !== undefined && !UUID.test(participantId)) {
        return errorResponse('INVALID_REQUEST', 'Invalid participant id.', 400, cors);
      }

      if (body.action === 'preview') {
        if (!participantId) return errorResponse('INVALID_REQUEST', 'participantId is required.', 400, cors);
        const payload = await config.db.rpc<{ event: EmailEventInfo; item: NotificationItem }>('get_notification_payload', {
          p_giver_id: participantId,
        });
        const rendered = render(payload.event, payload.item);
        return json({ to: payload.item.giver_email, ...rendered }, 200, cors);
      }

      if (body.action !== 'send') return errorResponse('INVALID_REQUEST', 'Unknown action.', 400, cors);

      const mode = body.mode;
      if (mode !== 'pending' && mode !== 'failed' && mode !== 'one') {
        return errorResponse('INVALID_MODE', MESSAGES.INVALID_MODE, 400, cors);
      }
      if (mode === 'one' && !participantId) return errorResponse('INVALID_REQUEST', 'participantId is required.', 400, cors);

      // Check configuration before claiming, so a missing key never locks the draw.
      if (!config.sendEmail && (!config.resendApiKey || !config.emailFrom)) {
        return errorResponse(
          'EMAIL_NOT_CONFIGURED',
          'Email sending is not set up yet. Add RESEND_API_KEY and EMAIL_FROM to your Edge Function secrets.',
          500,
          cors,
        );
      }

      const retryBefore =
        typeof body.retryBefore === 'string' && !Number.isNaN(Date.parse(body.retryBefore))
          ? new Date(body.retryBefore).toISOString()
          : new Date().toISOString();

      const claim = await config.db.rpc<{ event: EmailEventInfo; items: NotificationItem[]; remaining: number }>(
        'claim_notifications',
        {
          p_mode: mode,
          p_giver_id: mode === 'one' ? participantId : null,
          p_limit: mode === 'one' ? 1 : batchSize,
          p_retry_before: retryBefore,
        },
      );

      const results: { participant_id: string; status: 'sent' | 'failed'; error?: string }[] = [];
      for (const [index, item] of claim.items.entries()) {
        if (index > 0) await sleep(delayMs);
        let outcome: SendOutcome;
        try {
          const rendered = render(claim.event, item);
          outcome = await sendWithRetry({
            from: config.emailFrom ?? '',
            to: item.giver_email,
            replyTo: config.emailReplyTo || undefined,
            idempotencyKey: `kk-${item.giver_id}-v${item.draw_version}-a${item.attempt}`,
            ...rendered,
          });
        } catch (err) {
          outcome = { ok: false, retryable: false, error: err instanceof Error ? err.message : String(err) };
        }
        await config.db.rpc('record_notification_result', {
          p_giver_id: item.giver_id,
          p_success: outcome.ok,
          p_error: outcome.ok ? null : outcome.error,
          p_provider_id: outcome.ok ? outcome.id : null,
        });
        results.push(
          outcome.ok
            ? { participant_id: item.giver_id, status: 'sent' }
            : { participant_id: item.giver_id, status: 'failed', error: outcome.error },
        );
      }

      return json(
        {
          sent: results.filter((r) => r.status === 'sent').length,
          failed: results.filter((r) => r.status === 'failed').length,
          remaining: mode === 'one' ? 0 : claim.remaining,
          retry_before: retryBefore,
          results,
        },
        200,
        cors,
      );
    } catch (err) {
      if (err instanceof DbError && MESSAGES[err.message]) {
        return errorResponse(err.message, MESSAGES[err.message], httpStatusForDbError(err), cors);
      }
      console.error('send-emails failed', err instanceof DbError ? `${err.code} ${err.message}` : err);
      return errorResponse('SERVER_ERROR', 'Emails could not be sent. Try again.', 500, cors);
    }
  };
}
