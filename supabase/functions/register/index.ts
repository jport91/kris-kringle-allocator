import { parseAllowedOrigins } from '../_shared/http.ts';
import { createServiceClient, createServiceDb, env, envNumber } from '../_shared/supabase.ts';
import { createRegisterHandler } from './handler.ts';

const client = createServiceClient();

Deno.serve(
  createRegisterHandler({
    db: createServiceDb(client),
    allowedOrigins: parseAllowedOrigins(env('ALLOWED_ORIGINS')),
    ipLimit: envNumber('REGISTER_LIMIT_PER_IP', 30),
    emailLimit: envNumber('REGISTER_LIMIT_PER_EMAIL', 5),
    windowSeconds: envNumber('REGISTER_LIMIT_WINDOW_SECONDS', 600),
  }),
);
