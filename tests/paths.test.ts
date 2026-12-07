import { describe, expect, it } from 'vitest';
import { isAdminPath } from '../src/lib/paths';

describe('isAdminPath', () => {
  it('works at a domain root (Cloudflare Pages)', () => {
    expect(isAdminPath('/admin', '/')).toBe(true);
    expect(isAdminPath('/admin/', '/')).toBe(true);
    expect(isAdminPath('/', '/')).toBe(false);
    expect(isAdminPath('/administrator', '/')).toBe(false);
  });

  it('works under a sub-path (GitHub Pages)', () => {
    const base = '/kris-kringle-allocator/';
    expect(isAdminPath('/kris-kringle-allocator/admin', base)).toBe(true);
    expect(isAdminPath('/kris-kringle-allocator/admin/', base)).toBe(true);
    expect(isAdminPath('/kris-kringle-allocator/admin/index.html', base)).toBe(true);
    expect(isAdminPath('/kris-kringle-allocator/', base)).toBe(false);
    expect(isAdminPath('/kris-kringle-allocator', base)).toBe(false);
  });
});
