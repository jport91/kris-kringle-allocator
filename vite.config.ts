import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath, URL } from 'node:url';

// BASE_PATH lets the same code run at a domain root (Cloudflare Pages, default "/")
// or under a sub-path such as GitHub Pages ("/kris-kringle-allocator/").
const base = process.env.BASE_PATH ?? '/';

// Hosts like GitHub Pages can't send security headers, so production builds also
// carry the Content-Security-Policy as a <meta> tag (dev server is left alone so
// hot reload keeps working). public/_headers sets the same policy, plus framing
// protection, where the host supports it.
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self' data:",
  "img-src 'self' data:",
  "connect-src 'self' https://*.supabase.co wss://*.supabase.co",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join('; ');

const cspMeta: Plugin = {
  name: 'csp-meta',
  apply: 'build',
  transformIndexHtml: () => [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: CSP }, injectTo: 'head-prepend' }],
};

export default defineConfig({
  base,
  plugins: [react(), tailwindcss(), cspMeta],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
      '@shared': fileURLToPath(new URL('./supabase/functions/_shared', import.meta.url)),
    },
  },
});
