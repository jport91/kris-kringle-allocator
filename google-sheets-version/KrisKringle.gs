/**
 * Kris Kringle: Google Sheets edition
 * ===================================
 * A Google Form for sign-ups, and this spreadsheet for everything else:
 * the participant list, a secure random draw, and one email per person
 * sent from your own Google account.
 *
 * SET UP (about 5 minutes)
 *   1. Create a new, blank Google Sheet.
 *   2. Extensions → Apps Script. Delete everything in Code.gs, paste this whole
 *      file in, and click Save (the disk icon).
 *   3. Go back to the spreadsheet tab and reload the page.
 *   4. Use the new menu: 🎄 Kris Kringle → 1. Set up (first time).
 *      Google asks you to authorise the script. It's your own script, so choose
 *      your account → Advanced → Go to (unsafe) → Allow.
 *   5. Set up creates the sign-up form and shows you the link to share.
 *
 * Everything else is in the 🎄 Kris Kringle menu.
 */

/* ------------------------------------------------------------------------- */
/* Constants                                                                  */
/* ------------------------------------------------------------------------- */

const KK = {
  MENU: '🎄 Kris Kringle',
  SETTINGS_SHEET: 'Settings',
  PEOPLE_SHEET: 'Participants',
  DRAW_SHEET: 'Draw (secret)',

  // Form question titles. The form-submit handler looks answers up by these.
  Q_NAME: 'Full name',
  Q_EMAIL: 'Work email',
  Q_PREFS: 'Gift preferences and interests',
  Q_AVOID: 'Gifts or items to avoid',

  PROP_FORM_ID: 'KK_FORM_ID',
  PROP_LOCKED: 'KK_DRAW_LOCKED',

  SUBJECT: 'Your Kris Kringle Recipient Is Here! 🎅',

  STATUS: {
    NOT_SENT: 'Not sent',
    SENT: 'Sent',
    FAILED: 'Failed',
    NOT_IN_DRAW: 'Not in draw',
  },

  LIMITS: { name: 100, email: 254, prefs: 1000, avoid: 500 },
};

// Participants sheet columns (1-based).
const COL = { NAME: 1, EMAIL: 2, PREFS: 3, AVOID: 4, REGISTERED: 5, ADDED_BY: 6, STATUS: 7, SENT_AT: 8, NOTES: 9, ID: 10 };
const PEOPLE_HEADERS = [
  'Name', 'Email', 'Gift preferences', 'Gifts to avoid', 'Registered',
  'Added by', 'Email status', 'Sent at', 'Notes', 'ID (filled in automatically)',
];
const DRAW_HEADERS = ['Giver', 'Buying for', 'Giver ID', 'Recipient ID', 'Drawn at'];

// [label in column A, default value, help text]
const SETTING_ROWS = [
  ['Event name', 'Kris Kringle 2026', 'Shown on the form and in every email.'],
  ['Gift budget ($)', 25, 'The spending limit, in dollars.'],
  ['Sign-ups close (end of day)', '2026-12-09', 'The form closes automatically at 11:59 pm on this day.'],
  ['Gift exchange date', '2026-12-16', 'Shown on the form and in the emails.'],
  ['Message from the organiser', '', 'Optional. Shown at the top of the form.'],
  ['Email sender name', 'Kris Kringle', 'The name emails appear to come from. They are sent from your Google account.'],
  ['Reply-to email', '', 'Optional. Where replies go, for example your work email.'],
  ['Time zone', 'Australia/Melbourne', 'Used for the closing time.'],
];

/* ------------------------------------------------------------------------- */
/* Menu                                                                       */
/* ------------------------------------------------------------------------- */

function onOpen() {
  const ui = SpreadsheetApp.getUi();
  ui.createMenu(KK.MENU)
    .addItem('1. Set up (first time)', 'setUp')
    .addSeparator()
    .addItem('Show status', 'showStatus')
    .addItem('Show sign-up link', 'showSignupLink')
    .addItem('Apply Settings changes to the form', 'applySettings')
    .addItem('Close sign-ups now', 'closeSignups')
    .addItem('Reopen sign-ups', 'reopenSignups')
    .addSeparator()
    .addItem('Generate Kris Kringle Draw', 'generateDraw')
    .addItem('Show allocations', 'showAllocations')
    .addItem('Hide allocations', 'hideAllocations')
    .addSeparator()
    .addItem('Send a test email to me', 'sendTestEmail')
    .addItem('Send Kris Kringle Emails', 'sendEmails')
    .addItem('Retry failed emails', 'retryFailedEmails')
    .addSubMenu(
      ui.createMenu('Selected person')
        .addItem('Resend their email', 'resendSelected')
        .addItem('Copy their email (to send yourself)', 'copyEmailForSelected')
        .addItem('Mark their email as sent', 'markSelectedAsSent'),
    )
    .addSeparator()
    .addItem('Start a new event…', 'startNewEvent')
    .addToUi();
}

/* ------------------------------------------------------------------------- */
/* Set up                                                                     */
/* ------------------------------------------------------------------------- */

function setUp() {
  const ui = SpreadsheetApp.getUi();
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  kkEnsureSettingsSheet_(ss);
  const settings = kkReadSettings_();
  kkTrySetTimeZone_(ss, settings.timezone);
  const people = kkEnsurePeopleSheet_(ss);
  kkEnsureDrawSheet_(ss);

  let form = kkGetForm_();
  const isNew = !form;
  if (isNew) {
    form = FormApp.create(settings.eventName);
    kkAddQuestions_(form);
    form.setDestination(FormApp.DestinationType.SPREADSHEET, ss.getId());
    PropertiesService.getDocumentProperties().setProperty(KK.PROP_FORM_ID, form.getId());
    form.setAcceptingResponses(true);
  }
  kkApplySettingsToForm_(form, settings);
  kkInstallTriggers_(ss, settings);
  kkTidySheetOrder_(ss);
  ss.setActiveSheet(people);

  kkShowLinkDialog_(form, isNew ? 'Set up complete' : 'Set up checked');
}

function showSignupLink() {
  const form = kkRequireForm_();
  if (form) kkShowLinkDialog_(form, 'Sign-up link');
}

function applySettings() {
  const form = kkRequireForm_();
  if (!form) return;
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const settings = kkReadSettings_();
  kkTrySetTimeZone_(ss, settings.timezone);
  kkApplySettingsToForm_(form, settings);
  kkInstallTriggers_(ss, settings);
  SpreadsheetApp.getUi().alert(
    'Form updated',
    'The form now shows the event name, budget, dates and message from the Settings sheet.' +
      (settings.closeDate ? `\n\nSign-ups close automatically at the end of ${kkLongDate_(settings.closeDate, settings.timezone, true)}.` : ''),
    SpreadsheetApp.getUi().ButtonSet.OK,
  );
}

/* ------------------------------------------------------------------------- */
/* Form submissions                                                           */
/* ------------------------------------------------------------------------- */

/** Runs on every form submission (installed by Set up). */
function onKrisKringleFormSubmit(e) {
  const lock = LockService.getDocumentLock();
  lock.waitLock(30000);
  try {
    const answers = (e && e.namedValues) || {};
    const get = (q) => (answers[q] && answers[q][0]) || '';
    const input = kkCleanInput_({ name: get(KK.Q_NAME), email: get(KK.Q_EMAIL), prefs: get(KK.Q_PREFS), avoid: get(KK.Q_AVOID) });
    if (!input.email) return;

    const sheet = kkPeopleSheet_();
    const people = kkReadPeople_();
    const locked = kkIsLocked_(people);
    const drawExists = kkReadDraw_().length > 0;
    const now = new Date();
    const existing = people.find((p) => p.email === input.email);

    if (existing) {
      // Duplicate email: keep one entry, updated with the latest answers.
      sheet.getRange(existing.row, COL.NAME).setValue(input.name || existing.name);
      sheet.getRange(existing.row, COL.PREFS).setValue(input.prefs || existing.prefs);
      sheet.getRange(existing.row, COL.AVOID).setValue(input.avoid);
      const note = locked
        ? 'Changed their details after emails went out. Resend their giver\'s email if it matters.'
        : `Updated their details on ${kkShortDate_(now)}`;
      sheet.getRange(existing.row, COL.NOTES).setValue(note);
      return;
    }

    let status = '';
    let note = '';
    if (locked) {
      status = KK.STATUS.NOT_IN_DRAW;
      note = 'Signed up after the emails went out, so not in the draw.';
    } else if (drawExists) {
      kkClearDraw_();
      note = 'Joined after the draw was made. The draw was cleared, so generate it again.';
    }
    sheet.appendRow([input.name, input.email, input.prefs, input.avoid, now, 'Form', status, '', note, kkNewId_()]);
  } finally {
    lock.releaseLock();
  }
}

/** Time-driven trigger installed for the end of the closing date. */
function closeSignupsAutomatically() {
  const form = kkGetForm_();
  if (form) form.setAcceptingResponses(false);
}

function closeSignups() {
  const form = kkRequireForm_();
  if (!form) return;
  form.setAcceptingResponses(false);
  SpreadsheetApp.getUi().alert('Sign-ups closed', 'The form no longer accepts sign-ups. You can still add people yourself in the Participants sheet.', SpreadsheetApp.getUi().ButtonSet.OK);
}

function reopenSignups() {
  const ui = SpreadsheetApp.getUi();
  const form = kkRequireForm_();
  if (!form) return;
  const people = kkReadPeople_();
  if (kkIsLocked_(people)) {
    ui.alert('Sign-ups stay closed', 'Emails have already gone out, so new people couldn\'t be added to the draw.\n\nTo run a new event, use Start a new event.', ui.ButtonSet.OK);
    return;
  }
  if (kkReadDraw_().length > 0) {
    const answer = ui.alert('Reopen sign-ups?', 'The draw has already been made. Anyone who signs up now will clear it, and you\'ll need to generate it again.', ui.ButtonSet.YES_NO);
    if (answer !== ui.Button.YES) return;
  }
  const settings = kkReadSettings_();
  form.setAcceptingResponses(true);
  const closesAt = kkCloseInstant_(settings);
  const note = closesAt && closesAt.getTime() < Date.now()
    ? '\n\nThe closing date in Settings has already passed, so the form won\'t close by itself. Change the date and use "Apply Settings changes to the form", or close it from the menu.'
    : '';
  ui.alert('Sign-ups open', 'The form accepts sign-ups again.' + note, ui.ButtonSet.OK);
}

/* ------------------------------------------------------------------------- */
/* The draw                                                                   */
/* ------------------------------------------------------------------------- */

function generateDraw() {
  const ui = SpreadsheetApp.getUi();
  const lock = LockService.getDocumentLock();
  if (!lock.tryLock(10000)) {
    ui.alert('Busy', 'Another Kris Kringle action is still running. Try again in a moment.', ui.ButtonSet.OK);
    return;
  }
  try {
    const people = kkPrepareParticipants_();
    if (!people) return;
    if (kkIsLocked_(people)) {
      ui.alert('The draw is locked', 'Emails have already gone out, so the draw can\'t be changed.\n\nTo resend someone\'s email, select their row and use Selected person → Resend their email.', ui.ButtonSet.OK);
      return;
    }
    const inDraw = people.filter((p) => p.status !== KK.STATUS.NOT_IN_DRAW);
    if (inDraw.length < 2) {
      ui.alert('Not enough people', 'You need at least two participants to make the draw.', ui.ButtonSet.OK);
      return;
    }
    const replacing = kkReadDraw_().length > 0;
    const question = replacing
      ? `Replace the current draw? All ${inDraw.length} people get a new random recipient. No emails have gone out, so nobody will notice.`
      : `Make the draw for ${inDraw.length} people?\n\nEveryone gets one secret recipient, nobody draws themselves, and sign-ups close.`;
    if (ui.alert('Generate Kris Kringle Draw', question, ui.ButtonSet.YES_NO) !== ui.Button.YES) return;

    const pairs = kkAllocate_(inDraw.map((p) => p.id));
    const byId = {};
    inDraw.forEach((p) => (byId[p.id] = p));
    const now = new Date();
    kkWriteDraw_(pairs.map((pair) => [byId[pair.giver].name, byId[pair.recipient].name, pair.giver, pair.recipient, now]));

    const sheet = kkPeopleSheet_();
    inDraw.forEach((p) => sheet.getRange(p.row, COL.STATUS, 1, 3).setValues([[KK.STATUS.NOT_SENT, '', '']]));

    const form = kkGetForm_();
    if (form) form.setAcceptingResponses(false);

    ui.alert(
      'Draw made',
      `${inDraw.length} people each have one secret recipient. The allocations are in the hidden "${KK.DRAW_SHEET}" sheet ` +
        '(🎄 Kris Kringle → Show allocations if you need them).\n\nSign-ups are now closed.\n\n' +
        'Next: Send a test email to me, then Send Kris Kringle Emails.',
      ui.ButtonSet.OK,
    );
  } finally {
    lock.releaseLock();
  }
}

function showAllocations() {
  const ui = SpreadsheetApp.getUi();
  const answer = ui.alert('Show allocations?', 'This shows who is buying for whom. If you\'re in the draw yourself, it will also show who has you.', ui.ButtonSet.YES_NO);
  if (answer !== ui.Button.YES) return;
  const sheet = kkDrawSheet_();
  sheet.showSheet();
  SpreadsheetApp.getActiveSpreadsheet().setActiveSheet(sheet);
}

function hideAllocations() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  ss.setActiveSheet(kkPeopleSheet_());
  kkDrawSheet_().hideSheet();
}

/* ------------------------------------------------------------------------- */
/* Emails                                                                     */
/* ------------------------------------------------------------------------- */

function sendEmails() {
  kkSendBatch_('pending');
}

function retryFailedEmails() {
  kkSendBatch_('failed');
}

function resendSelected() {
  const person = kkSelectedPerson_();
  if (!person) return;
  kkSendBatch_('one', person.id);
}

function sendTestEmail() {
  const ui = SpreadsheetApp.getUi();
  const me = Session.getEffectiveUser().getEmail();
  const settings = kkReadSettings_();
  const email = kkBuildEmail_(settings, {
    giverName: 'Organiser',
    recipientName: 'Sample Person',
    recipientPrefs: 'Coffee, chocolate, golf accessories',
    recipientAvoid: 'Nuts',
  });
  MailApp.sendEmail(kkMailOptions_(settings, me, '[TEST] ' + email.subject, email));
  ui.alert('Test email sent', `A sample email went to ${me}. Check it looks right, and check it didn't land in spam.\n\nThe real emails name each person's actual recipient.`, ui.ButtonSet.OK);
}

/**
 * Sends notification emails.
 *   mode 'pending': everyone in the draw who hasn't been sent one
 *   mode 'failed' : everyone whose last email failed
 *   mode 'one'    : a single participant (resend), whatever their status
 * Recipients never change: emails are built from the saved draw.
 */
function kkSendBatch_(mode, onlyId) {
  const ui = SpreadsheetApp.getUi();
  const lock = LockService.getDocumentLock();
  if (!lock.tryLock(10000)) {
    ui.alert('Busy', 'Another Kris Kringle action is still running. Try again in a moment.', ui.ButtonSet.OK);
    return;
  }
  try {
    const people = kkPrepareParticipants_();
    if (!people) return;
    const draw = kkReadDraw_();
    if (!draw.length) {
      ui.alert('No draw yet', 'Generate the draw first: 🎄 Kris Kringle → Generate Kris Kringle Draw.', ui.ButtonSet.OK);
      return;
    }
    const problem = kkCheckDraw_(people, draw);
    if (problem) {
      ui.alert('The draw is out of date', problem, ui.ButtonSet.OK);
      return;
    }

    const byId = {};
    people.forEach((p) => (byId[p.id] = p));
    const recipientOf = {};
    draw.forEach((d) => (recipientOf[d.giverId] = d.recipientId));

    const targets = people.filter((p) => {
      if (!recipientOf[p.id]) return false;
      if (mode === 'one') return p.id === onlyId;
      if (mode === 'failed') return p.status === KK.STATUS.FAILED;
      return p.status === KK.STATUS.NOT_SENT || p.status === '';
    });

    if (!targets.length) {
      const msg = mode === 'failed' ? 'There are no failed emails to retry.' : mode === 'one' ? 'That person isn\'t in the draw.' : 'Everyone in the draw has already been sent their email.';
      ui.alert('Nothing to send', msg, ui.ButtonSet.OK);
      return;
    }

    const locked = kkIsLocked_(people);
    const quota = MailApp.getRemainingDailyQuota();
    let batch = targets;
    let quotaNote = '';
    if (quota < targets.length) {
      if (quota <= 0) {
        ui.alert('Daily email limit reached', 'Your Google account has used its email allowance for today. Try again tomorrow; nothing has been changed.', ui.ButtonSet.OK);
        return;
      }
      batch = targets.slice(0, quota);
      quotaNote = `\n\nYour Google account can only send ${quota} more emails today, so this sends the first ${quota}. Run it again tomorrow for the rest.`;
    }

    const what = mode === 'one'
      ? `Send ${batch[0].name} their email again (to ${batch[0].email})? Their recipient stays the same.`
      : `Send ${batch.length} email${batch.length === 1 ? '' : 's'}? Each person gets one email naming only their own recipient.`;
    const lockNote = locked ? '' : '\n\nSending locks the draw, so it can\'t be regenerated afterwards.';
    if (ui.alert(mode === 'failed' ? 'Retry failed emails' : 'Send Kris Kringle Emails', what + lockNote + quotaNote, ui.ButtonSet.YES_NO) !== ui.Button.YES) return;

    PropertiesService.getDocumentProperties().setProperty(KK.PROP_LOCKED, 'yes');
    const settings = kkReadSettings_();
    const sheet = kkPeopleSheet_();
    let sent = 0;
    let failed = 0;

    batch.forEach((giver, index) => {
      const recipient = byId[recipientOf[giver.id]];
      let status = KK.STATUS.SENT;
      let sentAt = new Date();
      let note = '';
      try {
        const email = kkBuildEmail_(settings, {
          giverName: giver.name,
          recipientName: recipient.name,
          recipientPrefs: recipient.prefs,
          recipientAvoid: recipient.avoid,
        });
        MailApp.sendEmail(kkMailOptions_(settings, giver.email, email.subject, email));
        sent++;
      } catch (err) {
        status = KK.STATUS.FAILED;
        sentAt = '';
        note = 'Email failed: ' + String((err && err.message) || err).slice(0, 300);
        failed++;
      }
      sheet.getRange(giver.row, COL.STATUS, 1, 3).setValues([[status, sentAt, note]]);
      if (index % 10 === 9) SpreadsheetApp.flush();
    });
    SpreadsheetApp.flush();

    const summary = failed === 0
      ? `Sent ${sent} email${sent === 1 ? '' : 's'}.`
      : `Sent ${sent}, but ${failed} failed. The reason is in the Notes column. Fix the email address if needed, then use Retry failed emails.`;
    ui.alert(failed ? 'Some emails failed' : 'Emails sent', summary, ui.ButtonSet.OK);
  } finally {
    lock.releaseLock();
  }
}

function copyEmailForSelected() {
  const ui = SpreadsheetApp.getUi();
  const person = kkSelectedPerson_();
  if (!person) return;
  const draw = kkReadDraw_();
  const match = draw.find((d) => d.giverId === person.id);
  if (!match) {
    ui.alert('Not in the draw', `${person.name} isn't in the current draw.`, ui.ButtonSet.OK);
    return;
  }
  const recipient = kkReadPeople_().find((p) => p.id === match.recipientId);
  if (!recipient) {
    ui.alert('The draw is out of date', 'Their recipient is no longer in the Participants sheet.', ui.ButtonSet.OK);
    return;
  }
  const settings = kkReadSettings_();
  const email = kkBuildEmail_(settings, {
    giverName: person.name,
    recipientName: recipient.name,
    recipientPrefs: recipient.prefs,
    recipientAvoid: recipient.avoid,
  });
  const e = kkEscapeHtml_;
  const html = `
<style>
  body{font-family:Arial,Helvetica,sans-serif;color:#1e2420;margin:0}
  label{display:block;font-weight:bold;margin:12px 0 4px;color:#173b2c}
  input,textarea{width:100%;box-sizing:border-box;font:14px/1.5 Arial,Helvetica,sans-serif;padding:8px;border:1px solid #c9d9cf;border-radius:8px;background:#fbf6ec}
  textarea{height:250px}
  button{margin-top:10px;background:#173b2c;color:#fff;border:0;border-radius:8px;padding:8px 14px;font-weight:bold;cursor:pointer}
  p{font-size:13px;color:#56655b;margin:4px 0 0}
</style>
<label>To</label><input readonly value="${e(person.email)}" onclick="this.select()">
<label>Subject</label><input readonly value="${e(email.subject)}" onclick="this.select()">
<label>Message</label><textarea id="body" readonly>${e(email.text)}</textarea>
<button onclick="var t=document.getElementById('body');t.select();document.execCommand('copy');this.textContent='Copied'">Copy message</button>
<p>After sending it yourself, select their row and use Selected person → Mark their email as sent.</p>`;
  ui.showModalDialog(HtmlService.createHtmlOutput(html).setWidth(560).setHeight(520), `Email for ${person.name}`);
}

function markSelectedAsSent() {
  const ui = SpreadsheetApp.getUi();
  const person = kkSelectedPerson_();
  if (!person) return;
  if (!kkReadDraw_().some((d) => d.giverId === person.id)) {
    ui.alert('Not in the draw', `${person.name} isn't in the current draw.`, ui.ButtonSet.OK);
    return;
  }
  if (ui.alert('Mark as sent?', `Mark ${person.name}'s email as sent? Use this after sending it yourself. It locks the draw, the same as sending.`, ui.ButtonSet.YES_NO) !== ui.Button.YES) return;
  PropertiesService.getDocumentProperties().setProperty(KK.PROP_LOCKED, 'yes');
  kkPeopleSheet_().getRange(person.row, COL.STATUS, 1, 3).setValues([[KK.STATUS.SENT, new Date(), 'Sent manually by the organiser']]);
}

/* ------------------------------------------------------------------------- */
/* Status and annual reset                                                    */
/* ------------------------------------------------------------------------- */

function showStatus() {
  const ui = SpreadsheetApp.getUi();
  const settings = kkReadSettings_();
  const form = kkGetForm_();
  const people = kkReadPeople_();
  const draw = kkReadDraw_();
  const inDraw = people.filter((p) => draw.some((d) => d.giverId === p.id));
  const count = (s) => inDraw.filter((p) => p.status === s).length;
  const locked = kkIsLocked_(people);

  const registration = !form
    ? 'Not set up yet'
    : form.isAcceptingResponses()
      ? `Open${settings.closeDate ? `, closes end of ${kkLongDate_(settings.closeDate, settings.timezone, true)}` : ''}`
      : 'Closed';
  const allocation = locked ? 'Locked (emails have gone out)' : draw.length ? `Ready (${draw.length} people)` : 'Not made yet';
  const sentLine = draw.length
    ? `${count(KK.STATUS.SENT)} of ${inDraw.length} sent` + (count(KK.STATUS.FAILED) ? `, ${count(KK.STATUS.FAILED)} failed` : '')
    : 'Sent after the draw is made';

  ui.alert(
    settings.eventName,
    `Total participants: ${people.length}\n` +
      `Registration: ${registration}\n` +
      `Allocation: ${allocation}\n` +
      `Notifications: ${sentLine}\n\n` +
      `Budget: ${kkBudget_(settings.budget)}    Exchange: ${settings.exchangeDate ? kkLongDate_(settings.exchangeDate, settings.timezone, true) : 'not set'}\n` +
      `Emails left today on your Google account: ${MailApp.getRemainingDailyQuota()}`,
    ui.ButtonSet.OK,
  );
}

function startNewEvent() {
  const ui = SpreadsheetApp.getUi();
  const response = ui.prompt(
    'Start a new event',
    'This permanently deletes every participant, the draw, all email statuses and the form responses, then reopens sign-ups. ' +
      'Settings are kept so you can update them.\n\nTip: File → Download → CSV first if you want a record.\n\nType RESET to confirm:',
    ui.ButtonSet.OK_CANCEL,
  );
  if (response.getSelectedButton() !== ui.Button.OK) return;
  if (response.getResponseText().trim() !== 'RESET') {
    ui.alert('Nothing deleted', 'You need to type RESET exactly, in capitals.', ui.ButtonSet.OK);
    return;
  }

  const lock = LockService.getDocumentLock();
  lock.waitLock(30000);
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    kkClearRows_(kkPeopleSheet_(), PEOPLE_HEADERS.length);
    kkClearDraw_();
    kkDrawSheet_().hideSheet();
    PropertiesService.getDocumentProperties().deleteProperty(KK.PROP_LOCKED);

    const form = kkGetForm_();
    if (form) {
      form.deleteAllResponses();
      form.setAcceptingResponses(true);
    }
    ss.getSheets().forEach((sheet) => {
      if (sheet.getFormUrl && sheet.getFormUrl()) kkClearRows_(sheet, sheet.getLastColumn());
    });
    ss.setActiveSheet(kkSettingsSheet_());
  } finally {
    lock.releaseLock();
  }
  ui.alert(
    'Ready for a new event',
    'Everything has been cleared and sign-ups are open.\n\nUpdate the name and dates in the Settings sheet, then use 🎄 Kris Kringle → Apply Settings changes to the form.',
    ui.ButtonSet.OK,
  );
}

/* ------------------------------------------------------------------------- */
/* Draw logic (pure)                                                          */
/* ------------------------------------------------------------------------- */

/** Unbiased random integer in [0, max) from a secure UUID, falling back to Math.random. */
function kkRandomInt_(max) {
  try {
    // 48 random bits from a v4 UUID, scaled with rejection to avoid modulo bias.
    const range = 0x1000000000000; // 2^48
    const limit = range - (range % max);
    for (let i = 0; i < 20; i++) {
      const hex = Utilities.getUuid().replace(/-/g, '').slice(-12);
      const value = parseInt(hex, 16);
      if (value < limit) return value % max;
    }
  } catch (err) {
    /* fall through */
  }
  return Math.floor(Math.random() * max);
}

function kkShuffle_(items, randomInt) {
  const rnd = randomInt || kkRandomInt_;
  const a = items.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = rnd(i + 1);
    const t = a[i];
    a[i] = a[j];
    a[j] = t;
  }
  return a;
}

/**
 * Uniform random derangement: shuffle, and reject any shuffle where someone
 * draws themselves. Every valid allocation is equally likely; about 2.7
 * shuffles are needed on average.
 */
function kkDerangement_(n, randomInt) {
  if (n < 2) throw new Error('At least two participants are needed.');
  const indices = [];
  for (let i = 0; i < n; i++) indices.push(i);
  for (let attempt = 0; attempt < 500; attempt++) {
    const p = kkShuffle_(indices, randomInt);
    if (p.every((value, index) => value !== index)) return p;
  }
  throw new Error('Could not make a draw. Try again.');
}

/** Pairs every id with exactly one recipient who is not themselves. */
function kkAllocate_(ids, randomInt) {
  const unique = {};
  ids.forEach((id) => {
    if (unique[id]) throw new Error('Duplicate participant: ' + id);
    unique[id] = true;
  });
  const p = kkDerangement_(ids.length, randomInt);
  return ids.map((id, i) => ({ giver: id, recipient: ids[p[i]] }));
}

/** Returns a problem description, or '' when the draw matches the participants. */
function kkCheckDraw_(people, draw) {
  const known = {};
  people.forEach((p) => (known[p.id] = p));
  const givers = {};
  const recipients = {};
  for (const d of draw) {
    if (!known[d.giverId] || !known[d.recipientId]) {
      return 'Someone in the draw has been removed from the Participants sheet.\n\n' +
        (kkIsLocked_(people)
          ? 'Emails have already gone out, so put their row back (Edit → Undo, or File → Version history), or start a new event.'
          : 'Generate the draw again so everyone is included.');
    }
    if (d.giverId === d.recipientId || givers[d.giverId] || recipients[d.recipientId]) {
      return 'The saved draw has been edited and is no longer valid. Generate the draw again.';
    }
    givers[d.giverId] = true;
    recipients[d.recipientId] = true;
  }
  const missing = people.filter((p) => !givers[p.id] && p.status !== KK.STATUS.NOT_IN_DRAW);
  if (missing.length) {
    return `${missing.map((p) => p.name).join(', ')} ${missing.length === 1 ? 'isn\'t' : 'aren\'t'} in the current draw.\n\n` +
      (kkIsLocked_(people)
        ? 'Emails have already gone out, so they can\'t be added. Set their Email status to "Not in draw", or start a new event.'
        : 'Generate the draw again so everyone is included.');
  }
  return '';
}

/* ------------------------------------------------------------------------- */
/* Email content (pure)                                                       */
/* ------------------------------------------------------------------------- */

function kkEscapeHtml_(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function kkFirstName_(fullName) {
  const trimmed = String(fullName || '').trim();
  return trimmed.split(/\s+/)[0] || trimmed;
}

function kkBudget_(amount) {
  const n = Number(amount);
  if (!isFinite(n)) return String(amount);
  return '$' + (Math.abs(n - Math.round(n)) < 0.005 ? String(Math.round(n)) : n.toFixed(2));
}

/** "Coffee, chocolate; golf" or one per line → list items. Sentences stay whole. */
function kkSplitPreferences_(text) {
  const parts = String(text || '')
    .split(/\r?\n|[,;•]/)
    .map((part) => part.replace(/^[\s\-*–·]+/, '').trim())
    .filter(Boolean);
  if (parts.length <= 1 || parts.some((part) => part.length > 80)) return [String(text || '').trim()];
  return parts.map((part) => part.charAt(0).toUpperCase() + part.slice(1));
}

function kkBuildEmail_(settings, a) {
  const prefs = kkSplitPreferences_(a.recipientPrefs);
  const avoid = String(a.recipientAvoid || '').trim() || 'None listed';
  const budget = kkBudget_(settings.budget);
  const exchange = settings.exchangeDate ? kkLongDate_(settings.exchangeDate, settings.timezone, false) : 'To be confirmed';
  const greeting = kkFirstName_(a.giverName);

  const text = [
    `Hi ${greeting},`,
    '',
    'The Kris Kringle draw is complete!',
    '',
    `Your secret recipient is: ${a.recipientName}`,
    '',
    'Their gift preferences:',
    ...prefs.map((p) => `- ${p}`),
    '',
    `Items to avoid: ${avoid}`,
    '',
    `Gift budget: ${budget}`,
    '',
    `Gift exchange date: ${exchange}`,
    '',
    'Remember to keep your recipient a secret!',
    '',
    'Merry Christmas!',
    '',
    '--',
    settings.eventName,
  ].join('\n');

  const e = kkEscapeHtml_;
  const serif = "Georgia,'Times New Roman',serif";
  const sans = 'Arial,Helvetica,sans-serif';
  const html =
    `<div style="background:#FBF6EC;padding:28px 12px;">` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:18px;overflow:hidden;border:1px solid #eadfc8;">` +
    `<tr><td style="background:#173B2C;padding:26px 30px 22px;">` +
    `<p style="margin:0 0 6px;font-family:${serif};font-size:14px;color:#e2c88d;">&#10022; ${e(settings.eventName)}</p>` +
    `<h1 style="margin:0;font-family:${serif};font-size:25px;line-height:31px;font-weight:normal;color:#FBF6EC;">The Kris Kringle draw is complete!</h1>` +
    `</td></tr>` +
    `<tr><td style="height:4px;background:#C59A3D;font-size:0;line-height:4px;">&nbsp;</td></tr>` +
    `<tr><td style="padding:26px 30px 8px;font-family:${sans};font-size:16px;line-height:24px;color:#1E2420;">` +
    `<p style="margin:0 0 16px;">Hi ${e(greeting)},</p>` +
    `<p style="margin:0 0 8px;">Your secret recipient is:</p>` +
    `<p style="margin:0 0 20px;padding:14px 18px;background:#FBF6EC;border:1px solid #e2c88d;border-radius:12px;font-family:${serif};font-size:24px;line-height:30px;color:#173B2C;">${e(a.recipientName)}</p>` +
    `<p style="margin:0 0 6px;font-weight:bold;color:#173B2C;">Their gift preferences</p>` +
    `<ul style="margin:0 0 16px;padding:0 0 0 20px;">${prefs.map((p) => `<li style="margin:0 0 4px;">${e(p)}</li>`).join('')}</ul>` +
    `<p style="margin:0 0 16px;"><strong style="color:#173B2C;">Items to avoid:</strong> ${e(avoid)}</p>` +
    `<p style="margin:0 0 4px;"><strong style="color:#173B2C;">Gift budget:</strong> ${e(budget)}</p>` +
    `<p style="margin:0 0 20px;"><strong style="color:#173B2C;">Gift exchange date:</strong> ${e(exchange)}</p>` +
    `<p style="margin:0 0 8px;color:#B4232C;font-weight:bold;">Remember to keep your recipient a secret!</p>` +
    `<p style="margin:0 0 24px;">Merry Christmas!</p>` +
    `</td></tr>` +
    `<tr><td style="padding:14px 30px 22px;border-top:1px solid #f0e7d4;font-family:${sans};font-size:12px;line-height:18px;color:#8a8f8b;">` +
    `You're receiving this because you signed up for ${e(settings.eventName)}. Only you have been sent this name.</td></tr>` +
    `</table></div>`;

  return { subject: KK.SUBJECT, text, html };
}

function kkMailOptions_(settings, to, subject, email) {
  const options = { to, subject, body: email.text, htmlBody: email.html, name: settings.senderName || 'Kris Kringle' };
  if (settings.replyTo) options.replyTo = settings.replyTo;
  return options;
}

/* ------------------------------------------------------------------------- */
/* Input cleaning and validation (pure)                                       */
/* ------------------------------------------------------------------------- */

const KK_EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function kkCleanLine_(value) {
  return String(value == null ? '' : value).replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim();
}

function kkCleanText_(value) {
  return String(value == null ? '' : value)
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function kkCleanInput_(raw) {
  return {
    name: kkCleanLine_(raw.name).slice(0, KK.LIMITS.name),
    email: kkCleanLine_(raw.email).toLowerCase().slice(0, KK.LIMITS.email),
    prefs: kkCleanText_(raw.prefs).slice(0, KK.LIMITS.prefs),
    avoid: kkCleanText_(raw.avoid).slice(0, KK.LIMITS.avoid),
  };
}

/** Lists problems that would stop a draw: missing details, bad emails, duplicates. */
function kkValidatePeople_(people) {
  const problems = [];
  const seen = {};
  people.forEach((p) => {
    const where = `Row ${p.row}${p.name ? ` (${p.name})` : ''}`;
    if (!p.name) problems.push(`${where}: name is missing`);
    if (!p.email) problems.push(`${where}: email is missing`);
    else if (!KK_EMAIL_PATTERN.test(p.email)) problems.push(`${where}: "${p.email}" isn't a valid email address`);
    if (!p.prefs) problems.push(`${where}: gift preferences are missing`);
    if (p.email) {
      if (seen[p.email]) problems.push(`${where}: same email as row ${seen[p.email]} (${p.email})`);
      else seen[p.email] = p.row;
    }
  });
  return problems;
}

/* ------------------------------------------------------------------------- */
/* Sheets                                                                     */
/* ------------------------------------------------------------------------- */

function kkSettingsSheet_() {
  return SpreadsheetApp.getActiveSpreadsheet().getSheetByName(KK.SETTINGS_SHEET);
}

function kkPeopleSheet_() {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(KK.PEOPLE_SHEET);
  if (!sheet) throw new Error('Run 🎄 Kris Kringle → 1. Set up first.');
  return sheet;
}

function kkDrawSheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  return ss.getSheetByName(KK.DRAW_SHEET) || kkEnsureDrawSheet_(ss);
}

function kkEnsureSettingsSheet_(ss) {
  let sheet = ss.getSheetByName(KK.SETTINGS_SHEET);
  if (sheet) return sheet;
  // Reuse the blank "Sheet1" a new spreadsheet starts with.
  const sheets = ss.getSheets();
  if (sheets.length === 1 && sheets[0].getLastRow() === 0 && !sheets[0].getFormUrl()) {
    sheet = sheets[0];
    sheet.setName(KK.SETTINGS_SHEET);
  } else {
    sheet = ss.insertSheet(KK.SETTINGS_SHEET);
  }
  sheet.getRange(1, 1, 1, 3).setValues([['Setting', 'Value', 'Notes']]).setFontWeight('bold').setBackground('#173B2C').setFontColor('#FBF6EC');
  sheet.getRange(2, 1, SETTING_ROWS.length, 3).setValues(SETTING_ROWS);
  sheet.getRange(2, 1, SETTING_ROWS.length, 1).setFontWeight('bold');
  sheet.getRange(4, 2, 2, 1).setNumberFormat('dddd d mmmm yyyy');
  sheet.getRange(2, 3, SETTING_ROWS.length, 1).setFontColor('#56655b').setWrap(true);
  sheet.setColumnWidth(1, 220);
  sheet.setColumnWidth(2, 260);
  sheet.setColumnWidth(3, 420);
  sheet.setFrozenRows(1);
  sheet.setTabColor('#C59A3D');
  return sheet;
}

function kkEnsurePeopleSheet_(ss) {
  let sheet = ss.getSheetByName(KK.PEOPLE_SHEET);
  if (sheet) return sheet;
  sheet = ss.insertSheet(KK.PEOPLE_SHEET);
  sheet.getRange(1, 1, 1, PEOPLE_HEADERS.length).setValues([PEOPLE_HEADERS]).setFontWeight('bold').setBackground('#173B2C').setFontColor('#FBF6EC');
  sheet.setFrozenRows(1);
  [180, 240, 320, 220, 140, 90, 110, 140, 320, 120].forEach((width, i) => sheet.setColumnWidth(i + 1, width));
  sheet.getRange(2, COL.PREFS, 999, 2).setWrap(true);
  sheet.getRange(2, COL.NOTES, 999, 1).setWrap(true);
  sheet.getRange(2, COL.REGISTERED, 999, 1).setNumberFormat('d mmm yyyy, h:mm am/pm');
  sheet.getRange(2, COL.SENT_AT, 999, 1).setNumberFormat('d mmm yyyy, h:mm am/pm');
  sheet.hideColumns(COL.ID);
  sheet.setTabColor('#173B2C');

  // Email status colours: grey = not sent, green = sent, red = failed.
  const status = sheet.getRange(2, COL.STATUS, 999, 1);
  const rule = (text, bg, fg) => SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo(text).setBackground(bg).setFontColor(fg).setRanges([status]).build();
  sheet.setConditionalFormatRules([
    rule(KK.STATUS.SENT, '#e3f1e7', '#1f6b3d'),
    rule(KK.STATUS.FAILED, '#fbeeed', '#961c25'),
    rule(KK.STATUS.NOT_SENT, '#eef0ee', '#59625c'),
    rule(KK.STATUS.NOT_IN_DRAW, '#f5ead1', '#5b4413'),
  ]);
  return sheet;
}

function kkEnsureDrawSheet_(ss) {
  let sheet = ss.getSheetByName(KK.DRAW_SHEET);
  if (sheet) return sheet;
  sheet = ss.insertSheet(KK.DRAW_SHEET);
  sheet.getRange(1, 1, 1, DRAW_HEADERS.length).setValues([DRAW_HEADERS]).setFontWeight('bold').setBackground('#B4232C').setFontColor('#ffffff');
  sheet.setFrozenRows(1);
  [200, 200, 120, 120, 160].forEach((width, i) => sheet.setColumnWidth(i + 1, width));
  sheet.setTabColor('#B4232C');
  sheet.hideSheet();
  return sheet;
}

function kkTidySheetOrder_(ss) {
  // Participants first, then Settings; the raw form responses and the draw go last.
  try {
    const order = [KK.PEOPLE_SHEET, KK.SETTINGS_SHEET];
    order.forEach((name, index) => {
      const sheet = ss.getSheetByName(name);
      if (sheet) {
        ss.setActiveSheet(sheet);
        ss.moveActiveSheet(index + 1);
      }
    });
  } catch (err) {
    /* cosmetic only */
  }
}

function kkReadSettings_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(KK.SETTINGS_SHEET);
  const values = {};
  if (sheet && sheet.getLastRow() > 1) {
    sheet.getRange(2, 1, sheet.getLastRow() - 1, 2).getValues().forEach((row) => (values[String(row[0]).trim()] = row[1]));
  }
  const get = (label, index) => (label in values ? values[label] : SETTING_ROWS[index][1]);
  const sheetTz = (ss.getSpreadsheetTimeZone && ss.getSpreadsheetTimeZone()) || 'Australia/Melbourne';
  const timezone = String(get('Time zone', 7) || sheetTz).trim();
  return {
    eventName: kkCleanLine_(get('Event name', 0)) || 'Kris Kringle',
    budget: Number(String(get('Gift budget ($)', 1)).replace(/[^0-9.]/g, '')) || 0,
    closeDate: kkToYmd_(get('Sign-ups close (end of day)', 2), sheetTz),
    exchangeDate: kkToYmd_(get('Gift exchange date', 3), sheetTz),
    message: kkCleanText_(get('Message from the organiser', 4)),
    senderName: kkCleanLine_(get('Email sender name', 5)) || 'Kris Kringle',
    replyTo: kkCleanLine_(get('Reply-to email', 6)),
    timezone,
  };
}

function kkReadPeople_() {
  const sheet = kkPeopleSheet_();
  const last = sheet.getLastRow();
  if (last < 2) return [];
  return sheet
    .getRange(2, 1, last - 1, PEOPLE_HEADERS.length)
    .getValues()
    .map((r, i) => ({
      row: i + 2,
      name: kkCleanLine_(r[COL.NAME - 1]),
      email: kkCleanLine_(r[COL.EMAIL - 1]).toLowerCase(),
      prefs: kkCleanText_(r[COL.PREFS - 1]),
      avoid: kkCleanText_(r[COL.AVOID - 1]),
      registered: r[COL.REGISTERED - 1],
      addedBy: kkCleanLine_(r[COL.ADDED_BY - 1]),
      status: kkCleanLine_(r[COL.STATUS - 1]),
      notes: kkCleanLine_(r[COL.NOTES - 1]),
      id: kkCleanLine_(r[COL.ID - 1]),
    }))
    .filter((p) => p.name || p.email || p.prefs);
}

/**
 * Fills in IDs, dates and "Added by" for rows the organiser typed in, then
 * validates everyone. Returns the people, or null after explaining a problem.
 */
function kkPrepareParticipants_() {
  const sheet = kkPeopleSheet_();
  const people = kkReadPeople_();
  people.forEach((p) => {
    if (!p.id) {
      p.id = kkNewId_();
      sheet.getRange(p.row, COL.ID).setValue(p.id);
    }
    if (!p.registered) sheet.getRange(p.row, COL.REGISTERED).setValue(new Date());
    if (!p.addedBy) sheet.getRange(p.row, COL.ADDED_BY).setValue('Organiser');
    if (p.email) sheet.getRange(p.row, COL.EMAIL).setValue(p.email);
  });
  const problems = kkValidatePeople_(people);
  if (problems.length) {
    SpreadsheetApp.getUi().alert(
      'Fix these in the Participants sheet first',
      problems.slice(0, 15).join('\n') + (problems.length > 15 ? `\n…and ${problems.length - 15} more` : ''),
      SpreadsheetApp.getUi().ButtonSet.OK,
    );
    return null;
  }
  return people;
}

function kkReadDraw_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(KK.DRAW_SHEET);
  if (!sheet || sheet.getLastRow() < 2) return [];
  return sheet
    .getRange(2, 1, sheet.getLastRow() - 1, DRAW_HEADERS.length)
    .getValues()
    .filter((r) => r[2] && r[3])
    .map((r) => ({ giverName: r[0], recipientName: r[1], giverId: String(r[2]), recipientId: String(r[3]) }));
}

function kkWriteDraw_(rows) {
  const sheet = kkDrawSheet_();
  kkClearDraw_();
  if (rows.length) sheet.getRange(2, 1, rows.length, DRAW_HEADERS.length).setValues(rows);
}

function kkClearDraw_() {
  kkClearRows_(kkDrawSheet_(), DRAW_HEADERS.length);
}

/** Clears everything below the header row. (Sheets won't delete every unfrozen row, so clear instead.) */
function kkClearRows_(sheet, columns) {
  const last = sheet.getLastRow();
  if (last > 1 && columns > 0) sheet.getRange(2, 1, last - 1, columns).clearContent();
}

function kkIsLocked_(people) {
  if (PropertiesService.getDocumentProperties().getProperty(KK.PROP_LOCKED) === 'yes') return true;
  return (people || []).some((p) => p.status === KK.STATUS.SENT);
}

function kkSelectedPerson_() {
  const ui = SpreadsheetApp.getUi();
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getActiveSheet();
  const range = sheet && sheet.getActiveRange();
  const row = range ? range.getRow() : 0;
  if (!sheet || sheet.getName() !== KK.PEOPLE_SHEET || row < 2) {
    ui.alert('Select a person first', 'Click any cell in that person\'s row on the Participants sheet, then choose this again.', ui.ButtonSet.OK);
    return null;
  }
  const person = kkReadPeople_().find((p) => p.row === row);
  if (!person) {
    ui.alert('Select a person first', 'That row is empty. Click a cell in a participant\'s row.', ui.ButtonSet.OK);
    return null;
  }
  if (!person.id) {
    ui.alert('Not in the draw', `${person.name || 'That person'} isn't in the current draw.`, ui.ButtonSet.OK);
    return null;
  }
  return person;
}

/* ------------------------------------------------------------------------- */
/* Form                                                                       */
/* ------------------------------------------------------------------------- */

function kkGetForm_() {
  const id = PropertiesService.getDocumentProperties().getProperty(KK.PROP_FORM_ID);
  if (id) {
    try {
      return FormApp.openById(id);
    } catch (err) {
      /* deleted or no access: fall through */
    }
  }
  try {
    const url = SpreadsheetApp.getActiveSpreadsheet().getFormUrl();
    if (url) return FormApp.openByUrl(url);
  } catch (err) {
    /* none */
  }
  return null;
}

function kkRequireForm_() {
  const form = kkGetForm_();
  if (!form) {
    SpreadsheetApp.getUi().alert('Not set up yet', 'Run 🎄 Kris Kringle → 1. Set up (first time) first.', SpreadsheetApp.getUi().ButtonSet.OK);
  }
  return form;
}

function kkAddQuestions_(form) {
  form
    .addTextItem()
    .setTitle(KK.Q_NAME)
    .setRequired(true)
    .setValidation(FormApp.createTextValidation().requireTextLengthLessThanOrEqualTo(KK.LIMITS.name).setHelpText('Keep your name under 100 characters.').build());
  form
    .addTextItem()
    .setTitle(KK.Q_EMAIL)
    .setHelpText('Your recipient will be emailed here. Use the same address if you need to change your answers later.')
    .setRequired(true)
    .setValidation(FormApp.createTextValidation().requireTextIsEmail().setHelpText('Enter a valid email address, like name@company.com.').build());
  form
    .addParagraphTextItem()
    .setTitle(KK.Q_PREFS)
    .setHelpText('A few ideas help a lot. For example: coffee, dark chocolate, golf accessories.')
    .setRequired(true)
    .setValidation(FormApp.createParagraphTextValidation().requireTextLengthLessThanOrEqualTo(KK.LIMITS.prefs).setHelpText('Keep this under 1,000 characters.').build());
  form
    .addParagraphTextItem()
    .setTitle(KK.Q_AVOID)
    .setHelpText('Optional. Allergies, dislikes, or things you already have plenty of.')
    .setRequired(false)
    .setValidation(FormApp.createParagraphTextValidation().requireTextLengthLessThanOrEqualTo(KK.LIMITS.avoid).setHelpText('Keep this under 500 characters.').build());
}

function kkFormDescription_(s) {
  const lines = [
    `🎁 Spend up to ${kkBudget_(s.budget)}`,
    s.closeDate ? `📝 Sign up by ${kkLongDate_(s.closeDate, s.timezone, true)}` : '',
    s.exchangeDate ? `🎄 Gift exchange: ${kkLongDate_(s.exchangeDate, s.timezone, true)}` : '',
  ].filter(Boolean);
  const parts = [lines.join('\n')];
  if (s.message) parts.push(s.message);
  parts.push(
    'After sign-ups close you\'ll get an email with the name of the person you\'re buying for and their gift ideas. ' +
      'Only the organiser can see who has signed up.',
  );
  return parts.join('\n\n');
}

function kkApplySettingsToForm_(form, s) {
  form.setTitle(s.eventName);
  form.setDescription(kkFormDescription_(s));
  form.setConfirmationMessage(
    'Thanks, you\'re in the Kris Kringle draw! 🎄\n\n' +
      'You\'ll get an email with your secret recipient after sign-ups close. Remember to keep it a secret.\n\n' +
      'Need to change something? Fill in the form again with the same email address and we\'ll update your details.',
  );
  form.setCustomClosedFormMessage(`Sign-ups for ${s.eventName} are closed. Missed out? Contact the organiser.`);
  form.setCollectEmail(false);
  form.setAllowResponseEdits(false);
  form.setShowLinkToRespondAgain(false);
  form.setProgressBar(false);
  // Forms created by script must be published before anyone can respond.
  kkTry_(() => form.setPublished(true));
  // Google Workspace accounts default to "only people in my organisation"; allow anyone with the link.
  kkTry_(() => form.setRequireLogin(false));
  kkTry_(() => form.setLimitOneResponsePerUser(false));

  const closesAt = kkCloseInstant_(s);
  if (closesAt && closesAt.getTime() < Date.now()) form.setAcceptingResponses(false);
}

function kkInstallTriggers_(ss, s) {
  ScriptApp.getProjectTriggers().forEach((t) => {
    const fn = t.getHandlerFunction();
    if (fn === 'onKrisKringleFormSubmit' || fn === 'closeSignupsAutomatically') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('onKrisKringleFormSubmit').forSpreadsheet(ss).onFormSubmit().create();
  const closesAt = kkCloseInstant_(s);
  if (closesAt && closesAt.getTime() > Date.now()) {
    ScriptApp.newTrigger('closeSignupsAutomatically').timeBased().at(closesAt).create();
  }
}

function kkShowLinkDialog_(form, title) {
  const url = form.getPublishedUrl();
  let short = url;
  kkTry_(() => (short = form.shortenFormUrl(url)));
  const e = kkEscapeHtml_;
  const settings = kkReadSettings_();
  const html = `
<style>
  body{font-family:Arial,Helvetica,sans-serif;color:#1e2420;margin:0;font-size:14px;line-height:1.5}
  h2{font-family:Georgia,serif;font-weight:normal;color:#173b2c;margin:0 0 8px}
  .link{display:flex;gap:8px;margin:6px 0 14px}
  input{flex:1;font:14px Arial,Helvetica,sans-serif;padding:8px;border:1px solid #c9d9cf;border-radius:8px;background:#fbf6ec}
  button{background:#173b2c;color:#fff;border:0;border-radius:8px;padding:8px 14px;font-weight:bold;cursor:pointer}
  ol{padding-left:20px;margin:6px 0}
  li{margin:4px 0}
  a{color:#173b2c}
</style>
<h2>Share this link with staff</h2>
<div class="link"><input id="u" readonly value="${e(short)}" onclick="this.select()"><button onclick="var i=document.getElementById('u');i.select();document.execCommand('copy');this.textContent='Copied'">Copy</button></div>
<ol>
  <li>Open the link in a private/incognito window to check staff can fill it in without signing in.</li>
  <li>Sign-ups appear in the <b>Participants</b> sheet automatically.${settings.closeDate ? ` The form closes by itself at the end of <b>${e(kkLongDate_(settings.closeDate, settings.timezone, true))}</b>.` : ''}</li>
  <li>Then use <b>🎄 Kris Kringle → Generate Kris Kringle Draw</b>, then <b>Send Kris Kringle Emails</b>.</li>
</ol>
<p><a href="${e(form.getEditUrl())}" target="_blank">Open the form editor</a> (optional: change the header colour or image under the palette icon).</p>`;
  SpreadsheetApp.getUi().showModalDialog(HtmlService.createHtmlOutput(html).setWidth(560).setHeight(400), title);
}

/* ------------------------------------------------------------------------- */
/* Dates and helpers                                                          */
/* ------------------------------------------------------------------------- */

/** A Sheets date (Date object) or text like 2026-12-09 or 9/12/2026 → "2026-12-09". */
function kkToYmd_(value, sheetTz) {
  if (value instanceof Date && !isNaN(value.getTime())) return Utilities.formatDate(value, sheetTz, 'yyyy-MM-dd');
  const text = String(value == null ? '' : value).trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text); // Australian day/month/year
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return null;
}

/** End of the closing day (11:59:59 pm) in the event's time zone. */
function kkCloseInstant_(s) {
  if (!s.closeDate) return null;
  try {
    return Utilities.parseDate(`${s.closeDate} 23:59:59`, s.timezone, 'yyyy-MM-dd HH:mm:ss');
  } catch (err) {
    return null;
  }
}

/** "2026-12-16" → "Wednesday 16 December" (withWeekday) or "16 December 2026". */
function kkLongDate_(ymd, tz, withWeekday) {
  const date = Utilities.parseDate(`${ymd} 12:00:00`, tz || 'Australia/Melbourne', 'yyyy-MM-dd HH:mm:ss');
  return Utilities.formatDate(date, tz || 'Australia/Melbourne', withWeekday ? 'EEEE d MMMM' : 'd MMMM yyyy');
}

function kkShortDate_(date) {
  return Utilities.formatDate(date, SpreadsheetApp.getActiveSpreadsheet().getSpreadsheetTimeZone(), 'd MMM');
}

function kkNewId_() {
  return Utilities.getUuid().slice(0, 13);
}

function kkTrySetTimeZone_(ss, tz) {
  kkTry_(() => {
    if (tz && ss.getSpreadsheetTimeZone() !== tz) ss.setSpreadsheetTimeZone(tz);
  });
}

function kkTry_(fn) {
  try {
    fn();
  } catch (err) {
    /* optional feature not available on this account */
  }
}
