/**
 * In-memory stubs for the Google Apps Script APIs this project uses.
 * Deliberately narrow: it implements exactly the surface the .gs files touch,
 * so if production code starts using a new API the harness will fail loudly
 * rather than silently passing.
 *
 * This lets the real source run under Node (see tests/run.js).
 */

const crypto = require('crypto');

// ---------------------------------------------------------------------------
// Date/time helpers
// ---------------------------------------------------------------------------

const MONTH_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function partsInTz(date, tz) {
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false, weekday: 'short'
  });
  const out = {};
  dtf.formatToParts(date).forEach(function (p) { out[p.type] = p.value; });
  if (out.hour === '24') out.hour = '00';
  return out;
}

function tzOffsetMinutes(date, tz) {
  const p = partsInTz(date, tz);
  const asUtc = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute), Number(p.second));
  return (asUtc - Math.floor(date.getTime() / 1000) * 1000) / 60000;
}

/**
 * Realm-agnostic date check. Dates created inside the vm context are NOT
 * `instanceof Date` in this realm, which would silently break every timestamp.
 */
function isDate(v) {
  return !!v && typeof v === 'object' && typeof v.getTime === 'function' && !isNaN(v.getTime());
}

function formatDate(date, tz, pattern) {
  if (!isDate(date)) return '';
  const p = partsInTz(date, tz);
  const map = {
    yyyy: p.year,
    MMMM: MONTH_LONG[Number(p.month) - 1],
    MMM: MONTH_SHORT[Number(p.month) - 1],
    EEE: p.weekday,
    MM: p.month,
    dd: p.day,
    HH: p.hour,
    mm: p.minute,
    ss: p.second,
    H: String(Number(p.hour)),
    d: String(Number(p.day))
  };
  return String(pattern).replace(/yyyy|MMMM|MMM|EEE|MM|dd|HH|mm|ss|H|d/g, function (m) { return map[m] !== undefined ? map[m] : m; });
}

function parseDateInTz(str, tz, pattern) {
  const tokens = [];
  const regex = String(pattern).replace(/yyyy|MM|dd|HH|mm|ss/g, function (m) { tokens.push(m); return '(\\d+)'; });
  const match = String(str).match(new RegExp('^' + regex + '$'));
  if (!match) throw new Error('parseDate: format mismatch');
  const vals = {};
  tokens.forEach(function (tok, i) { vals[tok] = Number(match[i + 1]); });
  const guess = Date.UTC(vals.yyyy || 1970, (vals.MM || 1) - 1, vals.dd || 1, vals.HH || 0, vals.mm || 0, vals.ss || 0);
  const offset = tzOffsetMinutes(new Date(guess), tz);
  return new Date(guess - offset * 60000);
}

// ---------------------------------------------------------------------------
// Spreadsheet stubs
// ---------------------------------------------------------------------------

class FakeRange {
  constructor(sheet, row, col, numRows, numCols) {
    this.sheet = sheet;
    this.row = row;
    this.col = col;
    this.numRows = numRows === undefined ? 1 : numRows;
    this.numCols = numCols === undefined ? 1 : numCols;
  }
  getValues() {
    const out = [];
    for (let r = 0; r < this.numRows; r++) {
      const rowVals = [];
      for (let c = 0; c < this.numCols; c++) {
        const v = this.sheet._get(this.row + r, this.col + c);
        rowVals.push(v);
      }
      out.push(rowVals);
    }
    return out;
  }
  setValues(values) {
    if (!Array.isArray(values)) throw new Error('setValues expects a 2D array');
    values.forEach((rowVals, r) => {
      if (rowVals.length !== this.numCols) {
        throw new Error('setValues width mismatch: got ' + rowVals.length + ', range is ' + this.numCols);
      }
      rowVals.forEach((v, c) => this.sheet._set(this.row + r, this.col + c, v));
    });
    return this;
  }
  setValue(v) { this.sheet._set(this.row, this.col, v); return this; }
  getValue() { return this.sheet._get(this.row, this.col); }
  clearContent() {
    for (let r = 0; r < this.numRows; r++) for (let c = 0; c < this.numCols; c++) this.sheet._set(this.row + r, this.col + c, '');
    return this;
  }
  setFontWeight() { return this; }
}

class FakeSheet {
  constructor(name) { this.name = name; this.grid = {}; this.frozenRows = 0; }
  getName() { return this.name; }
  _key(r, c) { return r + ':' + c; }
  _get(r, c) {
    const v = this.grid[this._key(r, c)];
    return v === undefined ? '' : v;
  }
  _set(r, c, v) { this.grid[this._key(r, c)] = v; }
  getLastRow() {
    let last = 0;
    Object.keys(this.grid).forEach((k) => {
      const [r, c] = k.split(':').map(Number);
      const v = this.grid[k];
      if (v !== '' && v !== null && v !== undefined && r > last) last = r;
    });
    return last;
  }
  getLastColumn() {
    let last = 0;
    Object.keys(this.grid).forEach((k) => {
      const [r, c] = k.split(':').map(Number);
      const v = this.grid[k];
      if (v !== '' && v !== null && v !== undefined && c > last) last = c;
    });
    return last;
  }
  getRange(row, col, numRows, numCols) { return new FakeRange(this, row, col, numRows, numCols); }
  getDataRange() { return new FakeRange(this, 1, 1, Math.max(this.getLastRow(), 1), Math.max(this.getLastColumn(), 1)); }
  clear() { this.grid = {}; }
  setFrozenRows(n) { this.frozenRows = n; }
  setColumnWidth() {}
  activate() {}
  appendRow(values) { const r = this.getLastRow() + 1; values.forEach((v, i) => this._set(r, i + 1, v)); }
}

class FakeSpreadsheet {
  constructor(id, url, name) { this.id = id; this.url = url; this.name = name || id; this.sheets = {}; this.editors = []; }
  getName() { return this.name; }
  getId() { return this.id; }
  getUrl() { return this.url; }
  getSheetByName(name) { return this.sheets[name] || null; }
  insertSheet(name) { const s = new FakeSheet(name); this.sheets[name] = s; return s; }
  /**
   * A tripwire, not a feature: sharing is a manual act by the client, so any
   * source that reaches for addEditor shows up as a non-empty editor list.
   */
  addEditor(email) { this.editors.push(email); return this; }
  toast() {}
}

// ---------------------------------------------------------------------------
// Environment
// ---------------------------------------------------------------------------

function createEnv(options) {
  options = options || {};
  const tz = options.tz || 'America/Toronto';

  // Bound mode: this script is attached to exactly one workbook, so the harness
  // has exactly one. `openDocument: false` simulates the trigger case where no
  // document is open and the container has to be resolved from script
  // properties — the documented behaviour the whole design leans on.
  const spreadsheets = {};
  const seed = new FakeSpreadsheet('sheet-abc123', 'https://docs.google.com/spreadsheets/d/sheet-abc123/edit', 'Primary');
  spreadsheets[seed.getId()] = seed;

  const state = {
    spreadsheets: spreadsheets,
    spreadsheet: seed,
    created: [],
    activeId: options.openDocument === false ? null : seed.getId(),
    uiAvailable: options.openDocument === false ? false : true,
    menus: [],
    dialogs: [],
    alerts: [],
    prompts: [],
    promptAnswers: [],
    alertAnswer: 'OK',
    properties: {},
    userEmail: options.userEmail || 'owner@client.com',
    // Who a trigger runs as, and who the deployment executes as.
    effectiveEmail: options.effectiveUser || options.userEmail || 'owner@client.com',
    sendAs: options.sendAs || options.userEmail || 'owner@client.com',
    serviceUrl: options.serviceUrl || 'https://script.google.com/macros/s/TESTDEPLOY/exec',
    authStatus: options.authStatus || 'AUTHORIZED',
    sent: [],
    threads: [],
    searchHandler: null,
    fetchHandler: null,
    quota: options.quota === undefined ? 1500 : options.quota,
    triggers: [],
    logs: []
  };

  // NOTE: there is deliberately no DriveApp stub. The engine asks for no Drive
  // scope at all — sharing the template is a click the agency makes in Drive —
  // so if production code ever reaches for DriveApp again, this harness fails
  // loudly instead of quietly adding a permission every client has to grant.

  /** Swaps the identity this execution runs as. */
  state.actAs = function (email, opts) {
    opts = opts || {};
    state.userEmail = email;
    state.effectiveEmail = opts.effective || email;
    state.sendAs = opts.sendAs || email;
    return state;
  };

  /** The last dialog opened, or null. */
  state.lastDialog = function () {
    return state.dialogs.length ? state.dialogs[state.dialogs.length - 1] : null;
  };
  state.openSheet = function (id) { return spreadsheets[id]; };

  const Utilities = {
    Charset: { UTF_8: 'UTF_8' },
    DigestAlgorithm: { SHA_256: 'SHA_256' },
    formatDate: formatDate,
    parseDate: parseDateInTz,
    sleep: function () { /* no-op in tests */ },
    newBlob: function (data) {
      let buf;
      if (Buffer.isBuffer(data)) buf = data;
      else if (Array.isArray(data)) buf = Buffer.from(Uint8Array.from(data.map(function (b) { return b & 0xff; })));
      else buf = Buffer.from(String(data), 'utf8');
      return {
        getBytes: function () { return Array.from(new Int8Array(buf)); },
        getDataAsString: function () { return buf.toString('utf8'); }
      };
    },
    computeDigest: function (alg, value) {
      return Array.from(new Int8Array(crypto.createHash('sha256').update(String(value), 'utf8').digest()));
    },
    computeHmacSha256Signature: function (value, key) {
      return Array.from(new Int8Array(crypto.createHmac('sha256', String(key)).update(String(value), 'utf8').digest()));
    },
    base64Encode: function (data) {
      if (typeof data === 'string') return Buffer.from(data, 'utf8').toString('base64');
      return Buffer.from(Uint8Array.from(Array.from(data).map((b) => b & 0xff))).toString('base64');
    },
    base64EncodeWebSafe: function (data) {
      return Utilities.base64Encode(data).replace(/\+/g, '-').replace(/\//g, '_');
    },
    base64Decode: function (str) {
      return Array.from(new Int8Array(Buffer.from(String(str).replace(/\s+/g, ''), 'base64')));
    },
    base64DecodeWebSafe: function (str) {
      let s = String(str).replace(/-/g, '+').replace(/_/g, '/').replace(/\s+/g, '');
      while (s.length % 4) s += '=';
      return Array.from(new Int8Array(Buffer.from(s, 'base64')));
    }
  };

  const SpreadsheetApp = {
    getActiveSpreadsheet: function () {
      return state.activeId ? spreadsheets[state.activeId] || null : null;
    },
    openById: function (id) {
      const found = spreadsheets[String(id)];
      if (!found) throw new Error('spreadsheet not found: ' + id);
      return found;
    },
    create: function (name) {
      const id = 'sheet-created-' + (state.created.length + 1);
      const sheet = new FakeSpreadsheet(id, 'https://docs.google.com/spreadsheets/d/' + id + '/edit', name);
      spreadsheets[id] = sheet;
      state.created.push(sheet);
      return sheet;
    },
    getUi: function () {
      if (!state.uiAvailable) throw new Error('Cannot call getUi() from this context');
      return ui;
    }
  };

  /**
   * Spreadsheet UI stub. Records menus, dialogs, alerts and prompts so tests can
   * assert what a client would actually be shown, and can script answers.
   */
  const ui = {
    ButtonSet: { OK: 'OK', OK_CANCEL: 'OK_CANCEL', YES_NO: 'YES_NO', YES_NO_CANCEL: 'YES_NO_CANCEL' },
    Button: { OK: 'OK', CANCEL: 'CANCEL', YES: 'YES', NO: 'NO' },
    createMenu: function (title) {
      const items = [];
      const menu = {
        title: title,
        items: items,
        addItem: function (label, fn) { items.push({ label: label, fn: fn }); return menu; },
        addSeparator: function () { items.push({ separator: true }); return menu; },
        addSubMenu: function (sub) { items.push({ submenu: sub }); return menu; },
        addToUi: function () { state.menus.push(menu); return menu; }
      };
      return menu;
    },
    showModalDialog: function (output, title) {
      const html = output && output.html ? output.html : '';
      state.dialogs.push({ title: title, html: html });
      return output;
    },
    alert: function (a, b) {
      state.alerts.push({ title: a, body: b === undefined ? '' : String(b) });
      return state.alertAnswer;
    },
    prompt: function (title, text) {
      state.prompts.push({ title: title, text: String(text || '') });
      const answer = state.promptAnswers.length ? state.promptAnswers.shift() : '';
      const cancelled = answer === null;
      return {
        getSelectedButton: function () { return cancelled ? 'CANCEL' : 'OK'; },
        getResponseText: function () { return cancelled ? '' : String(answer); }
      };
    }
  };

  const PropertiesService = {
    getScriptProperties: function () {
      return {
        getProperty: function (k) { return Object.prototype.hasOwnProperty.call(state.properties, k) ? state.properties[k] : null; },
        setProperty: function (k, v) { state.properties[k] = v; },
        deleteProperty: function (k) { delete state.properties[k]; }
      };
    }
  };

  const LockService = {
    getScriptLock: function () { return { tryLock: function () { return true; }, waitLock: function () {}, releaseLock: function () {} }; }
  };

  const MailApp = { getRemainingDailyQuota: function () { return state.quota; } };

  /**
   * Tag-based fake search: a seeded thread matches when any of its tags appears
   * in the query text. Tests tag threads with the search terms that should find
   * them (e.g. ['in:inbox'], ['mailer-daemon'], ['feedback-loop']).
   */
  const GmailApp = {
    search: function (query, start, max) {
      if (state.searchHandler) return state.searchHandler(query, start, max) || [];
      const q = String(query);
      return state.threads.filter(function (t) {
        return (t.tags || []).some(function (tag) { return q.indexOf(tag) !== -1; });
      }).slice(0, max || 100);
    },
    sendEmail: function (to, subject, body, opts) {
      state.sent.push({ transport: 'gmailapp', to: to, subject: subject, text: body, html: opts && opts.htmlBody });
      return { getId: function () { return 'msg-' + state.sent.length; } };
    },
    getThreadById: function (id) { return state.threads.find(function (t) { return t.getId() === id; }) || null; }
  };

  const Gmail = {
    Users: {
      getProfile: function () { return { emailAddress: state.sendAs }; },
      Messages: {
        send: function (payload, userId) {
          const raw = Buffer.from(String(payload.raw).replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
          state.sent.push({ transport: 'gmail-api', raw: raw, threadId: payload.threadId || '', userId: userId });
          return { id: 'api-msg-' + state.sent.length, threadId: payload.threadId || ('thread-' + state.sent.length) };
        }
      }
    }
  };

  const ScriptApp = {
    AuthMode: { FULL: 'FULL' },
    getService: function () {
      return { getUrl: function () { return state.serviceUrl; } };
    },
    getAuthorizationInfo: function () {
      return {
        getAuthorizationStatus: function () { return state.authStatus; },
        getAuthorizationUrl: function () { return 'https://accounts.google.com/o/oauth2/auth?test=1'; }
      };
    },
    getProjectTriggers: function () { return state.triggers.slice(); },
    deleteTrigger: function (t) {
      const i = state.triggers.indexOf(t);
      if (i !== -1) state.triggers.splice(i, 1);
    },
    /**
     * Models the real builder chain: nothing is registered until create() is
     * called, and the returned trigger object exposes the handler name the way
     * ScriptApp.getProjectTriggers() does.
     */
    newTrigger: function (fn) {
      const make = function () {
        return {
          getHandlerFunction: function () { return fn; },
          getUniqueId: function () { return 'trigger-' + state.triggers.length; },
          timeBased: function () { return tb; }
        };
      };
      const register = function () {
        const trigger = make();
        state.triggers.push(trigger);
        return trigger;
      };
      const tb = {
        everyMinutes: function () { return { create: register }; },
        everyHours: function () { return { create: register }; },
        atHour: function () {
          return {
            nearMinute: function () { return { everyDays: function () { return { create: register }; } }; },
            everyDays: function () { return { create: register }; }
          };
        },
        onWeekDay: function () { return { atHour: function () { return { nearMinute: function () { return { create: register }; } }; } }; },
        everyDays: function () { return { atHour: function () { return { nearMinute: function () { return { create: register }; } }; } }; }
      };
      return { timeBased: function () { return tb; } };
    }
  };

  const UrlFetchApp = {
    fetch: function (url, params) {
      if (state.fetchHandler) return state.fetchHandler(url, params);
      return { getContentText: function () { return JSON.stringify({ ok: true, role: 'client' }); } };
    }
  };

  const Session = {
    getActiveUser: function () { return { getEmail: function () { return state.userEmail; } }; },
    getEffectiveUser: function () { return { getEmail: function () { return state.effectiveEmail; } }; }
  };

  const ContentService = {
    MimeType: { JSON: 'JSON' },
    createTextOutput: function (text) {
      const out = {
        text: String(text),
        getContent: function () { return out.text; },
        setMimeType: function () { return out; }
      };
      return out;
    }
  };

  const HtmlService = {
    createHtmlOutput: function (html) {
      const out = {
        html: html,
        setTitle: function () { return out; },
        setWidth: function () { return out; },
        setHeight: function () { return out; }
      };
      return out;
    }
  };

  return {
    state: state,
    globals: {
      SpreadsheetApp: SpreadsheetApp,
      Utilities: Utilities,
      PropertiesService: PropertiesService,
      LockService: LockService,
      MailApp: MailApp,
      GmailApp: GmailApp,
      Gmail: Gmail,
      ScriptApp: ScriptApp,
      UrlFetchApp: UrlFetchApp,
      Session: Session,
      ContentService: ContentService,
      HtmlService: HtmlService,
      console: { log: function (m) { state.logs.push(String(m)); } }
    }
  };
}

module.exports = { createEnv: createEnv, formatDate: formatDate };
