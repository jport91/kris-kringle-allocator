import { useEffect, useRef, useState, type FormEvent } from 'react';
import { LogOut, ShieldAlert } from 'lucide-react';
import { api } from '@/lib/api';
import { ApiError, type AdminSession } from '@/lib/types';
import { HollyMark } from '@/components/festive';
import { SIGNUP_PATH } from '@/lib/paths';
import { Button, Card, Field, Notice, Spinner, TextInput, ToastProvider } from '@/components/ui';
import { Dashboard } from './Dashboard';

type AuthState =
  | { status: 'loading' }
  | { status: 'signed_out' }
  | { status: 'checking'; session: AdminSession }
  | { status: 'not_admin'; session: AdminSession }
  | { status: 'admin'; session: AdminSession }
  | { status: 'error'; message: string };

export function AdminApp() {
  const [auth, setAuth] = useState<AuthState>({ status: 'loading' });
  const currentEmail = useRef<string | null | undefined>(undefined);

  useEffect(() => {
    document.title = 'Organiser | Kris Kringle';
    let cancelled = false;

    async function evaluate(session: AdminSession | null) {
      if (cancelled) return;
      currentEmail.current = session?.email ?? null;
      if (!session) return setAuth({ status: 'signed_out' });
      setAuth({ status: 'checking', session });
      try {
        const ok = await api.isAdmin();
        if (!cancelled) setAuth({ status: ok ? 'admin' : 'not_admin', session });
      } catch (err) {
        if (!cancelled) setAuth({ status: 'error', message: err instanceof Error ? err.message : 'Could not check access.' });
      }
    }

    api.getSession().then(evaluate).catch((err) => setAuth({ status: 'error', message: String(err?.message ?? err) }));
    const unsubscribe = api.onAuthChange((session) => {
      // Token refreshes fire this too; only re-check when the signed-in user changes.
      if ((session?.email ?? null) !== currentEmail.current) void evaluate(session);
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, []);

  return (
    <ToastProvider>
      {auth.status === 'admin' ? (
        <Dashboard email={auth.session.email} onSignOut={() => api.signOut()} />
      ) : (
        <div className="flex min-h-dvh flex-col items-center justify-center bg-parchment px-5 py-12">
          <div className="mb-6 flex items-center gap-2.5">
            <HollyMark className="h-7 w-9" />
            <span className="font-display text-xl text-spruce-900">Kris Kringle</span>
          </div>
          {(auth.status === 'loading' || auth.status === 'checking') && <Spinner className="size-7" />}
          {auth.status === 'signed_out' && <LoginCard />}
          {auth.status === 'not_admin' && (
            <Card className="w-full max-w-sm p-7 text-center">
              <ShieldAlert className="mx-auto size-8 text-holly-600" aria-hidden />
              <h1 className="mt-3 font-display text-xl text-spruce-900">Not an organiser account</h1>
              <p className="mt-2 text-sm leading-relaxed text-moss">
                {auth.session.email} can sign in, but it hasn't been given organiser access. Ask whoever set up the app to
                add it to the admins table.
              </p>
              <Button className="mt-6" icon={<LogOut className="size-4" />} onClick={() => api.signOut()}>
                Sign out
              </Button>
            </Card>
          )}
          {auth.status === 'error' && (
            <Card className="w-full max-w-sm p-7">
              <Notice tone="error">{auth.message}</Notice>
              <Button className="mt-5" onClick={() => window.location.reload()}>
                Try again
              </Button>
            </Card>
          )}
        </div>
      )}
    </ToastProvider>
  );
}

function LoginCard() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!email.trim() || !password) {
      setError('Enter your email and password.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await api.signIn(email, password);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Sign-in failed. Try again.');
      setSubmitting(false);
    }
  }

  return (
    <Card className="w-full max-w-sm p-7 sm:p-8">
      <h1 className="font-display text-2xl text-spruce-900">Organiser sign-in</h1>
      <p className="mt-1.5 text-sm leading-relaxed text-moss">Manage sign-ups, make the draw and send the emails.</p>
      <form className="mt-6 space-y-4" onSubmit={submit} noValidate>
        <Field label="Email">
          {(p) => (
            <TextInput {...p} type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} />
          )}
        </Field>
        <Field label="Password">
          {(p) => (
            <TextInput
              {...p}
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          )}
        </Field>
        {error && <Notice tone="error">{error}</Notice>}
        <Button type="submit" variant="green" size="lg" className="w-full" loading={submitting}>
          Sign in
        </Button>
      </form>
      <p className="mt-6 border-t border-spruce-800/8 pt-4 text-[13px] leading-relaxed text-moss">
        Looking to join the gift exchange?{' '}
        <a href={SIGNUP_PATH} className="font-semibold text-spruce-800 underline decoration-gilt-500 underline-offset-2">
          Go to the sign-up page
        </a>
        .
      </p>
    </Card>
  );
}
