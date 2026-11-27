/**
 * Bifro Outreach OS — Util.gs
 * Shared helpers: spreadsheet access + a per-execution write cache, date math,
 * crypto signing, small string/number utilities.
 *
 * IMPORTANT PERFORMANCE NOTE
 * Apps Script gives us ~6 minutes per execution. Every tab is therefore read
 * once per run into CACHE and written back once with a single setValues().
 * Never call getRange()/setValue() inside a per-lead loop.
 */

const CACHE = { tabs: {}, flushed: {} };
const SS_CACHE = { sheet: null, id: '' };
/** Per-execution memo: the acting account, the resolved container, timezone. */
const SESSION_CACHE = { email: null, sheetId: null, tz: '' };

/**
 * The spreadsheet this execution should work on.
 *
 * This script is BOUND to one client's sheet (they made their own copy of the
 * template), so there is exactly one workbook in play and no tenancy question
 * to answer. Resolution order:
 *
 *   1. an explicit id (the agency console acting on its own workbook)
 *   2. the container id remembered in Script Properties — this is the one that
 *      matters inside a time-driven trigger, where no document is "open"
 *   3. the currently open document (menu, dialog)
 */
function ss_(explicitId) {
  const wantId = String(explicitId || '');
  if (SS_CACHE.sheet && (!wantId || SS_CACHE.id === wantId)) return SS_CACHE.sheet;

  const id = wantId || workspaceSheetId_();
  if (id) {
    const opened = SpreadsheetApp.openById(id);
    SS_CACHE.sheet = opened;
    SS_CACHE.id = id;
    return opened;
  }

  const active = SpreadsheetApp.getActiveSpreadsheet();
  if (active) {
    SS_CACHE.sheet = active;
    SS_CACHE.id = active.getId();
    return active;
  }
  throw new Error('This script is not bound to a spreadsheet. Open your Bifro Outreach workbook and run the action from its menu.');
}

/**
 * The workspace timezone. Must be safe to ask before a workspace exists: the
 * first thing provisioning does is write a timestamp, and at that moment there
 * is no Config tab to read yet.
 */
function tz_() {
  if (SESSION_CACHE.tz) return SESSION_CACHE.tz;
  let resolved = '';
  try { resolved = String(cfgGet_('timezone') || '').trim(); } catch (e) { resolved = ''; }
  if (!resolved) resolved = props_().getProperty(PROPS.timezone) || '';
  if (!resolved) resolved = CONFIG_DEFAULTS.timezone;
  SESSION_CACHE.tz = resolved;
  return resolved;
}

function sheetUrl_() {
  try { return ss_().getUrl(); } catch (e) { return ''; }
}

function actorEmail_() {
  try { return Session.getActiveUser().getEmail() || ''; } catch (e) { return ''; }
}

/**
 * The spreadsheet UI, or null when there is no document open.
 * Menus and dialogs are unavailable inside a trigger, so every menu action has
 * to survive being called where getUi() throws.
 */
function safeUi_() {
  try {
    return SpreadsheetApp.getUi();
  } catch (e) {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Tab access + write cache
// ---------------------------------------------------------------------------

function ensureTab_(name) {
  const ss = ss_();
  let sheet = ss.getSheetByName(name);
  const headers = HEADERS[name] || [];
  if (!sheet) {
    sheet = ss.insertSheet(name);
    if (headers.length) {
      sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
      sheet.setFrozenRows(1);
    }
    return sheet;
  }
  if (headers.length) {
    const lastCol = Math.max(sheet.getLastColumn(), 1);
    const current = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
    const matches = headers.every(function (h, i) { return String(current[i] || '') === h; });
    if (!matches) {
      sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
      sheet.setFrozenRows(1);
    }
  }
  return sheet;
}

/** Reads a whole tab once and returns { name, sheet, headers, rows[] }. */
function getTab_(name) {
  if (CACHE.tabs[name]) return CACHE.tabs[name];
  const sheet = ensureTab_(name);
  const headers = HEADERS[name] || [];
  const lastRow = sheet.getLastRow();
  let rows = [];
  if (lastRow > 1 && headers.length) {
    const values = sheet.getRange(2, 1, lastRow - 1, headers.length).getValues();
    rows = values.map(function (v, i) {
      const o = { __row: i + 2 };
      for (let c = 0; c < headers.length; c++) o[headers[c]] = v[c];
      return o;
    });
  }
  const tab = { name: name, sheet: sheet, headers: headers, rows: rows };
  CACHE.tabs[name] = tab;
  return tab;
}

function markDirty_(name) { CACHE.flushed[name] = false; }

/**
 * Rows appended during this execution are pushed straight into tab.rows, so any
 * read (find by id, count, iterate) sees them immediately. The whole array is
 * written back in one setValues() on flush. Never mutate tab.rows directly.
 */
function allRows_(name) { return getTab_(name).rows; }

/** Appends a row object to a tab. Written back with the rest of the tab. */
function addRow_(name, obj) {
  const tab = getTab_(name);
  tab.rows.push(obj);
  markDirty_(name);
  return obj;
}

function touchTab_(name) { markDirty_(name); }

/** Rewrites a tab body in a single API call. */
function flushTab_(name) {
  if (CACHE.flushed[name]) return;
  const tab = getTab_(name);
  const headers = tab.headers;
  if (!headers.length) { CACHE.flushed[name] = true; return; }
  const rows = tab.rows;
  const sheet = tab.sheet;
  if (!rows.length) {
    if (sheet.getLastRow() > 1) sheet.getRange(2, 1, sheet.getLastRow() - 1, headers.length).clearContent();
    CACHE.flushed[name] = true;
    return;
  }
  const values = rows.map(function (o) {
    return headers.map(function (h) { return o[h] === undefined || o[h] === null ? '' : o[h]; });
  });
  // Guard: if the sheet has stale rows below, clear them first.
  const existing = sheet.getLastRow();
  if (existing > values.length + 1) {
    sheet.getRange(values.length + 2, 1, existing - values.length - 1, headers.length).clearContent();
  }
  sheet.getRange(2, 1, values.length, headers.length).setValues(values);
  // Update __row in place rather than rebuilding the objects: callers hold
  // references to these rows (a campaign being materialised, a lead mid-send)
  // and a rebuild would silently detach every one of them.
  rows.forEach(function (o, i) { o.__row = i + 2; });
  CACHE.flushed[name] = true;
}

function flushAll_() {
  Object.keys(CACHE.tabs).forEach(function (name) { flushTab_(name); });
}

/** Bulk-replaces a tab's rows (used by imports and repairs). */
function replaceTab_(name, objects) {
  const tab = getTab_(name);
  tab.rows = objects.slice();
  markDirty_(name);
  flushTab_(name);
}

/** Reads an arbitrary named tab (user-owned, e.g. an import staging tab) raw. */
function readRawTab_(name) {
  const sheet = ss_().getSheetByName(name);
  if (!sheet) return { headers: [], rows: [] };
  const values = sheet.getDataRange().getValues();
  if (!values.length) return { headers: [], rows: [] };
  const headers = values.shift().map(function (h) { return String(h || '').trim(); });
  return { headers: headers, rows: values };
}

// ---------------------------------------------------------------------------
// Dates
// ---------------------------------------------------------------------------

const DATE_FMT = 'yyyy-MM-dd HH:mm:ss';

function now_() { return new Date(); }

/** Duck-typed date check: works across realms and for Sheets date serials. */
function isDate_(v) {
  return !!v && typeof v === 'object' && typeof v.getTime === 'function' && !isNaN(v.getTime());
}

function fmt_(d, pattern) {
  if (!isDate_(d)) return '';
  return Utilities.formatDate(d, tz_(), pattern || DATE_FMT);
}

function iso_(d) { return fmt_(d || now_(), DATE_FMT); }

function dateOnly_(d) { return fmt_(d || now_(), 'yyyy-MM-dd'); }

/** Parses Dates, sheet serials/epoch numbers, and common string formats. */
function parseDate_(v) {
  if (isDate_(v)) return v;
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') {
    if (v > 1000000000000) return new Date(v);          // epoch ms
    if (v > 100000000) return new Date(v * 1000);       // epoch s
    const serial = (v - 25569) * 86400 * 1000;          // Sheets/Excel serial
    return new Date(serial);
  }
  const s = String(v).trim();
  if (!s) return null;
  // Timestamps are written by iso_() in the workbook timezone. Parse them in
  // that timezone first: new Date('2026-01-01T09:00:00') would use the
  // runtime's zone, which is not necessarily the workbook's (and differs
  // between a developer's laptop and an Apps Script runtime).
  const normalized = s.replace('T', ' ');
  const formats = ['yyyy-MM-dd HH:mm:ss', 'yyyy-MM-dd HH:mm', 'yyyy-MM-dd', 'MM/dd/yyyy HH:mm', 'MM/dd/yyyy'];
  for (let i = 0; i < formats.length; i++) {
    try {
      const d = Utilities.parseDate(normalized, tz_(), formats[i]);
      if (d && !isNaN(d.getTime())) return d;
    } catch (e) { /* try next */ }
  }
  // Last resort: an explicit offset (Z or ±hh:mm) parses correctly anywhere.
  const loose = new Date(s);
  return isNaN(loose.getTime()) ? null : loose;
}

function addDays_(d, days) { const x = new Date(d.getTime()); x.setDate(x.getDate() + days); return x; }

/**
 * A specific clock time on a specific day, resolved in the workbook timezone.
 * Date#setHours would use the runtime's timezone, which is not necessarily the
 * one the sheet is configured for.
 */
function dateAtHour_(dayDate, hour, minute) {
  const day = fmt_(dayDate, 'yyyy-MM-dd');
  const hh = ('0' + Math.floor(hour)).slice(-2);
  const mm = ('0' + Math.floor(minute || 0)).slice(-2);
  return Utilities.parseDate(day + ' ' + hh + ':' + mm + ':00', tz_(), 'yyyy-MM-dd HH:mm:ss');
}

function addMonths_(d, months) {
  const x = new Date(d.getTime());
  x.setMonth(x.getMonth() + months);
  return x;
}

function dayKey_(d) { return fmt_(d, 'yyyy-MM-dd'); }

function hoursBetween_(a, b) { return (b.getTime() - a.getTime()) / 3600000; }

function minutesSince_(a) { return (now_().getTime() - a.getTime()) / 60000; }

/** Deterministic 0..n-1 value from a string (stable jitter across retries). */
function stableHash_(str, n) {
  let h = 2166136261;
  const s = String(str);
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h) % n;
}

// ---------------------------------------------------------------------------
// Crypto / tokens
// ---------------------------------------------------------------------------

function sha256Hex_(s) {
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(s), Utilities.Charset.UTF_8);
  return bytes.map(function (b) { return ((b & 0xff) + 0x100).toString(16).slice(1); }).join('');
}

function randomToken_(length) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(Math.random()) + String(Date.now()) + String(Math.random()));
  let out = '';
  for (let i = 0; i < (length || 16); i++) out += chars.charAt(bytes[i % bytes.length] & 31);
  return out;
}

function leadId_(email) { return 'L' + sha256Hex_(normalizeEmail_(email)).slice(0, 10); }

/**
 * NOTE: there is deliberately no unsubscribe token any more.
 * Signed one-click links only made sense with a public endpoint, and a public
 * endpoint cannot write to a client-owned workbook. Opt-out is by reply, so the
 * only thing that needs signing is nothing at all — which is also one less
 * secret to rotate.
 */

// ---------------------------------------------------------------------------
// Strings / numbers
// ---------------------------------------------------------------------------

function normalizeEmail_(v) {
  let s = String(v === null || v === undefined ? '' : v).trim().toLowerCase();
  const angle = s.match(/<([^>]+)>/);
  if (angle) s = angle[1].trim();
  return s.replace(/^mailto:/, '').replace(/[\s]+/g, '');
}

function isEmail_(v) {
  return /^[^\s@,;<>"]+@[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/i.test(String(v || '').trim());
}

function emailDomain_(email) {
  const at = String(email || '').lastIndexOf('@');
  return at === -1 ? '' : String(email).slice(at + 1).toLowerCase();
}

function isGenericInbox_(email) {
  const local = String(email || '').split('@')[0].toLowerCase();
  return GENERIC_INBOX.indexOf(local + '@') !== -1 || GENERIC_INBOX.some(function (p) { return local === p.replace('@', ''); });
}

function num_(v, fallback) {
  const n = typeof v === 'number' ? v : parseFloat(String(v === null || v === undefined ? '' : v).replace(/[^0-9.\-]/g, ''));
  return isNaN(n) ? (fallback === undefined ? 0 : fallback) : n;
}

function bool_(v) {
  if (v === true) return true;
  if (v === false || v === null || v === undefined || v === '') return false;
  const s = String(v).trim().toLowerCase();
  return s === 'true' || s === 'yes' || s === 'y' || s === '1' || s === 'on' || s === 'enabled';
}

function isBlank_(v) { return v === null || v === undefined || String(v).trim() === ''; }

function escapeHtml_(s) {
  return String(s === null || s === undefined ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function escapeRegex_(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

function truncate_(s, n) {
  const str = String(s === null || s === undefined ? '' : s);
  return str.length <= n ? str : str.slice(0, n - 1) + '…';
}

function pct_(part, total, decimals) {
  if (!total) return 0;
  return Number(((part / total) * 100).toFixed(decimals === undefined ? 2 : decimals));
}

function round_(n, decimals) {
  const f = Math.pow(10, decimals === undefined ? 2 : decimals);
  return Math.round(n * f) / f;
}

function key_(s) { return String(s === null || s === undefined ? '' : s).trim().toLowerCase(); }

function sumBy_(arr, fn) {
  return arr.reduce(function (acc, x) { return acc + num_(fn(x), 0); }, 0);
}

function groupBy_(arr, fn) {
  const out = {};
  arr.forEach(function (x) {
    const k = String(fn(x));
    (out[k] = out[k] || []).push(x);
  });
  return out;
}

function toast_(msg) {
  try {
    ss_().toast(String(msg), APP_NAME, 8);
  } catch (e) { /* not available in every context */ }
}

function logLine_(msg) {
  try { console.log('[' + APP_NAME + '] ' + msg); } catch (e) { /* ignore */ }
}

function sleepMs_(ms) {
  if (!ms || ms < 1) return;
  Utilities.sleep(Math.min(Math.round(ms), 280000));
}

function randomBetween_(min, max) {
  return min + Math.random() * (max - min);
}
