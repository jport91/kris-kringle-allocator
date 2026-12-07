import { formatBudget } from '@shared/email.ts';
import type { RegistrationState } from './types';

export { formatBudget };

function parseDateOnly(isoDate: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) return null;
  return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
}

/** "2026-12-23" -> "Wednesday 23 December" (adds the year when it isn't the current one). */
export function formatEventDate(isoDate: string | null, withWeekday = true): string | null {
  if (!isoDate) return null;
  const date = parseDateOnly(isoDate);
  if (!date) return isoDate;
  const showYear = date.getUTCFullYear() !== new Date().getFullYear();
  return new Intl.DateTimeFormat('en-AU', {
    weekday: withWeekday ? 'long' : undefined,
    day: 'numeric',
    month: 'long',
    year: showYear ? 'numeric' : undefined,
    timeZone: 'UTC',
  })
    .format(date)
    .replace(',', '');
}

/** Timestamp -> "7 Dec, 2:14 pm" in the event's time zone. */
export function formatTimestamp(iso: string | null, timeZone?: string): string {
  if (!iso) return '';
  const date = new Date(iso);
  try {
    return new Intl.DateTimeFormat('en-AU', {
      day: 'numeric',
      month: 'short',
      hour: 'numeric',
      minute: '2-digit',
      timeZone,
    }).format(date);
  } catch {
    return date.toLocaleString('en-AU');
  }
}

/** Timestamp -> "7 Dec 2026" in the event's time zone. */
export function formatShortDate(iso: string, timeZone?: string): string {
  try {
    return new Intl.DateTimeFormat('en-AU', { day: 'numeric', month: 'short', year: 'numeric', timeZone }).format(new Date(iso));
  } catch {
    return new Date(iso).toLocaleDateString('en-AU');
  }
}

export function registrationSummary(state: RegistrationState, closeDate: string | null): { open: boolean; detail: string } {
  switch (state) {
    case 'open':
      return { open: true, detail: closeDate ? `Closes end of ${formatEventDate(closeDate)}` : 'No closing date set' };
    case 'closed_manual':
      return { open: false, detail: 'Closed by the organiser' };
    case 'closed_date':
      return { open: false, detail: `Closing date passed (${formatEventDate(closeDate, false)})` };
    case 'closed_draw':
      return { open: false, detail: 'Closed because the draw has been made' };
  }
}

export const TIMEZONES = [
  'Australia/Melbourne',
  'Australia/Sydney',
  'Australia/Brisbane',
  'Australia/Adelaide',
  'Australia/Darwin',
  'Australia/Perth',
  'Australia/Hobart',
  'Pacific/Auckland',
  'Europe/London',
  'America/New_York',
  'America/Los_Angeles',
  'Asia/Singapore',
];
