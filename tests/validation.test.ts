import { describe, expect, it } from 'vitest';
import { validateParticipant } from '@shared/validation.ts';

describe('validateParticipant', () => {
  it('accepts and normalises a valid sign-up', () => {
    const r = validateParticipant({
      full_name: '  Sarah   Mitchell ',
      email: ' Sarah.Mitchell@Company.COM.au ',
      preferences: ' Coffee,  chocolate\r\n\r\n\r\n golf ',
      avoid: '   ',
    });
    expect(r).toEqual({
      ok: true,
      value: { full_name: 'Sarah Mitchell', email: 'sarah.mitchell@company.com.au', preferences: 'Coffee, chocolate\n\ngolf', avoid: null },
    });
  });

  it('requires name, email and preferences', () => {
    const r = validateParticipant({});
    expect(r.ok).toBe(false);
    if (!r.ok) expect(Object.keys(r.errors).sort()).toEqual(['email', 'full_name', 'preferences']);
  });

  it.each(['plainaddress', 'a@b', 'a@b.c', 'two words@x.com', 'a@@b.com', '@example.com'])('rejects email %s', (email) => {
    const r = validateParticipant({ full_name: 'Al Smith', email, preferences: 'Books' });
    expect(r.ok).toBe(false);
  });

  it('enforces length limits', () => {
    const long = validateParticipant({ full_name: 'x'.repeat(101), email: 'a@b.co', preferences: 'y'.repeat(1001), avoid: 'z'.repeat(501) });
    expect(long.ok).toBe(false);
    if (!long.ok) expect(Object.keys(long.errors).sort()).toEqual(['avoid', 'full_name', 'preferences']);
  });

  it('strips control characters and ignores non-string input', () => {
    const r = validateParticipant({ full_name: 'Bo\u0000b Lee', email: 'bob@x.io', preferences: ['array'] as unknown as string });
    expect(r.ok).toBe(false);
    const ok = validateParticipant({ full_name: 'Bo\u0007b Lee', email: 'bob@x.io', preferences: 'Tea' });
    expect(ok.ok && ok.value.full_name).toBe('Bob Lee');
  });
});
