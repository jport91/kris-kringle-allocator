/* eslint-disable @typescript-eslint/no-explicit-any */
// Tests for the Google Sheets edition (google-sheets-version/KrisKringle.gs),
// run against in-memory stand-ins for Sheets, Forms, Gmail and triggers.
import { beforeEach, describe, expect, it } from 'vitest';
import { GoogleEnv, formatDate } from './fake-google';

let g: GoogleEnv;

const person = (i: number, extra: Partial<{ name: string; email: string; prefs: string; avoid: string }> = {}) => ({
  name: `Person ${i}`,
  email: `person${i}@company.com.au`,
  prefs: `Coffee, idea ${i}`,
  ...extra,
});

function setUpWith(count: number) {
  g.run('setUp');
  for (let i = 1; i <= count; i++) g.submit(person(i));
}

/** Every giver appears once, every recipient once, nobody has themselves, and everyone is included. */
function expectValidDraw(expectedCount: number) {
  const draw = g.draw();
  expect(draw).toHaveLength(expectedCount);
  const ids = new Set(g.people().filter((p) => p['Email status'] !== 'Not in draw').map((p) => p['ID (filled in automatically)']));
  expect(new Set(draw.map((d) => d['Giver ID']))).toEqual(ids);
  expect(new Set(draw.map((d) => d['Recipient ID']))).toEqual(ids);
  for (const d of draw) expect(d['Giver ID']).not.toBe(d['Recipient ID']);
}

beforeEach(() => {
  g = new GoogleEnv();
});

describe('setup', () => {
  it('creates the sheets, a published form with the right questions, and triggers', () => {
    g.run('onOpen');
    expect(g.ui.menus[0].name).toBe('🎄 Kris Kringle');
    g.run('setUp');

    expect(g.ss.getSheets().map((s) => s.getName())).toEqual(['Participants', 'Settings', 'Draw (secret)', 'Form responses 1']);
    expect(g.sheet('Draw (secret)').isSheetHidden()).toBe(true);
    expect(g.sheet('Participants').hiddenColumns).toEqual([10]);
    expect(g.ss.tz).toBe('Australia/Melbourne');

    const form = g.form;
    expect(form.published).toBe(true);
    expect(form.accepting).toBe(true);
    expect(form.title).toBe('Kris Kringle 2026');
    expect(form.items.map((i) => [i.title, i.required, i.validation.rules])).toEqual([
      ['Full name', true, ['max:100']],
      ['Work email', true, ['email']],
      ['Gift preferences and interests', true, ['max:1000']],
      ['Gifts or items to avoid', false, ['max:500']],
    ]);
    expect(form.description).toContain('Spend up to $25');
    expect(form.description).toContain('Sign up by Wednesday 9 December');
    expect(form.description).toContain('Gift exchange: Wednesday 16 December');

    expect(g.triggers.filter((t) => t.fn === 'onKrisKringleFormSubmit')).toHaveLength(1);
    expect(g.ui.dialogs[0].html).toContain('https://forms.gle/form1');
  });

  it('closes sign-ups at the end of the closing day, Melbourne time', () => {
    g.run('setUp');
    const close = g.triggers.find((t) => t.fn === 'closeSignupsAutomatically');
    if (Date.now() < Date.parse('2026-12-09T12:59:59Z')) {
      expect(close?.at?.toISOString()).toBe('2026-12-09T12:59:59.000Z'); // 11:59:59 pm AEDT
    } else {
      expect(close).toBeUndefined(); // date already passed: form is closed instead
      expect(g.form.accepting).toBe(false);
    }
  });

  it('can be run again without duplicating the form, questions or triggers', () => {
    g.run('setUp');
    g.run('setUp');
    expect(g.forms).toHaveLength(1);
    expect(g.form.items).toHaveLength(4);
    expect(g.triggers.filter((t) => t.fn === 'onKrisKringleFormSubmit')).toHaveLength(1);
  });

  it('applies Settings changes to the form and reschedules closing', () => {
    g.run('setUp');
    const settings = g.sheet('Settings');
    const future = new Date(Date.now() + 5 * 86400000);
    const ymd = formatDate(future, 'Australia/Melbourne', 'yyyy-MM-dd');
    settings.getRange(2, 2).setValue('Office Party KK');
    settings.getRange(3, 2).setValue(30);
    settings.getRange(4, 2).setValue(ymd);
    settings.getRange(6, 2).setValue('Gifts under the tree by 9am!');
    g.run('applySettings');
    expect(g.form.title).toBe('Office Party KK');
    expect(g.form.description).toContain('Spend up to $30');
    expect(g.form.description).toContain('Gifts under the tree by 9am!');
    const close = g.triggers.filter((t) => t.fn === 'closeSignupsAutomatically');
    expect(close).toHaveLength(1);
    expect(formatDate(close[0].at!, 'Australia/Melbourne', 'yyyy-MM-dd')).toBe(ymd);
  });
});

describe('sign-ups', () => {
  it('adds each sign-up to Participants, cleaned up', () => {
    g.run('setUp');
    g.submit({ name: '  Sarah   Mitchell ', email: ' Sarah.Mitchell@Company.com.au ', prefs: 'Coffee, chocolate', avoid: 'Nuts' });
    const [row] = g.people();
    expect(row).toMatchObject({
      Name: 'Sarah Mitchell',
      Email: 'sarah.mitchell@company.com.au',
      'Gift preferences': 'Coffee, chocolate',
      'Gifts to avoid': 'Nuts',
      'Added by': 'Form',
    });
    expect(row['ID (filled in automatically)']).toBeTruthy();
  });

  it('prevents duplicate registrations: the same email (any case) updates the existing entry', () => {
    g.run('setUp');
    g.submit(person(1));
    g.submit(person(2));
    g.submit({ name: 'Person One', email: 'PERSON1@company.com.au', prefs: 'Tea instead' });
    const people = g.people();
    expect(people).toHaveLength(2);
    expect(people[0]).toMatchObject({ Name: 'Person One', 'Gift preferences': 'Tea instead' });
    expect(people[0].Notes).toMatch(/Updated their details/);
  });

  it('ignores a submission with no email', () => {
    g.run('setUp');
    g.submit({ name: 'Nobody', email: '   ', prefs: 'x' });
    expect(g.people()).toHaveLength(0);
  });

  it('closed sign-ups: the form refuses responses after closing, manually or on schedule', () => {
    setUpWith(2);
    g.run('closeSignups');
    expect(g.submit(person(3))).toBe(false);
    g.ui.answers.push('YES');
    g.run('reopenSignups');
    expect(g.submit(person(3))).toBe(true);
    g.run('closeSignupsAutomatically');
    expect(g.form.accepting).toBe(false);
    expect(g.people()).toHaveLength(3);
  });
});

describe('the draw', () => {
  it('two participants simply swap', () => {
    setUpWith(2);
    g.run('generateDraw');
    expectValidDraw(2);
    const [a, b] = g.draw();
    expect(a['Recipient ID']).toBe(b['Giver ID']);
    expect(b['Recipient ID']).toBe(a['Giver ID']);
  });

  it.each([3, 5, 7, 11, 21])('odd number: %i participants', (n) => {
    setUpWith(n);
    for (let i = 0; i < 5; i++) {
      g.ui.answers.push('YES');
      g.run('generateDraw');
      expectValidDraw(n);
    }
  });

  it.each([4, 6, 10, 20])('even number: %i participants', (n) => {
    setUpWith(n);
    g.run('generateDraw');
    expectValidDraw(n);
  });

  it('closes sign-ups, hides allocations, and marks everyone "Not sent"', () => {
    setUpWith(4);
    g.run('generateDraw');
    expect(g.form.accepting).toBe(false);
    expect(g.sheet('Draw (secret)').isSheetHidden()).toBe(true);
    expect(g.people().every((p) => p['Email status'] === 'Not sent')).toBe(true);
    expect(g.ui.last().title).toBe('Draw made');
  });

  it('needs at least two participants', () => {
    setUpWith(1);
    g.run('generateDraw');
    expect(g.ui.last().title).toBe('Not enough people');
    expect(g.draw()).toHaveLength(0);
  });

  it('does nothing if the organiser says no', () => {
    setUpWith(3);
    g.ui.answers.push('NO');
    g.run('generateDraw');
    expect(g.draw()).toHaveLength(0);
    expect(g.form.accepting).toBe(true);
  });

  it('refuses to draw while the participant list has problems', () => {
    setUpWith(3);
    const sheet = g.sheet('Participants');
    sheet.getRange(3, 2).setValue('PERSON1@company.com.au'); // organiser typed a duplicate
    sheet.getRange(4, 3).setValue(''); // missing preferences
    g.run('generateDraw');
    expect(g.ui.last().title).toBe('Fix these in the Participants sheet first');
    expect(g.ui.last().message).toContain('same email as row 2');
    expect(g.ui.last().message).toContain('gift preferences are missing');
    expect(g.draw()).toHaveLength(0);
  });

  it('includes people the organiser typed in directly', () => {
    setUpWith(2);
    g.sheet('Participants').appendRow(['Manual Mary', 'Mary@Company.com.au', 'Books', '', '', '', '', '', '', '']);
    g.run('generateDraw');
    expectValidDraw(3);
    const mary = g.people().find((p) => p.Name === 'Manual Mary')!;
    expect(mary).toMatchObject({ Email: 'mary@company.com.au', 'Added by': 'Organiser' });
    expect(mary['ID (filled in automatically)']).toBeTruthy();
    expect(mary.Registered).toBeInstanceOf(Date);
  });

  it('can be regenerated before emails are sent', () => {
    setUpWith(6);
    g.run('generateDraw');
    g.ui.answers.push('YES');
    g.run('generateDraw');
    expect(g.ui.alerts.some((a) => a.message.startsWith('Replace the current draw?'))).toBe(true);
    expectValidDraw(6);
  });

  it('a sign-up after an unsent draw clears it so it must be regenerated', () => {
    setUpWith(3);
    g.run('generateDraw');
    g.form.accepting = true; // e.g. reopened
    g.submit(person(4));
    expect(g.draw()).toHaveLength(0);
    expect(g.people()[3].Notes).toMatch(/draw was cleared/);
  });

  it('is uniform over all derangements (n = 4 has 9; chi-square)', () => {
    const counts = new Map<string, number>();
    const trials = 18000;
    for (let i = 0; i < trials; i++) {
      const key = (g.run('kkDerangement_', 4) as number[]).join('');
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    expect(counts.size).toBe(9);
    const expected = trials / 9;
    const chi = [...counts.values()].reduce((s, c) => s + (c - expected) ** 2 / expected, 0);
    expect(chi).toBeLessThan(42.7); // p = 1e-6 critical value for 8 degrees of freedom
  });
});

describe('emails', () => {
  it('sends each person one email naming only their own recipient, then locks the draw', () => {
    setUpWith(5);
    g.sheet('Participants').getRange(3, 4).setValue('Nuts');
    g.run('generateDraw');
    g.run('sendEmails');

    expect(g.sentMail).toHaveLength(5);
    const people = g.people();
    const byId = Object.fromEntries(people.map((p) => [p['ID (filled in automatically)'], p]));
    for (const d of g.draw()) {
      const giver = byId[d['Giver ID']];
      const recipient = byId[d['Recipient ID']];
      const mail = g.sentMail.find((m) => m.to === giver.Email);
      expect(mail.subject).toBe('Your Kris Kringle Recipient Is Here! 🎅');
      expect(mail.name).toBe('Kris Kringle');
      expect(mail.body).toContain(`Hi Person,`);
      expect(mail.body).toContain(`Your secret recipient is: ${recipient.Name}`);
      expect(mail.body).toContain(`Items to avoid: ${recipient['Gifts to avoid'] || 'None listed'}`);
      expect(mail.body).toContain('Gift budget: $25');
      expect(mail.body).toContain('Gift exchange date: 16 December 2026');
      for (const other of people) {
        if (other !== recipient) expect(mail.body).not.toContain(`recipient is: ${other.Name}`);
      }
      expect(mail.htmlBody).toContain(recipient.Name);
    }
    expect(people.every((p) => p['Email status'] === 'Sent' && p['Sent at'] instanceof Date)).toBe(true);
    expect(g.props.get('KK_DRAW_LOCKED')).toBe('yes');
  });

  it('matches the requested email wording exactly', () => {
    const settings = { eventName: 'Kris Kringle 2026', budget: 25, exchangeDate: '2026-12-16', timezone: 'Australia/Melbourne' };
    const email = g.run<any>('kkBuildEmail_', settings, {
      giverName: 'Sarah Mitchell',
      recipientName: 'John Smith',
      recipientPrefs: 'Coffee, Chocolate, Golf accessories',
      recipientAvoid: 'Nuts',
    });
    expect(email.text).toContain(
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

  it('escapes HTML typed into the form', () => {
    const settings = { eventName: '<b>KK</b>', budget: 25, exchangeDate: null, timezone: 'Australia/Melbourne' };
    const email = g.run<any>('kkBuildEmail_', settings, {
      giverName: '<script>x</script>',
      recipientName: '"><img src=x onerror=alert(1)>',
      recipientPrefs: '<a href="javascript:1">hi</a>',
      recipientAvoid: null,
    });
    expect(email.html).not.toMatch(/<script>|<img src=x|<a href="javascript|<b>KK<\/b>/);
    expect(email.text).toContain('Gift exchange date: To be confirmed');
  });

  it('failed notifications are marked red with the reason, and can be retried without changing the draw', () => {
    setUpWith(5);
    g.run('generateDraw');
    const drawBefore = JSON.stringify(g.draw());
    g.failingAddresses.add('person2@company.com.au');
    g.failingAddresses.add('person4@company.com.au');
    g.run('sendEmails');

    let people = g.people();
    expect(people.map((p) => p['Email status'])).toEqual(['Sent', 'Failed', 'Sent', 'Failed', 'Sent']);
    expect(people[1].Notes).toBe('Email failed: Invalid email: person2@company.com.au');
    expect(g.ui.last().title).toBe('Some emails failed');

    // The organiser can't regenerate now.
    g.run('generateDraw');
    expect(g.ui.last().title).toBe('The draw is locked');

    // Fix one address, retry: only the failed ones are attempted.
    g.sheet('Participants').getRange(3, 2).setValue('person2.fixed@company.com.au');
    g.sentMail = [];
    g.run('retryFailedEmails');
    expect(g.sentMail.map((m) => m.to)).toEqual(['person2.fixed@company.com.au']);
    people = g.people();
    expect(people.map((p) => p['Email status'])).toEqual(['Sent', 'Sent', 'Sent', 'Failed', 'Sent']);
    expect(JSON.stringify(g.draw())).toBe(drawBefore);
  });

  it('resends to one selected person with the same recipient', () => {
    setUpWith(4);
    g.run('generateDraw');
    g.run('sendEmails');
    const firstMail = g.sentMail.find((m) => m.to === 'person3@company.com.au');
    g.sentMail = [];
    g.ss.select('Participants', 4); // row 4 = Person 3
    g.run('resendSelected');
    expect(g.sentMail).toHaveLength(1);
    expect(g.sentMail[0].to).toBe('person3@company.com.au');
    expect(g.sentMail[0].body).toBe(firstMail.body);
  });

  it('asks the organiser to pick a row first', () => {
    setUpWith(3);
    g.run('generateDraw');
    g.ss.select('Settings', 3);
    g.run('resendSelected');
    expect(g.ui.last().title).toBe('Select a person first');
    expect(g.sentMail).toHaveLength(0);
  });

  it('manual copy-email backup shows the exact email, and can be marked as sent', () => {
    setUpWith(3);
    g.sheet('Participants').getRange(2, 1).setValue('Zoë <O\'Brien>');
    g.run('generateDraw');
    g.ss.select('Participants', 3);
    g.run('copyEmailForSelected');
    const dialog = g.ui.dialogs[g.ui.dialogs.length - 1];
    expect(dialog.title).toBe('Email for Person 2');
    expect(dialog.html).toContain('Your secret recipient is:');
    expect(dialog.html).not.toContain('<O\'Brien>');

    g.run('markSelectedAsSent');
    const row = g.people()[1];
    expect(row['Email status']).toBe('Sent');
    expect(row.Notes).toBe('Sent manually by the organiser');
    expect(g.props.get('KK_DRAW_LOCKED')).toBe('yes');
  });

  it('respects the daily Gmail limit and sends the rest later', () => {
    setUpWith(5);
    g.run('generateDraw');
    g.quota = 2;
    g.run('sendEmails');
    expect(g.ui.alerts.some((a) => a.message.includes('can only send 2 more emails today'))).toBe(true);
    expect(g.sentMail).toHaveLength(2);
    expect(g.people().filter((p) => p['Email status'] === 'Not sent')).toHaveLength(3);
    g.quota = 100;
    g.run('sendEmails');
    expect(g.sentMail).toHaveLength(5);
    expect(new Set(g.sentMail.map((m) => m.to)).size).toBe(5);
  });

  it('sends a test email only to the organiser, without locking anything', () => {
    setUpWith(3);
    g.run('generateDraw');
    g.run('sendTestEmail');
    expect(g.sentMail).toHaveLength(1);
    expect(g.sentMail[0]).toMatchObject({ to: 'organiser@gmail.com', subject: '[TEST] Your Kris Kringle Recipient Is Here! 🎅' });
    expect(g.sentMail[0].body).toContain('Sample Person');
    expect(g.props.has('KK_DRAW_LOCKED')).toBe(false);
  });

  it('sign-ups after emails go out are kept out of the draw, and sending still works', () => {
    setUpWith(3);
    g.run('generateDraw');
    g.run('sendEmails');
    g.form.accepting = true;
    g.submit(person(9));
    const late = g.people()[3];
    expect(late['Email status']).toBe('Not in draw');
    g.run('sendEmails');
    expect(g.ui.last().title).toBe('Nothing to send');
  });

  it('refuses to send if someone in the draw was deleted from the sheet', () => {
    setUpWith(4);
    g.run('generateDraw');
    g.sheet('Participants').getRange(3, 1, 1, 10).clearContent();
    g.run('sendEmails');
    expect(g.ui.last().title).toBe('The draw is out of date');
    expect(g.sentMail).toHaveLength(0);
  });

  it('blocks simultaneous runs', () => {
    setUpWith(3);
    g.lockAvailable = false;
    g.run('generateDraw');
    expect(g.ui.last().title).toBe('Busy');
    g.run('sendEmails');
    expect(g.ui.last().title).toBe('Busy');
    expect(g.draw()).toHaveLength(0);
  });
});

describe('status and reset', () => {
  it('shows the four summary figures', () => {
    setUpWith(4);
    g.run('generateDraw');
    g.failingAddresses.add('person1@company.com.au');
    g.run('sendEmails');
    g.run('showStatus');
    const msg = g.ui.last().message;
    expect(msg).toContain('Total participants: 4');
    expect(msg).toContain('Registration: Closed');
    expect(msg).toContain('Allocation: Locked');
    expect(msg).toContain('Notifications: 3 of 4 sent, 1 failed');
  });

  it('requires typing RESET exactly, then clears everything and reopens sign-ups', () => {
    setUpWith(4);
    g.run('generateDraw');
    g.run('sendEmails');

    g.ui.promptAnswers.push({ button: 'OK', text: 'reset' });
    g.run('startNewEvent');
    expect(g.people()).toHaveLength(4);

    g.ui.promptAnswers.push({ button: 'CANCEL', text: 'RESET' });
    g.run('startNewEvent');
    expect(g.people()).toHaveLength(4);

    g.ui.promptAnswers.push({ button: 'OK', text: 'RESET' });
    g.run('startNewEvent');
    expect(g.people()).toHaveLength(0);
    expect(g.draw()).toHaveLength(0);
    expect(g.sheet('Form responses 1').getLastRow()).toBe(1);
    expect(g.props.has('KK_DRAW_LOCKED')).toBe(false);
    expect(g.form.accepting).toBe(true);
    expect(g.form.responses).toBe(0);

    // A fresh event works end to end.
    g.submit(person(1));
    g.submit(person(2));
    g.run('generateDraw');
    expectValidDraw(2);
  });

  it('reopening is refused once emails have gone out', () => {
    setUpWith(3);
    g.run('generateDraw');
    g.run('sendEmails');
    g.run('reopenSignups');
    expect(g.ui.last().title).toBe('Sign-ups stay closed');
    expect(g.form.accepting).toBe(false);
  });
});
