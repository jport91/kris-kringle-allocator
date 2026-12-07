import { describe, expect, it } from 'vitest';
import { csvCell, participantsToCsv } from '../src/lib/csv';
import type { Participant } from '../src/lib/types';

describe('CSV export', () => {
  it('quotes commas, quotes and newlines', () => {
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('line1\nline2')).toBe('"line1\nline2"');
  });

  it('neutralises spreadsheet formulas (CSV injection)', () => {
    expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvCell('+1')).toBe("'+1");
    expect(csvCell('-2')).toBe("'-2");
    expect(csvCell('@cmd')).toBe("'@cmd");
  });

  it('exports every participant with their notification status', () => {
    const p: Participant = {
      id: '1', full_name: 'John Smith', email: 'john@x.com', preferences: 'Coffee, golf', avoid: 'Nuts',
      source: 'self', created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z',
    };
    const csv = participantsToCsv([p], { '1': { giver_id: '1', notification_status: 'failed', notification_error: 'x', notified_at: null, notification_method: null, notification_attempts: 1, last_attempt_at: null } }, 'Australia/Melbourne');
    const lines = csv.trim().split('\r\n');
    expect(lines[0]).toBe('Name,Email,Gift preferences,Gifts to avoid,Registered,Added by,Notification status');
    expect(lines[1]).toBe('John Smith,john@x.com,"Coffee, golf",Nuts,2026-12-01 11:00,Self,Failed');
  });
});
