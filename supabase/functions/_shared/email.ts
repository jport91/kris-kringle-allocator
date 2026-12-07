// Kris Kringle notification email (subject, plain text and HTML).
// Pure TypeScript: used by the send-emails Edge Function and by tests.
// Every user-supplied value is HTML-escaped before it reaches the HTML body.

export interface EmailEventInfo {
  event_name: string;
  budget_amount: number | string;
  exchange_date: string | null; // YYYY-MM-DD
}

export interface EmailAssignment {
  giver_name: string;
  recipient_name: string;
  recipient_preferences: string;
  recipient_avoid: string | null;
}

export interface RenderedEmail {
  subject: string;
  text: string;
  html: string;
}

export const EMAIL_SUBJECT = 'Your Kris Kringle Recipient Is Here! 🎅';

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function firstName(fullName: string): string {
  const trimmed = fullName.trim();
  return trimmed.split(/\s+/)[0] || trimmed;
}

export function formatBudget(amount: number | string): string {
  const value = typeof amount === 'string' ? Number(amount) : amount;
  if (!Number.isFinite(value)) return String(amount);
  const whole = Math.abs(value - Math.round(value)) < 0.005;
  return new Intl.NumberFormat('en-AU', {
    style: 'currency',
    currency: 'AUD',
    currencyDisplay: 'narrowSymbol',
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: whole ? 0 : 2,
  }).format(value);
}

/** "2026-12-23" -> "23 December 2026" (date-only, no time zone shift). */
export function formatLongDate(isoDate: string | null): string | null {
  if (!isoDate) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) return isoDate;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return new Intl.DateTimeFormat('en-AU', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(date);
}

/**
 * Splits "Coffee, chocolate; golf accessories" or one-per-line text into
 * list items. Returns a single item when the text reads as a sentence.
 */
export function splitPreferences(text: string): string[] {
  const parts = text
    .split(/\r?\n|[,;•]/)
    .map((part) => part.replace(/^[\s\-*–·]+/, '').trim())
    .filter(Boolean);
  if (parts.length <= 1 || parts.some((part) => part.length > 80)) return [text.trim()];
  return parts.map((part) => part.charAt(0).toUpperCase() + part.slice(1));
}

export function buildKrisKringleEmail(event: EmailEventInfo, assignment: EmailAssignment): RenderedEmail {
  const greetingName = firstName(assignment.giver_name);
  const preferences = splitPreferences(assignment.recipient_preferences);
  const avoid = assignment.recipient_avoid?.trim() || 'None listed';
  const budget = formatBudget(event.budget_amount);
  const exchangeDate = formatLongDate(event.exchange_date) ?? 'To be confirmed';

  const text = [
    `Hi ${greetingName},`,
    '',
    'The Kris Kringle draw is complete!',
    '',
    `Your secret recipient is: ${assignment.recipient_name}`,
    '',
    'Their gift preferences:',
    ...preferences.map((item) => `- ${item}`),
    '',
    `Items to avoid: ${avoid}`,
    '',
    `Gift budget: ${budget}`,
    '',
    `Gift exchange date: ${exchangeDate}`,
    '',
    'Remember to keep your recipient a secret!',
    '',
    'Merry Christmas!',
    '',
    '--',
    event.event_name,
  ].join('\n');

  const e = escapeHtml;
  const listItems = preferences
    .map((item) => `<li style="margin:0 0 6px 0;padding:0;">${e(item)}</li>`)
    .join('');

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<title>${e(EMAIL_SUBJECT)}</title>
</head>
<body style="margin:0;padding:0;background-color:#FBF6EC;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">Your secret recipient for ${e(event.event_name)} is inside. Keep it to yourself!</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#FBF6EC;">
<tr><td align="center" style="padding:32px 16px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;background-color:#ffffff;border-radius:18px;overflow:hidden;border:1px solid #eadfc8;">
<tr><td style="background-color:#173B2C;padding:28px 32px 24px 32px;">
<p style="margin:0 0 6px 0;font-family:Georgia,'Times New Roman',serif;font-size:14px;line-height:20px;color:#e2c88d;">&#10022; ${e(event.event_name)}</p>
<h1 style="margin:0;font-family:Georgia,'Times New Roman',serif;font-size:26px;line-height:32px;font-weight:normal;color:#FBF6EC;">The Kris Kringle draw is complete!</h1>
</td></tr>
<tr><td style="height:4px;background-color:#C59A3D;line-height:4px;font-size:0;">&nbsp;</td></tr>
<tr><td style="padding:28px 32px 8px 32px;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:24px;color:#1E2420;">
<p style="margin:0 0 18px 0;">Hi ${e(greetingName)},</p>
<p style="margin:0 0 10px 0;">Your secret recipient is:</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 22px 0;">
<tr><td style="background-color:#FBF6EC;border:1px solid #e2c88d;border-radius:12px;padding:16px 20px;font-family:Georgia,'Times New Roman',serif;font-size:24px;line-height:30px;color:#173B2C;">${e(assignment.recipient_name)}</td></tr>
</table>
<p style="margin:0 0 8px 0;font-weight:bold;color:#173B2C;">Their gift preferences</p>
<ul style="margin:0 0 18px 0;padding:0 0 0 20px;">${listItems}</ul>
<p style="margin:0 0 18px 0;"><strong style="color:#173B2C;">Items to avoid:</strong> ${e(avoid)}</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 22px 0;border-top:1px solid #eadfc8;border-bottom:1px solid #eadfc8;">
<tr>
<td width="50%" style="padding:14px 0;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:20px;color:#5b6b61;">Gift budget<br><span style="font-family:Georgia,'Times New Roman',serif;font-size:20px;line-height:28px;color:#1E2420;">${e(budget)}</span></td>
<td width="50%" style="padding:14px 0;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:20px;color:#5b6b61;">Gift exchange date<br><span style="font-family:Georgia,'Times New Roman',serif;font-size:20px;line-height:28px;color:#1E2420;">${e(exchangeDate)}</span></td>
</tr>
</table>
<p style="margin:0 0 8px 0;color:#B4232C;font-weight:bold;">Remember to keep your recipient a secret!</p>
<p style="margin:0 0 28px 0;">Merry Christmas!</p>
</td></tr>
<tr><td style="padding:16px 32px 24px 32px;border-top:1px solid #f0e7d4;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:18px;color:#8a8f8b;">You're receiving this because you signed up for ${e(event.event_name)}. Only you have been sent this name.</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;

  return { subject: EMAIL_SUBJECT, text, html };
}
