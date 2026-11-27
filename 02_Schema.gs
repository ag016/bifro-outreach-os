/**
 * Bifro Outreach OS — Schema.gs
 * Config tab read/write, workbook creation and repair, lead import + validation.
 */

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

function cfgGet_(key) {
  const tab = getTab_(TABS.config);
  const row = tab.rows.find(function (r) { return key_(r.key) === key_(key); });
  if (!row || isBlank_(row.value)) {
    return Object.prototype.hasOwnProperty.call(CONFIG_DEFAULTS, key) ? CONFIG_DEFAULTS[key] : '';
  }
  return row.value;
}

function cfgNum_(key, fallback) {
  const v = cfgGet_(key);
  const n = num_(v, NaN);
  if (isNaN(n)) return fallback === undefined ? num_(CONFIG_DEFAULTS[key], 0) : fallback;
  return n;
}

function cfgBool_(key) { return bool_(cfgGet_(key)); }

/**
 * Writes a config value. Flushes immediately by default so it survives a
 * crash mid-run; pass defer=true when seeding many keys in one go.
 */
function cfgSet_(key, value, notes, defer) {
  const tab = getTab_(TABS.config);
  const row = tab.rows.find(function (r) { return key_(r.key) === key_(key); });
  if (row) {
    row.value = value;
    if (notes !== undefined) row.notes = notes;
  } else {
    tab.rows.push({
      __row: tab.rows.length + 2,
      key: key,
      value: value,
      notes: notes || (Object.prototype.hasOwnProperty.call(CONFIG_DEFAULTS, key) ? 'default: ' + CONFIG_DEFAULTS[key] : '')
    });
  }
  markDirty_(TABS.config);
  if (!defer) flushTab_(TABS.config);
  return value;
}

function cfgAll_() {
  const out = {};
  Object.keys(CONFIG_DEFAULTS).forEach(function (k) { out[k] = cfgGet_(k); });
  return out;
}

function cfgMissing_() {
  return CONFIG_REQUIRED.filter(function (k) { return isBlank_(cfgGet_(k)); });
}

/**
 * Is the CALLER the agency? Checked in two steps, and both matter:
 *
 *   1. the script property `role` must be 'operator'. Script Properties do not
 *      travel with a spreadsheet — that is the documented behaviour of a
 *      container copy — so a client's copy can never inherit the flag no matter
 *      what its Config tab says; and
 *   2. the caller's own account must match the recorded operator address.
 *
 * Step 2 is the belt to step 1's braces. Client copies contain this file too,
 * and google.script.run can call any global function, so if a client somehow
 * reached an operator-only action it must still fail on identity.
 *
 * NOTE: `markAsOperatorConsole` is intentionally NOT on any menu. It is run
 * once, by hand, in Bifro's own console workbook — Extensions ▸ Apps Script ▸
 * select markAsOperatorConsole ▸ Run. A client never sees it.
 */
function isOperator_() {
  if (key_(props_().getProperty(PROPS.role) || '') !== 'operator') return false;
  const operator = operatorEmail_();
  if (!operator) return true;                 // single-tenant / bound script
  const me = currentUserEmail_();
  if (!me) return true;                       // anonymous hit on the operator's own deployment
  return key_(me) === key_(operator);
}

/** Marks this deployment as the agency console (run once, in Bifro's own copy). */
function markAsOperatorConsole() {
  const props = props_();
  props.setProperty(PROPS.role, 'operator');
  const me = normalizeEmail_(actorEmail_() || effectiveUserEmail_());
  if (me) props.setProperty(PROPS.operatorEmail, me);
  cfgSet_('role', 'operator', 'Agency console');
  if (me) cfgSet_('operator_email', me, 'Agency operator account');
  flushAll_();
  logEvent_('role', '', '', 'setup', 'Marked as agency console by ' + me, me);
  return true;
}

// ---------------------------------------------------------------------------
// Workbook setup
// ---------------------------------------------------------------------------

/**
 * Creates any missing tabs, seeds Config defaults, sequences and newsletters.
 * Idempotent, and safe to run against an explicit workspace (shared project
 * mode) or against the script's own container (bound mode).
 * @param {Object} opts { sheetId, withContent }
 */
function setupWorkbook(opts) {
  opts = opts || {};
  const sheet = ss_(opts.sheetId);

  // This script is bound to one workbook, so remembering the container is
  // unconditional — and it is what lets a time-driven trigger, which has no
  // open document, resolve the same workbook later.
  rememberBoundSheet_(sheet.getId());
  resetSessionCache_();

  Object.keys(TABS).forEach(function (k) { ensureTab_(TABS[k]); });

  seedConfig_();
  if (opts.withContent !== false) {
    seedSequences_();
    seedNewsletters_();
  }
  seedGuide_();
  buildDashboard_();
  flushAll_();
  return true;
}

function seedConfig_() {
  Object.keys(CONFIG_DEFAULTS).forEach(function (k) {
    const tab = getTab_(TABS.config);
    const exists = tab.rows.some(function (r) { return key_(r.key) === key_(k); });
    if (!exists) cfgSet_(k, CONFIG_DEFAULTS[k], undefined, true);
  });
  if (isBlank_(cfgGet_('warmup_start_date'))) cfgSet_('warmup_start_date', dateOnly_(), 'Send ramp starts here', true);
  try {
    const id = ss_().getId();
    if (isBlank_(cfgGet_('sheet_id'))) cfgSet_('sheet_id', id, 'This workbook ID', true);
    if (isBlank_(cfgGet_('engine_version'))) cfgSet_('engine_version', ENGINE_VERSION, 'Engine stamped when the workbook was prepared', true);
  } catch (e) { /* ignore */ }
}

// ---------------------------------------------------------------------------
// Leads import
// ---------------------------------------------------------------------------

/**
 * Column aliases so lists produced elsewhere (prospect research exports, CRM
 * exports, ad-platform lead dumps) map onto the Leads tab without editing.
 */
const LEAD_ALIASES = {
  email: ['email', 'business_email', 'business email', 'e-mail', 'email address', 'contact email'],
  first_name: ['first_name', 'first name', 'firstname', 'given name', 'contact first name'],
  last_name: ['last_name', 'last name', 'lastname', 'surname', 'contact last name'],
  company: ['company', 'business', 'business name', 'organization', 'organisation', 'account', 'company name'],
  phone: ['phone', 'telephone', 'phone number', 'mobile'],
  city: ['city', 'town', 'search market', 'market', 'location'],
  province: ['province', 'state', 'region'],
  category: ['category', 'industry', 'vertical', 'niche', 'type'],
  website: ['website', 'url', 'site', 'web'],
  priority: ['priority', 'tier', 'rank'],
  source: ['source', 'lead source', 'origin', 'campaign source', 'utm_source'],
  owner: ['owner', 'assigned to', 'rep', 'sales rep'],
  notes: ['notes', 'note', 'comments'],
  consent_basis: ['consent_basis', 'consent basis', 'consent', 'permission'],
  consent_date: ['consent_date', 'consent date', 'opt-in date', 'opt in date', 'form date', 'created date'],
  consent_evidence: ['consent_evidence', 'consent evidence', 'form', 'evidence', 'opt-in source']
};

function buildAliasMap_(headers) {
  const map = {};
  headers.forEach(function (h, i) {
    const norm = key_(h).replace(/[^a-z0-9]+/g, ' ').trim();
    if (!norm) return;
    Object.keys(LEAD_ALIASES).forEach(function (field) {
      if (map[field] !== undefined) return;
      if (LEAD_ALIASES[field].indexOf(norm) !== -1) map[field] = i;
    });
  });
  return map;
}

/**
 * Imports leads from a staging tab (default TABS.importTab) into the Leads tab.
 *
 * Dedupes on normalised email, validates syntax, skips suppressed addresses,
 * assigns a lead_id, and defaults consent so nothing can be sent without a
 * recorded basis. Returns a report object.
 *
 * @param {Object} opts { tab, defaultBasis, defaultSource, consentEvidence, batchName, dryRun }
 */
function importLeads(opts) {
  opts = opts || {};
  const tabName = opts.tab || TABS.importTab;
  const source = readRawTab_(tabName);
  if (!source.headers.length) {
    throw new Error('Import tab "' + tabName + '" is empty. Paste your lead list there (with a header row) first.');
  }
  const map = buildAliasMap_(source.headers);
  if (map.email === undefined) {
    throw new Error('No email column found in "' + tabName + '". Include a column named Email or Business email.');
  }

  const leads = getTab_(TABS.leads);
  const byEmail = {};
  leads.rows.forEach(function (r) { byEmail[normalizeEmail_(r.email)] = r; });

  const basis = opts.defaultBasis || 'Express';
  const evidence = opts.consentEvidence || tabName;
  const batch = opts.batchName || ('import-' + dateOnly_());
  const report = { tab: tabName, read: source.rows.length, imported: 0, duplicates: 0, invalid: 0, suppressed: 0, skipped: 0, errors: [] };

  source.rows.forEach(function (row, idx) {
    const pick = function (field) { return map[field] === undefined ? '' : row[map[field]]; };
    const email = normalizeEmail_(pick('email'));
    if (!email) { report.skipped++; return; }
    if (!isEmail_(email)) {
      report.invalid++;
      report.errors.push('Row ' + (idx + 2) + ': invalid email "' + truncate_(email, 40) + '"');
      return;
    }
    if (byEmail[email]) { report.duplicates++; return; }
    if (sbIsSuppressed_(email)) { report.suppressed++; return; }

    const consentDate = parseDate_(pick('consent_date')) || now_();
    const consentBasis = String(pick('consent_basis') || basis).trim();
    const resolvedBasis = CONSENT_BASES[consentBasis] ? consentBasis : basis;

    const lead = {
      lead_id: leadId_(email),
      email: email,
      first_name: String(pick('first_name') || '').trim(),
      last_name: String(pick('last_name') || '').trim(),
      company: String(pick('company') || '').trim(),
      phone: String(pick('phone') || '').trim(),
      city: String(pick('city') || '').trim(),
      province: String(pick('province') || '').trim(),
      category: String(pick('category') || '').trim(),
      website: String(pick('website') || '').trim(),
      priority: String(pick('priority') || '').trim(),
      source: String(pick('source') || opts.defaultSource || tabName).trim(),
      consent_basis: resolvedBasis,
      consent_date: iso_(consentDate),
      consent_evidence: String(pick('consent_evidence') || evidence).trim(),
      consent_expires_at: iso_(consentExpiryDate_(resolvedBasis, consentDate)) || '',
      status: LEAD_STATUS.new,
      current_step: 0,
      messages_sent: 0,
      open_count: 0,
      click_count: 0,
      reply_count: 0,
      owner: String(pick('owner') || '').trim(),
      import_batch: batch,
      created_at: iso_(),
      updated_at: iso_(),
      notes: String(pick('notes') || '').trim()
    };
    addRow_(TABS.leads, lead);
    byEmail[email] = lead;
    report.imported++;
    logConsent_(email, 'Import', resolvedBasis, evidence, actorEmail_(), 'sheet', 'batch ' + batch);
  });

  if (!opts.dryRun) {
    flushTab_(TABS.leads);
    logEvent_('import', '', '', tabName, JSON.stringify(report), actorEmail_());
  }
  return report;
}

/** Validates the Leads tab without importing: syntax, duplicates, consent, suppression. */
function validateLeads() {
  const tab = getTab_(TABS.leads);
  const seen = {};
  const issues = [];
  let ok = 0;
  tab.rows.forEach(function (r, i) {
    const rowNum = r.__row;
    const email = normalizeEmail_(r.email);
    if (!email) { issues.push({ row: rowNum, level: 'ERROR', message: 'Missing email' }); return; }
    if (!isEmail_(email)) { issues.push({ row: rowNum, level: 'ERROR', message: 'Invalid email: ' + email }); return; }
    if (seen[email]) { issues.push({ row: rowNum, level: 'ERROR', message: 'Duplicate of row ' + seen[email] + ': ' + email }); return; }
    seen[email] = rowNum;
    const lead = normalizeLead_(r);
    if (isBlank_(lead.lead_id)) r.lead_id = leadId_(email);
    if (!CONSENT_BASES[r.consent_basis]) {
      issues.push({ row: rowNum, level: 'ERROR', message: 'Unknown consent basis "' + r.consent_basis + '" (use: ' + Object.keys(CONSENT_BASES).join(', ') + ')' });
    } else if (isBlank_(r.consent_date)) {
      issues.push({ row: rowNum, level: 'WARN', message: 'Consent date missing — implied windows cannot be calculated' });
    }
    if (DEAD_STATUSES.indexOf(String(r.status)) !== -1) {
      issues.push({ row: rowNum, level: 'INFO', message: 'Inactive status: ' + r.status });
    } else if (isGenericInbox_(email)) {
      issues.push({ row: rowNum, level: 'INFO', message: 'Generic inbox (' + email + ') — expect low reply rates' });
    } else {
      ok++;
    }
    if (sbIsSuppressed_(email) && DEAD_STATUSES.indexOf(String(r.status)) === -1) {
      issues.push({ row: rowNum, level: 'WARN', message: 'Address is on the suppression list but status is ' + r.status });
    }
  });
  touchTab_(TABS.leads);
  return { examined: tab.rows.length, sendable: ok, issues: issues };
}

/**
 * Fills in structural defaults on a lead row.
 *
 * IMPORTANT: this normalises the row IN PLACE and returns the same object.
 * Callers must hold the live row (from getTab_/findLead*) rather than a copy,
 * or updates silently apply to a detached object and never reach the sheet.
 */
function normalizeLead_(r) {
  if (!r) return r;
  r.email = normalizeEmail_(r.email);
  r.status = String(r.status || LEAD_STATUS.new).trim();
  r.current_step = num_(r.current_step, 0);
  r.messages_sent = num_(r.messages_sent, 0);
  r.open_count = num_(r.open_count, 0);
  r.click_count = num_(r.click_count, 0);
  r.reply_count = num_(r.reply_count, 0);
  if (!r.lead_id) r.lead_id = leadId_(r.email);
  if (!r.consent_basis) r.consent_basis = 'Express';
  return r;
}

function findLeadByEmail_(email) {
  const target = normalizeEmail_(email);
  if (!target) return null;
  const tab = getTab_(TABS.leads);
  return tab.rows.find(function (r) { return normalizeEmail_(r.email) === target; }) || null;
}

function findLeadById_(id) {
  if (!id) return null;
  const tab = getTab_(TABS.leads);
  return tab.rows.find(function (r) { return String(r.lead_id) === String(id); }) || null;
}

/** Updates a lead row and stamps updated_at. */
function updateLead_(lead, patch) {
  Object.keys(patch).forEach(function (k) { lead[k] = patch[k]; });
  lead.updated_at = iso_();
  markDirty_(TABS.leads);
  return lead;
}
