// The app can be hosted at a domain root (Cloudflare Pages: https://kk.pages.dev/)
// or under a sub-path (GitHub Pages: https://you.github.io/kris-kringle-allocator/).
// Vite's BASE_URL holds that prefix, so every link and route goes through here.

/** Path of the public sign-up page, e.g. "/" or "/kris-kringle-allocator/". */
export const SIGNUP_PATH = import.meta.env.BASE_URL;

/** Full sign-up link to share with staff. */
export function signupUrl(): string {
  return new URL(SIGNUP_PATH, window.location.origin).href;
}

/** True when the path (minus the base prefix) is the organiser dashboard. */
export function isAdminPath(pathname: string, base: string = import.meta.env.BASE_URL): boolean {
  const prefix = base.replace(/\/+$/, '');
  let path = pathname;
  if (prefix && prefix !== '.' && path.startsWith(prefix)) path = path.slice(prefix.length);
  path = path.replace(/\/+$/, '').replace(/\/index\.html$/, '');
  return path === '/admin' || path.startsWith('/admin/');
}
