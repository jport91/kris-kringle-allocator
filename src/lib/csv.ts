import type { NotificationInfo, Participant } from './types';

const STATUS_LABELS: Record<string, string> = {
  not_sent: 'Not sent',
  sending: 'Sending',
  sent: 'Sent',
  failed: 'Failed',
};

/**
 * Escapes one CSV cell. Cells that start with =, +, -, @, tab or carriage
 * return are prefixed with an apostrophe so spreadsheet apps don't run them
 * as formulas (CSV injection).
 */
export function csvCell(value: string | number | null | undefined): string {
  let text = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  if (/[",\r\n]/.test(text)) text = `"${text.replace(/"/g, '""')}"`;
  return text;
}

/** "2026-12-01 11:00" in the event's time zone (sorts correctly in spreadsheets). */
export function localTimestamp(iso: string, timeZone: string): string {
  try {
    const parts = Object.fromEntries(
      new Intl.DateTimeFormat('en-GB', {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
        timeZone,
      })
        .formatToParts(new Date(iso))
        .map((part) => [part.type, part.value]),
    );
    return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`;
  } catch {
    return iso;
  }
}

export function participantsToCsv(
  participants: Participant[],
  notifications: Record<string, NotificationInfo>,
  timeZone: string,
): string {
  const header = ['Name', 'Email', 'Gift preferences', 'Gifts to avoid', 'Registered', 'Added by', 'Notification status'];
  const rows = participants.map((p) => {
    const status = notifications[p.id]?.notification_status ?? 'not_sent';
    const registered = localTimestamp(p.created_at, timeZone);
    return [
      p.full_name,
      p.email,
      p.preferences,
      p.avoid ?? '',
      registered,
      p.source === 'admin' ? 'Organiser' : 'Self',
      STATUS_LABELS[status] ?? status,
    ];
  });
  return [header, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

export function downloadCsv(filename: string, csv: string): void {
  // BOM so Excel opens UTF-8 names correctly.
  const blob = new Blob(['﻿', csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
