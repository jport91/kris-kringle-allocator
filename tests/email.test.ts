import { describe, expect, it } from 'vitest';
import { buildKrisKringleEmail, EMAIL_SUBJECT, formatBudget, formatLongDate, splitPreferences } from '@shared/email.ts';

const event = { event_name: 'Kris Kringle 2026', budget_amount: 25, exchange_date: '2026-12-16' };

describe('buildKrisKringleEmail', () => {
  it('matches the requested wording', () => {
    const { subject, text } = buildKrisKringleEmail(event, {
      giver_name: 'Sarah Mitchell',
      recipient_name: 'John Smith',
      recipient_preferences: 'Coffee, Chocolate, Golf accessories',
      recipient_avoid: 'Nuts',
    });
    expect(subject).toBe('Your Kris Kringle Recipient Is Here! 🎅');
    expect(subject).toBe(EMAIL_SUBJECT);
    expect(text).toContain(
      [
        'Hi Sarah,',
        '',
        'The Kris Kringle draw is complete!',
        '',
        'Your secret recipient is: John Smith',
        '',
        'Their gift preferences:',
        '- Coffee',
        '- Chocolate',
        '- Golf accessories',
        '',
        'Items to avoid: Nuts',
        '',
        'Gift budget: $25',
        '',
        'Gift exchange date: 16 December 2026',
        '',
        'Remember to keep your recipient a secret!',
        '',
        'Merry Christmas!',
      ].join('\n'),
    );
  });

  it('contains only the assigned recipient, never other participants', () => {
    const { text, html } = buildKrisKringleEmail(event, {
      giver_name: 'Sarah Mitchell',
      recipient_name: 'John Smith',
      recipient_preferences: 'Tea',
      recipient_avoid: null,
    });
    expect(text).not.toContain('@');
    expect(html).toContain('John Smith');
    expect(text).toContain('Items to avoid: None listed');
  });

  it('escapes HTML in every user-supplied field', () => {
    const { html } = buildKrisKringleEmail(
      { ...event, event_name: '<b>Party</b>' },
      {
        giver_name: '<script>alert(1)</script>',
        recipient_name: '"><img src=x onerror=alert(1)>',
        recipient_preferences: '<a href="javascript:x">click</a>',
        recipient_avoid: "it's <nuts>",
      },
    );
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img src=x');
    expect(html).not.toContain('<a href="javascript');
    expect(html).not.toContain('<b>Party</b>');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('it&#39;s &lt;nuts&gt;');
  });

  it('handles a missing exchange date', () => {
    const { text } = buildKrisKringleEmail({ ...event, exchange_date: null }, {
      giver_name: 'A B', recipient_name: 'C D', recipient_preferences: 'Socks', recipient_avoid: null,
    });
    expect(text).toContain('Gift exchange date: To be confirmed');
  });
});

describe('formatting', () => {
  it('formats budgets', () => {
    expect(formatBudget(25)).toBe('$25');
    expect(formatBudget('30.00')).toBe('$30');
    expect(formatBudget(25.5)).toBe('$25.50');
  });
  it('formats dates without time zone drift', () => {
    expect(formatLongDate('2026-12-16')).toBe('16 December 2026');
    expect(formatLongDate('2026-01-01')).toBe('1 January 2026');
  });
  it('splits preference lists but keeps sentences whole', () => {
    expect(splitPreferences('coffee; chocolate\n- golf')).toEqual(['Coffee', 'Chocolate', 'Golf']);
    expect(splitPreferences('I love anything to do with gardening')).toEqual(['I love anything to do with gardening']);
  });
});
