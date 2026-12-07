import { parseAllowedOrigins } from '../_shared/http.ts';
import { createServiceClient, createServiceDb, createTokenVerifier, env } from '../_shared/supabase.ts';
import { createGenerateDrawHandler } from './handler.ts';

const client = createServiceClient();

Deno.serve(
  createGenerateDrawHandler({
    db: createServiceDb(client),
    verifyAccessToken: createTokenVerifier(client),
    allowedOrigins: parseAllowedOrigins(env('ALLOWED_ORIGINS')),
  }),
);
