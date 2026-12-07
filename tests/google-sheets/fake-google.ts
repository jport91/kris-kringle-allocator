/* eslint-disable @typescript-eslint/no-explicit-any */
// In-memory stand-ins for the Google Apps Script services used by
// google-sheets-version/KrisKringle.gs, so the script can be exercised in Node.
// They model behaviour the script relies on (values, hidden sheets, form state,
// triggers, mail quota and failures), not Google's full APIs.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { randomUUID } from 'node:crypto';

const HERE = dirname(fileURLToPath(import.meta.url));
export const SCRIPT_PATH = join(HERE, '..', '..', 'google-sheets-version', 'KrisKringle.gs');

/* ---------------- dates ---------------- */

function partsIn(date: Date, tz: string) {
  const parts = new Intl.DateTimeFormat('en-AU', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
    weekday: 'long',
  }).formatToParts(date);
  const get = (t: string) => parts.find((p) => p.type === t)!.value;
  return { y: +get('year'), M: +get('month'), d: +get('day'), H: +get('hour'), m: +get('minute'), s: +get('second'), weekday: get('weekday') };
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export function formatDate(date: Date, tz: string, pattern: string): string {
  const p = partsIn(date, tz);
  const pad = (n: number) => String(n).padStart(2, '0');
  switch (pattern) {
    case 'yyyy-MM-dd':
      return `${p.y}-${pad(p.M)}-${pad(p.d)}`;
    case 'EEEE d MMMM':
      return `${p.weekday} ${p.d} ${MONTHS[p.M - 1]}`;
    case 'd MMMM yyyy':
      return `${p.d} ${MONTHS[p.M - 1]} ${p.y}`;
    case 'd MMM':
      return `${p.d} ${MONTHS[p.M - 1].slice(0, 3)}`;
    default:
      throw new Error(`fake formatDate: unsupported pattern ${pattern}`);
  }
}

export function parseDate(text: string, tz: string, pattern: string): Date {
  if (pattern !== 'yyyy-MM-dd HH:mm:ss') throw new Error(`fake parseDate: unsupported pattern ${pattern}`);
  const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})$/.exec(text);
  if (!m) throw new Error(`Unparseable date: ${text}`);
  const wall = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
  let instant = wall;
  for (let i = 0; i < 2; i++) {
    const p = partsIn(new Date(instant), tz);
    const shown = Date.UTC(p.y, p.M - 1, p.d, p.H, p.m, p.s);
    instant += wall - shown;
  }
  return new Date(instant);
}

/* ---------------- sheets ---------------- */

type Cell = any;

export class FakeRange {
  constructor(
    private sheet: FakeSheet,
    private row: number,
    private col: number,
    private rows: number,
    private cols: number,
  ) {}
  getRow() {
    return this.row;
  }
  getValues(): Cell[][] {
    const out: Cell[][] = [];
    for (let r = 0; r < this.rows; r++) {
      const line: Cell[] = [];
      for (let c = 0; c < this.cols; c++) line.push(this.sheet.cell(this.row + r, this.col + c));
      out.push(line);
    }
    return out;
  }
  getValue() {
    return this.sheet.cell(this.row, this.col);
  }
  setValues(values: Cell[][]) {
    if (values.length !== this.rows || values.some((r) => r.length !== this.cols)) {
      throw new Error(`The number of rows/columns in the data does not match the range (${this.rows}x${this.cols})`);
    }
    values.forEach((line, r) => line.forEach((v, c) => this.sheet.put(this.row + r, this.col + c, v)));
    return this;
  }
  setValue(v: Cell) {
    for (let r = 0; r < this.rows; r++) for (let c = 0; c < this.cols; c++) this.sheet.put(this.row + r, this.col + c, v);
    return this;
  }
  clearContent() {
    return this.setValue('');
  }
  setFontWeight() {
    return this;
  }
  setBackground() {
    return this;
  }
  setFontColor() {
    return this;
  }
  setWrap() {
    return this;
  }
  setNumberFormat() {
    return this;
  }
}

export class FakeSheet {
  data: Cell[][] = [];
  hidden = false;
  formUrl: string | null = null;
  hiddenColumns: number[] = [];
  conditionalRules: any[] = [];
  constructor(
    public ss: FakeSpreadsheet,
    public name: string,
  ) {}
  getName() {
    return this.name;
  }
  setName(n: string) {
    this.name = n;
    return this;
  }
  cell(r: number, c: number) {
    const v = this.data[r - 1]?.[c - 1];
    return v === undefined ? '' : v;
  }
  put(r: number, c: number, v: Cell) {
    // Like typing into Sheets: ISO date text becomes a date at midnight in the sheet's time zone.
    if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) v = parseDate(`${v} 00:00:00`, this.ss.tz, 'yyyy-MM-dd HH:mm:ss');
    while (this.data.length < r) this.data.push([]);
    this.data[r - 1][c - 1] = v;
  }
  getLastRow() {
    for (let r = this.data.length; r >= 1; r--) if ((this.data[r - 1] ?? []).some((v) => v !== '' && v !== undefined && v !== null)) return r;
    return 0;
  }
  getLastColumn() {
    return Math.max(0, ...this.data.map((r) => r.length));
  }
  getRange(row: number, col: number, rows = 1, cols = 1) {
    if (row < 1 || col < 1 || rows < 1 || cols < 1) throw new Error(`Invalid range ${row},${col},${rows},${cols}`);
    return new FakeRange(this, row, col, rows, cols);
  }
  appendRow(values: Cell[]) {
    const row = this.getLastRow() + 1;
    values.forEach((v, i) => this.put(row, i + 1, v));
    return this;
  }
  hideSheet() {
    this.hidden = true;
    return this;
  }
  showSheet() {
    this.hidden = false;
    return this;
  }
  isSheetHidden() {
    return this.hidden;
  }
  hideColumns(c: number) {
    this.hiddenColumns.push(c);
  }
  setFrozenRows() {}
  setColumnWidth() {}
  setTabColor() {}
  setConditionalFormatRules(rules: any[]) {
    this.conditionalRules = rules;
  }
  getFormUrl() {
    return this.formUrl;
  }
  getActiveRange() {
    return this.ss.activeRow ? new FakeRange(this, this.ss.activeRow, 1, 1, 1) : null;
  }
  /** Test helper: rows below the header as plain objects keyed by header. */
  rows(): Record<string, Cell>[] {
    const header = this.data[0] ?? [];
    const out: Record<string, Cell>[] = [];
    for (let r = 2; r <= this.getLastRow(); r++) {
      const obj: Record<string, Cell> = { _row: r };
      header.forEach((h: string, i: number) => (obj[h] = this.cell(r, i + 1)));
      if (header.some((_h: string, i: number) => this.cell(r, i + 1) !== '')) out.push(obj);
    }
    return out;
  }
}

export class FakeSpreadsheet {
  sheets: FakeSheet[] = [];
  active: FakeSheet;
  activeRow = 0;
  formUrl: string | null = null;
  constructor(public tz = 'Australia/Sydney') {
    this.active = this.insertSheet('Sheet1');
  }
  getId() {
    return 'spreadsheet-1';
  }
  getSheetByName(name: string) {
    return this.sheets.find((s) => s.name === name) ?? null;
  }
  insertSheet(name: string) {
    if (this.getSheetByName(name)) throw new Error(`A sheet with the name "${name}" already exists.`);
    const sheet = new FakeSheet(this, name);
    this.sheets.push(sheet);
    this.active = sheet;
    return sheet;
  }
  getSheets() {
    return this.sheets.slice();
  }
  getActiveSheet() {
    return this.active;
  }
  setActiveSheet(sheet: FakeSheet) {
    this.active = sheet;
    return sheet;
  }
  moveActiveSheet(pos: number) {
    this.sheets = this.sheets.filter((s) => s !== this.active);
    this.sheets.splice(pos - 1, 0, this.active);
  }
  getSpreadsheetTimeZone() {
    return this.tz;
  }
  setSpreadsheetTimeZone(tz: string) {
    this.tz = tz;
  }
  getFormUrl() {
    return this.formUrl;
  }
  /** Test helper: select a row on a sheet, as if the organiser clicked a cell in it. */
  select(sheetName: string, row: number) {
    this.active = this.getSheetByName(sheetName)!;
    this.activeRow = row;
  }
}

/* ---------------- UI ---------------- */

export class FakeUi {
  alerts: { title: string; message: string }[] = [];
  dialogs: { title: string; html: string }[] = [];
  menus: any[] = [];
  /** Answers for YES_NO alerts, in order. Defaults to YES. */
  answers: string[] = [];
  promptAnswers: { button: string; text: string }[] = [];
  ButtonSet = { OK: 'OK', YES_NO: 'YES_NO', OK_CANCEL: 'OK_CANCEL' };
  Button = { OK: 'OK', YES: 'YES', NO: 'NO', CANCEL: 'CANCEL' };

  alert(title: string, message = '', buttons = 'OK') {
    this.alerts.push({ title, message });
    if (buttons === 'YES_NO') return this.answers.shift() ?? 'YES';
    return 'OK';
  }
  prompt(title: string, message: string) {
    this.alerts.push({ title, message });
    const a = this.promptAnswers.shift() ?? { button: 'CANCEL', text: '' };
    return { getSelectedButton: () => a.button, getResponseText: () => a.text };
  }
  showModalDialog(output: { html: string }, title: string) {
    this.dialogs.push({ title, html: output.html });
  }
  createMenu(name: string) {
    const menu: any = { name, items: [] as string[] };
    menu.addItem = (label: string, fn: string) => (menu.items.push(`${label}=>${fn}`), menu);
    menu.addSeparator = () => menu;
    menu.addSubMenu = (sub: any) => (menu.items.push(sub), menu);
    menu.addToUi = () => this.menus.push(menu);
    return menu;
  }
  last() {
    return this.alerts[this.alerts.length - 1];
  }
}

/* ---------------- forms ---------------- */

class Builder {
  rules: string[] = [];
  requireTextIsEmail() {
    this.rules.push('email');
    return this;
  }
  requireTextLengthLessThanOrEqualTo(n: number) {
    this.rules.push(`max:${n}`);
    return this;
  }
  setHelpText() {
    return this;
  }
  build() {
    return { rules: this.rules };
  }
}

export class FakeForm {
  items: { type: string; title: string; required: boolean; help: string; validation: any }[] = [];
  title: string;
  description = '';
  confirmation = '';
  closedMessage = '';
  accepting = true;
  published = false;
  requireLoginThrows = true; // consumer Google accounts: setRequireLogin isn't available
  responses = 0;
  constructor(
    public id: string,
    title: string,
    private env: GoogleEnv,
  ) {
    this.title = title;
  }
  getId() {
    return this.id;
  }
  getPublishedUrl() {
    return `https://docs.google.com/forms/d/e/${this.id}/viewform`;
  }
  getEditUrl() {
    return `https://docs.google.com/forms/d/${this.id}/edit`;
  }
  shortenFormUrl() {
    return `https://forms.gle/${this.id}`;
  }
  private item(type: string) {
    const item = { type, title: '', required: false, help: '', validation: null as any };
    this.items.push(item);
    const api: any = {
      setTitle: (t: string) => ((item.title = t), api),
      setRequired: (r: boolean) => ((item.required = r), api),
      setHelpText: (h: string) => ((item.help = h), api),
      setValidation: (v: any) => ((item.validation = v), api),
    };
    return api;
  }
  addTextItem() {
    return this.item('text');
  }
  addParagraphTextItem() {
    return this.item('paragraph');
  }
  setTitle(t: string) {
    this.title = t;
    return this;
  }
  setDescription(d: string) {
    this.description = d;
    return this;
  }
  setConfirmationMessage(m: string) {
    this.confirmation = m;
    return this;
  }
  setCustomClosedFormMessage(m: string) {
    this.closedMessage = m;
    return this;
  }
  setCollectEmail() {
    return this;
  }
  setAllowResponseEdits() {
    return this;
  }
  setShowLinkToRespondAgain() {
    return this;
  }
  setProgressBar() {
    return this;
  }
  setPublished(p: boolean) {
    this.published = p;
    return this;
  }
  setRequireLogin() {
    if (this.requireLoginThrows) throw new Error('Not available for consumer accounts');
    return this;
  }
  setLimitOneResponsePerUser() {
    throw new Error('Requires sign-in');
  }
  setAcceptingResponses(a: boolean) {
    this.accepting = a;
    return this;
  }
  isAcceptingResponses() {
    return this.accepting;
  }
  deleteAllResponses() {
    this.responses = 0;
    return this;
  }
  setDestination(_type: string, _ssId: string) {
    const ss = this.env.ss;
    const sheet = ss.insertSheet('Form responses 1');
    sheet.formUrl = this.getEditUrl();
    ss.formUrl = this.getEditUrl();
    sheet.appendRow(['Timestamp', ...this.items.map((i) => i.title)]);
    return this;
  }
}

/* ---------------- environment ---------------- */

export class GoogleEnv {
  ss = new FakeSpreadsheet();
  ui = new FakeUi();
  forms: FakeForm[] = [];
  props = new Map<string, string>();
  triggers: { fn: string; kind: string; at?: Date }[] = [];
  sentMail: any[] = [];
  failingAddresses = new Set<string>();
  quota = 100;
  lockAvailable = true;
  me = 'organiser@gmail.com';
  context: vm.Context;

  constructor() {
    const env = this;
    const conditionalBuilder = () => {
      const rule: any = {};
      const b: any = {
        whenTextEqualTo: (t: string) => ((rule.text = t), b),
        setBackground: (c: string) => ((rule.bg = c), b),
        setFontColor: (c: string) => ((rule.fg = c), b),
        setRanges: () => b,
        build: () => rule,
      };
      return b;
    };
    const globals: Record<string, unknown> = {
      console,
      // Share the host's Date so dates created by the fakes pass the script's `instanceof Date` checks,
      // as Sheets dates do in Apps Script.
      Date,
      SpreadsheetApp: {
        getActiveSpreadsheet: () => env.ss,
        getActive: () => env.ss,
        getUi: () => env.ui,
        flush: () => {},
        newConditionalFormatRule: conditionalBuilder,
      },
      FormApp: {
        DestinationType: { SPREADSHEET: 'SPREADSHEET' },
        create: (title: string) => {
          const form = new FakeForm(`form${env.forms.length + 1}`, title, env);
          env.forms.push(form);
          return form;
        },
        openById: (id: string) => {
          const f = env.forms.find((x) => x.id === id);
          if (!f) throw new Error('No item with the given ID could be found');
          return f;
        },
        openByUrl: (url: string) => {
          const f = env.forms.find((x) => x.getEditUrl() === url);
          if (!f) throw new Error('No form at that URL');
          return f;
        },
        createTextValidation: () => new Builder(),
        createParagraphTextValidation: () => new Builder(),
      },
      MailApp: {
        sendEmail: (options: any) => {
          if (env.quota <= 0) throw new Error('Service invoked too many times for one day: email.');
          if (env.failingAddresses.has(options.to)) throw new Error(`Invalid email: ${options.to}`);
          env.quota--;
          env.sentMail.push(options);
        },
        getRemainingDailyQuota: () => env.quota,
      },
      PropertiesService: {
        getDocumentProperties: () => ({
          getProperty: (k: string) => env.props.get(k) ?? null,
          setProperty: (k: string, v: string) => env.props.set(k, v),
          deleteProperty: (k: string) => env.props.delete(k),
        }),
      },
      LockService: {
        getDocumentLock: () => ({
          tryLock: () => env.lockAvailable,
          waitLock: () => {
            if (!env.lockAvailable) throw new Error('Lock timeout');
          },
          releaseLock: () => {},
        }),
      },
      ScriptApp: {
        getProjectTriggers: () =>
          env.triggers.map((t) => ({ getHandlerFunction: () => t.fn, _t: t })),
        deleteTrigger: (t: any) => (env.triggers = env.triggers.filter((x) => x !== t._t)),
        newTrigger: (fn: string) => ({
          forSpreadsheet: () => ({ onFormSubmit: () => ({ create: () => env.triggers.push({ fn, kind: 'formSubmit' }) }) }),
          timeBased: () => ({ at: (at: Date) => ({ create: () => env.triggers.push({ fn, kind: 'time', at }) }) }),
        }),
      },
      Utilities: { getUuid: () => randomUUID(), formatDate, parseDate },
      Session: { getEffectiveUser: () => ({ getEmail: () => env.me }) },
      HtmlService: {
        createHtmlOutput: (html: string) => {
          const out: any = { html };
          out.setWidth = () => out;
          out.setHeight = () => out;
          return out;
        },
      },
    };
    this.context = vm.createContext(globals);
    vm.runInContext(readFileSync(SCRIPT_PATH, 'utf8'), this.context, { filename: 'KrisKringle.gs' });
  }

  /** Calls a function defined in the script. */
  run<T = unknown>(fn: string, ...args: unknown[]): T {
    const f = this.context[fn] as (...a: unknown[]) => T;
    if (typeof f !== 'function') throw new Error(`No function ${fn} in script`);
    return f(...args);
  }

  /** Evaluates an expression in the script's scope (for its constants). */
  evaluate<T = unknown>(expression: string): T {
    return vm.runInContext(expression, this.context) as T;
  }

  get form() {
    return this.forms[0];
  }

  sheet(name: string) {
    return this.ss.getSheetByName(name)!;
  }

  /** Simulates someone submitting the Google Form. Returns false if the form is closed. */
  submit(answers: { name: string; email: string; prefs: string; avoid?: string }) {
    if (!this.form.accepting) return false;
    const named: Record<string, string[]> = {
      Timestamp: [new Date().toISOString()],
      'Full name': [answers.name],
      'Work email': [answers.email],
      'Gift preferences and interests': [answers.prefs],
      'Gifts or items to avoid': [answers.avoid ?? ''],
    };
    this.sheet('Form responses 1').appendRow([new Date(), answers.name, answers.email, answers.prefs, answers.avoid ?? '']);
    this.form.responses++;
    const trigger = this.triggers.find((t) => t.kind === 'formSubmit');
    if (!trigger) throw new Error('No form-submit trigger installed');
    this.run(trigger.fn, { namedValues: named });
    return true;
  }

  people() {
    return this.sheet('Participants').rows();
  }

  draw() {
    return this.sheet('Draw (secret)').rows();
  }
}
