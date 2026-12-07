// POST /functions/v1/generate-draw — organiser only.
// Computes a uniform random derangement with a secure RNG, then saves it with
// commit_draw(), which verifies it and rejects stale or concurrent attempts.
import { requireAdmin, type AdminAuthDeps } from '../_shared/auth.ts';
import { DbError, httpStatusForDbError } from '../_shared/db.ts';
import { createAllocations, DrawError, secureRandomInt, type RandomInt } from '../_shared/derangement.ts';
import { corsHeaders, errorResponse, json } from '../_shared/http.ts';

export interface GenerateDrawConfig extends AdminAuthDeps {
  allowedOrigins: string[];
  randomInt?: RandomInt;
}

const MESSAGES: Record<string, string> = {
  DRAW_LOCKED: 'Emails have already gone out, so the draw is locked.',
  DRAW_CHANGED: 'The draw was changed at the same time from another window. Refresh and try again.',
  NOT_ENOUGH_PARTICIPANTS: 'You need at least two participants to make the draw.',
  PARTICIPANTS_CHANGED: 'Participants changed while the draw was being made. Try again.',
};

export function createGenerateDrawHandler(config: GenerateDrawConfig) {
  return async function handle(req: Request): Promise<Response> {
    const cors = corsHeaders(req, config.allowedOrigins);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (req.method !== 'POST') return errorResponse('METHOD_NOT_ALLOWED', 'Use POST.', 405, cors);

    try {
      const auth = await requireAdmin(req, config);
      if (!auth.ok) return errorResponse(auth.code, auth.message, auth.status, cors);

      for (let attempt = 1; attempt <= 3; attempt++) {
        const snapshot = await config.db.rpc<{ participant_ids: string[]; draw_version: number; draw_locked: boolean }>('draw_snapshot');
        if (snapshot.draw_locked) return errorResponse('DRAW_LOCKED', MESSAGES.DRAW_LOCKED, 409, cors);
        if (snapshot.participant_ids.length < 2) {
          return errorResponse('NOT_ENOUGH_PARTICIPANTS', MESSAGES.NOT_ENOUGH_PARTICIPANTS, 400, cors);
        }

        const pairs = createAllocations(snapshot.participant_ids, config.randomInt ?? secureRandomInt);
        try {
          const result = await config.db.rpc<{ count: number; draw_version: number }>('commit_draw', {
            p_pairs: pairs,
            p_expected_version: snapshot.draw_version,
          });
          return json({ count: result.count, draw_version: result.draw_version }, 200, cors);
        } catch (err) {
          if (err instanceof DbError && err.message === 'PARTICIPANTS_CHANGED' && attempt < 3) continue;
          throw err;
        }
      }
      return errorResponse('PARTICIPANTS_CHANGED', MESSAGES.PARTICIPANTS_CHANGED, 409, cors);
    } catch (err) {
      if (err instanceof DrawError) {
        return errorResponse(err.code, MESSAGES[err.code] ?? 'The draw could not be made.', 400, cors);
      }
      if (err instanceof DbError && MESSAGES[err.message]) {
        return errorResponse(err.message, MESSAGES[err.message], httpStatusForDbError(err), cors);
      }
      console.error('generate-draw failed', err instanceof DbError ? `${err.code} ${err.message}` : err);
      return errorResponse('SERVER_ERROR', 'The draw could not be made. Try again.', 500, cors);
    }
  };
}
