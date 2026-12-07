import { parseAllowedOrigins } from '../_shared/http.ts';
import { createServiceClient, createServiceDb, createTokenVerifier, env, envNumber } from '../_shared/supabase.ts';
import { createSendEmailsHandler } from './handler.ts';

const client = createServiceClient();

Deno.serve(
  createSendEmailsHandler({
    db: createServiceDb(client),
    verifyAccessToken: createTokenVerifier(client),
    allowedOrigins: parseAllowedOrigins(env('ALLOWED_ORIGINS')),
    resendApiKey: env('RESEND_API_KEY'),
    emailFrom: env('EMAIL_FROM'),
    emailReplyTo: env('EMAIL_REPLY_TO'),
    batchSize: envNumber('EMAIL_BATCH_SIZE', 10),
    delayMs: envNumber('EMAIL_SEND_DELAY_MS', 250),
  }),
);
