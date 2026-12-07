import { lazy, Suspense } from 'react';
import { RegisterPage } from './pages/RegisterPage';
import { supabaseConfigured } from './lib/supabase';
import { Spinner } from './components/ui';

// The organiser dashboard lives at /admin and is loaded only when visited.
const AdminApp = lazy(() => import('./pages/admin/AdminApp').then((m) => ({ default: m.AdminApp })));

function isAdminPath(pathname: string) {
  const path = pathname.replace(/\/+$/, '');
  return path === '/admin' || path.startsWith('/admin/');
}

export function App() {
  if (!supabaseConfigured) return <NotConfigured />;
  if (isAdminPath(window.location.pathname)) {
    return (
      <Suspense
        fallback={
          <div className="flex min-h-dvh items-center justify-center">
            <Spinner className="size-7" />
          </div>
        }
      >
        <AdminApp />
      </Suspense>
    );
  }
  return <RegisterPage />;
}

function NotConfigured() {
  return (
    <div className="flex min-h-dvh items-center justify-center bg-parchment px-6">
      <div className="max-w-md rounded-2xl bg-white p-8 shadow-card ring-1 ring-spruce-800/8">
        <h1 className="font-display text-2xl text-spruce-900">Almost there</h1>
        <p className="mt-2 text-sm leading-relaxed text-moss">
          This build doesn't know which Supabase project to use. Set <code>VITE_SUPABASE_URL</code> and{' '}
          <code>VITE_SUPABASE_PUBLISHABLE_KEY</code> in your hosting provider's environment variables, then redeploy.
        </p>
      </div>
    </div>
  );
}
