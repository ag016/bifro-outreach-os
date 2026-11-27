/**
 * Bifro Outreach OS — Account.gs
 * Who is acting, which workbook we are in, connecting, disconnecting, and the
 * engine-version drift check.
 *
 * HOW THIS WORKS (the whole architecture in one paragraph)
 * The client makes their own copy of the Bifro template. That copy brings this
 * script with it, and Google documents that "the container owner takes ownership
 * of a new script project regardless of who created it" — so the script project
 * is THEIRS. Their installable triggers therefore run as them, which is the only
 * way mail can leave their domain on a schedule with SPF/DKIM aligned and their
 * own quota as the ceiling. There is exactly one workbook per client, so there
 * is no tenancy to resolve: this script is bound to it.
 *
 * The agency keeps the ability to fix things because "all container-bound
 * scripts use the same owner, viewer, and editor access list defined for the
 * container file" — being an editor on their sheet means being able to open
 * their script.
 *
 * Script Properties are the ONE thing that does not travel with a spreadsheet
 * copy, which is why the agency role lives there and can never be inherited.
 */

// ---------------------------------------------------------------------------
// Identity
// ---------------------------------------------------------------------------

function activeUserEmail_() {
  try { return normalizeEmail_(Session.getActiveUser().getEmail() || ''); } catch (e) { return ''; }
}

function effectiveUserEmail_() {
  try { return normalizeEmail_(Session.getEffectiveUser().getEmail() || ''); } catch (e) { return ''; }
}

/**
 * The account this execution acts as.
 * From a menu or dialog that is the person at the keyboard; inside a
 * time-driven trigger there is no active user, so the effective user — which is
 * the account that created the trigger, i.e. the client — is the answer.
 */
function currentUserEmail_() {
  if (SESSION_CACHE.email !== null) return SESSION_CACHE.email;
  SESSION_CACHE.email = activeUserEmail_() || effectiveUserEmail_();
  return SESSION_CACHE.email;
}

function resetSessionCache_() {
  SESSION_CACHE.email = null;
  SESSION_CACHE.sheetId = null;
  SESSION_CACHE.tz = '';
}

function props_() { return PropertiesService.getScriptProperties(); }

// ---------------------------------------------------------------------------
// The container
// ---------------------------------------------------------------------------

/**
 * The spreadsheet this bound script belongs to.
 * Remembered in Script Properties because inside a trigger there is no "open
 * document" to ask.
 */
function boundSheetId_() {
  const remembered = props_().getProperty(PROPS.singleSheet);
  if (remembered) return String(remembered);
  try {
    const active = SpreadsheetApp.getActiveSpreadsheet();
    if (active) return rememberBoundSheet_(active.getId());
  } catch (e) { /* no open document */ }
  return '';
}

function rememberBoundSheet_(id) {
  if (!id) return '';
  if (props_().getProperty(PROPS.singleSheet) !== String(id)) {
    props_().setProperty(PROPS.singleSheet, String(id));
  }
  return String(id);
}

/** Kept as a named function because ss_() in Util.gs asks for it. */
function workspaceSheetId_() {
  if (SESSION_CACHE.sheetId) return SESSION_CACHE.sheetId;
  const id = boundSheetId_();
  if (id) SESSION_CACHE.sheetId = id;
  return id;
}

function safeSheetId_() {
  try { return workspaceSheetId_() || ss_().getId(); } catch (e) { return ''; }
}

function safeSheetUrl_(sheet) {
  try { return (sheet || ss_()).getUrl(); } catch (e) { return ''; }
}

/** Has this workbook been through Connect? */
function isConnected_() {
  try {
    return !!workspaceSheetId_() && !isBlank_(cfgGet_('connected_at'));
  } catch (e) {
    return false;
  }
}

/**
 * The workbook's own record, read from its Config tab.
 * There is one workbook per client, so this is a description, not a lookup —
 * the `email` argument is accepted for call-site compatibility and otherwise
 * ignored. Nothing here can reach another client's data.
 */
function workspaceRecord_() {
  const id = workspaceSheetId_();
  if (!id) return null;
  const connectedAt = cfgGet_('connected_at');
  return {
    sheet_id: id,
    email: normalizeEmail_(cfgGet_('connected_email') || cfgGet_('from_email') || ''),
    company: cfgGet_('org_name') || '',
    contact_name: cfgGet_('contact_name') || '',
    from_email: normalizeEmail_(cfgGet_('from_email') || ''),
    support_access: bool_(cfgGet_('support_access')),
    engine_version: cfgGet_('engine_version') || '',
    connected_at: connectedAt,
    status: isBlank_(connectedAt) ? 'not_connected' : (cfgBool_('automation_paused') ? 'paused' : 'connected')
  };
}

/** The address the client actually sends from. */
function sendingAccountEmail_() {
  return normalizeEmail_(cfgGet_('from_email') || '') || activeUserEmail_() || effectiveUserEmail_();
}

// ---------------------------------------------------------------------------
// The agency console (a separate workbook, owned by Bifro, same code)
// ---------------------------------------------------------------------------

function operatorEmail_() {
  const prop = normalizeEmail_(props_().getProperty(PROPS.operatorEmail));
  if (prop) return prop;
  try { return normalizeEmail_(cfgGet_('operator_email')); } catch (e) { return ''; }
}

/** The console's public web app URL: access-code checks and the version manifest. */
function operatorEndpoint_() {
  const prop = props_().getProperty(PROPS.operatorEndpoint);
  if (!isBlank_(prop)) return String(prop).trim();
  try { return String(cfgGet_('operator_endpoint') || '').trim(); } catch (e) { return ''; }
}

/**
 * Must a new workspace present a valid access code?
 * The project value wins: a client's brand-new copy has no Config tab yet, and
 * the console sets this as soon as it issues its first code.
 */
function requireAccessCode_() {
  const prop = props_().getProperty(PROPS.requireCode);
  if (!isBlank_(prop)) return bool_(prop);
  try { return bool_(cfgGet_('require_access_code')); } catch (e) { return false; }
}

function setRequireAccessCode_(required) {
  props_().setProperty(PROPS.requireCode, required ? 'TRUE' : 'FALSE');
  return required;
}

/**
 * Verifies an access code wherever the truth lives: first in this workbook
 * (the console itself, or a self-hosted setup), then by asking the console —
 * which is the case that matters, because a client's fresh copy is empty and
 * the console is the only place its code exists.
 * @returns {Object} { ok, reason, request }
 */
function verifyAccessCodeAnywhere_(code, sheetId, senderEmail) {
  let local;
  try {
    local = verifyAccessCode_(code, sheetId, senderEmail);
  } catch (e) {
    local = { ok: false, reason: 'That code is not recognised here' };
  }
  if (local.ok) return local;

  if (/not recognised|does not match/i.test(String(local.reason))) {
    const endpoint = operatorEndpoint_();
    if (endpoint) {
      const remote = callOperator_(endpoint, {
        action: 'verify_code',
        code: String(code || ''),
        sheet_id: sheetId || '',
        sender_email: senderEmail || ''
      });
      if (remote && remote.ok) return { ok: true, request: remote.request, verifiedBy: 'console' };
      if (remote && remote.error) return { ok: false, reason: remote.error };
    }
  }
  return local;
}

/** POSTs JSON to the agency console and parses the JSON reply. */
function callOperator_(endpoint, payload) {
  try {
    const res = UrlFetchApp.fetch(endpoint, {
      method: 'post',
      contentType: 'application/json',
      payload: JSON.stringify(payload),
      muteHttpExceptions: true
    });
    const text = res.getContentText();
    try { return JSON.parse(text); } catch (e) { return { ok: false, error: 'Non-JSON reply: ' + truncate_(text, 200) }; }
  } catch (e) {
    return { ok: false, error: e.message || String(e) };
  }
}

// ---------------------------------------------------------------------------
// Engine version + drift
// ---------------------------------------------------------------------------

/**
 * The newest engine version the console knows about. Cached for six hours: the
 * dashboard must never wait on an HTTP call, and the answer changes rarely.
 */
function latestEngineVersion_(opts) {
  opts = opts || {};
  const cached = props_().getProperty(PROPS.latestVersion);
  const checkedAt = parseDate_(props_().getProperty(PROPS.versionCheckedAt));
  const fresh = checkedAt && minutesSince_(checkedAt) < 360;
  if (cached && fresh && !opts.force) return cached;

  const endpoint = operatorEndpoint_();
  if (!endpoint || opts.skipNetwork) return cached || '';
  try {
    const url = endpoint + (endpoint.indexOf('?') === -1 ? '?' : '&') + 'action=version';
    const res = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
    const parsed = JSON.parse(res.getContentText());
    if (parsed && parsed.version) {
      props_().setProperty(PROPS.latestVersion, String(parsed.version));
      props_().setProperty(PROPS.versionCheckedAt, iso_());
      return String(parsed.version);
    }
  } catch (e) {
    logLine_('version check failed: ' + (e.message || e));
  }
  return cached || '';
}

/** { running, latest, upToDate, checked } — the drift report for the dashboard. */
function engineVersionInfo_(opts) {
  const running = cfgGet_('engine_version') || ENGINE_VERSION;
  const latest = latestEngineVersion_(opts);
  return {
    running: running,
    latest: latest,
    upToDate: !latest || latest === running,
    checked: !!latest
  };
}

// ---------------------------------------------------------------------------
// Connect: what the client's own workbook does when they press Connect
// ---------------------------------------------------------------------------

/**
 * Completes setup for the client who owns this workbook.
 *
 * Order matters: verify the code first (it is also how we learn which account
 * this workbook is meant to send from), then write identity, then attest, then
 * schedule. Nothing is scheduled before the attestation exists, because sending
 * is blocked without it.
 *
 * @param {Object} opts { code, company, contactName, orgAddress, fromName,
 *                        website, timezone, attestation, supportAccess }
 * @returns {Object} { ok, problems[], steps[], triggers[], sheetUrl, email }
 */
function connectWorkspace_(opts) {
  opts = opts || {};
  const result = { ok: false, problems: [], steps: [], triggers: [] };

  const activeEmail = activeUserEmail_();
  const email = activeEmail || effectiveUserEmail_();
  result.email = email;
  if (!email) {
    result.problems.push('We could not tell which Google account this is signed in as. Reopen the workbook while signed in and try again.');
    return result;
  }

  // Tabs and content first: everything below writes config.
  setupWorkbook({ withContent: true });
  result.steps.push('Workbook tabs verified');

  // The workbook is bound to this file. Remember that for the triggers.
  rememberBoundSheet_(safeSheetId_());
  const sheetId = safeSheetId_();

  // --- access code -------------------------------------------------------
  // A workbook that has already been verified once does not need the code
  // again: reconnecting after a disconnect must not send the client back to
  // their inbox. request_id is only ever written after a code checked out.
  const previouslyVerified = !isBlank_(cfgGet_('request_id'));
  let verified = null;
  const code = String(opts.code || '').trim();
  if (isBlank_(code)) {
    if (requireAccessCode_() && !previouslyVerified) {
      result.problems.push('Enter the access code from the email we sent you.');
      return result;
    }
  } else {
    verified = verifyAccessCodeAnywhere_(code, sheetId, email);
    if (!verified.ok) {
      result.problems.push('That access code is not valid: ' + verified.reason);
      return result;
    }
    result.request = verified.request || null;
    cfgSet_('request_id', String(code).split('-')[0], '', true);
    result.steps.push('Access code verified' + (verified.request && verified.request.company ? ' for ' + verified.request.company : ''));

    // --- sending-account guard ------------------------------------------
    // The code was issued to one address. If this copy was made while signed
    // in as somebody else, everything would send from the wrong mailbox and
    // the whole point of the exercise would be lost — so stop here.
    const intended = normalizeEmail_((verified.request && verified.request.client_email) || '');
    if (intended && intended !== email) {
      result.problems.push(
        'This workbook was copied by ' + email + ', but the access request was issued to ' + intended + '.' +
        ' Email can only be sent from the account that created the workbook, so this copy would send from the wrong address.' +
        ' Sign in as ' + intended + ' and make your own copy of the template from there (or ask us for a code for ' + email + ').'
      );
      return result;
    }
  }

  // --- identity (CASL requires all of this in every footer) --------------
  const required = [
    ['company', 'org_name', 'Your business name'],
    ['orgAddress', 'org_address', 'the physical mailing address that goes in the email footer'],
    ['fromName', 'from_name', 'the name shown in the from line']
  ];
  const missing = required.filter(function (pair) {
    return isBlank_(opts[pair[0]]) && isBlank_(cfgGet_(pair[1]));
  });
  if (missing.length) {
    result.problems.push('Please fill in ' + missing.map(function (p) { return p[2]; }).join(', ') + '.');
    return result;
  }

  cfgSet_('from_email', email, 'Sending identity — the account that created this workbook', true);
  cfgSet_('connected_email', email, '', true);
  cfgSet_('reply_to', normalizeEmail_(opts.replyTo) || email, 'Replies come back here', true);
  if (opts.company || cfgGet_('org_name')) cfgSet_('org_name', String(opts.company || cfgGet_('org_name')), 'Business name', true);
  if (opts.orgAddress || cfgGet_('org_address')) cfgSet_('org_address', String(opts.orgAddress || cfgGet_('org_address')), 'CASL identification', true);
  if (opts.fromName || cfgGet_('from_name')) cfgSet_('from_name', String(opts.fromName || cfgGet_('from_name')), '', true);
  if (opts.website) cfgSet_('org_website', String(opts.website), '', true);
  if (opts.contactName) cfgSet_('contact_name', String(opts.contactName), '', true);
  if (opts.timezone) cfgSet_('timezone', String(opts.timezone), '', true);
  if (opts.bookingUrl) cfgSet_('booking_url', String(opts.bookingUrl), '', true);
  cfgSet_('role', isOperator_() ? 'operator' : 'client', '', true);
  cfgSet_('engine_version', ENGINE_VERSION, 'Stamped at connect', true);
  cfgSet_('disconnect_reason', '', '', true);
  flushAll_();
  result.steps.push('Details saved — sending as ' + email);

  // --- attestation (blocks every send until it exists) -------------------
  const attestation = String(opts.attestation || '').trim();
  if (isBlank_(attestation)) {
    result.problems.push('The consent confirmation is required before any email can be sent.');
    return result;
  }
  attestConsent_(attestation);
  flushAll_();
  result.steps.push('Consent attestation recorded');

  // --- support access (manual by design) ---------------------------------
  //
  // We deliberately do not call addEditor here. Sharing is a Drive permission,
  // and this project asks only for the data-only `spreadsheets.currentonly`
  // scope, so the call would either be refused or silently do nothing — an
  // automation that fails invisibly on the client's first run. Instead the
  // client is told, in one line, exactly which two clicks to make, and their
  // answer is recorded as a request that they confirm once it is done.
  const operator = operatorEmail_();
  if (operator) {
    const existing = key_(cfgGet_('support_access'));
    if (bool_(opts.supportAccess)) {
      // Never downgrade a confirmation the client already gave.
      const state = existing === 'granted' ? 'Granted' : 'Requested';
      cfgSet_('support_access', state, (state === 'Granted' ? 'Confirmed' : 'Requested') + ' ' + iso_(), true);
      if (state === 'Requested') {
        result.steps.push('To let us help and keep this up to date: Share (top right) ▸ add ' + operator +
          ' ▸ Editor. Optional — nothing about sending depends on it.');
      }
    } else {
      cfgSet_('support_access', 'FALSE', 'Declined at connect ' + iso_(), true);
      result.steps.push('Support access not requested (you can add ' + operator + ' from Share at any time)');
    }
  }
  result.supportAccess = key_(cfgGet_('support_access'));

  // --- automation --------------------------------------------------------
  const triggers = installWorkspaceTriggers_();
  result.triggers = triggers.labels;
  result.problems = result.problems.concat(triggers.problems);
  result.steps.push('Automation installed (' + (triggers.labels.join(', ') || 'none') + ')');

  cfgSet_('connected_at', iso_(), '', true);
  cfgSet_('request_id', cfgGet_('request_id') || (code ? String(code).split('-')[0] : ''), '', true);
  flushAll_();

  // --- tell the console (never fatal) ------------------------------------
  const endpoint = operatorEndpoint_();
  if (endpoint) {
    const ack = callOperator_(endpoint, {
      action: 'connected',
      request_id: cfgGet_('request_id') || '',
      client_email: email,
      sheet_id: sheetId,
      sheet_url: safeSheetUrl_(),
      sender_email: email,
      engine_version: ENGINE_VERSION,
      attests: cfgGet_('attestation_text') ? 'yes' : 'no',
      support_access: cfgGet_('support_access') || 'FALSE'
    });
    result.steps.push(ack && ack.ok ? 'Agency notified' : 'Agency notification failed (not fatal — sending still works)');
  }

  logEvent_('workspace_connected', '', email, 'setup', result.steps.join(' | '), email);
  flushAll_();
  result.ok = true;
  result.sheetUrl = safeSheetUrl_();
  return result;
}

/**
 * The client confirming, from their dashboard, that they have added us as an
 * editor. We cannot verify this ourselves without a Drive scope we deliberately
 * do not ask for, so it is recorded as their word — which is all it needs to
 * be, since the thing it unlocks is their own support arrangement.
 */
function markSupportAccessGranted_() {
  const operator = operatorEmail_();
  if (!operator) return { ok: false, problems: ['No support address is configured for this workspace.'] };
  cfgSet_('support_access', 'Granted', 'Client confirmed ' + iso_(), true);
  logEvent_('support_access_confirmed', '', operator, 'setup', 'confirmed by ' + currentUserEmail_(), currentUserEmail_());
  flushAll_();
  return {
    ok: true,
    message: 'Thank you — we can see this workbook now. Removing access later is one click in Share.'
  };
}

/**
 * Disconnect: stop sending and remove our scheduled jobs.
 * The workbook, the leads and the history stay exactly where they are — the
 * client owns the file, so there is nothing for us to delete.
 */
function disconnectWorkspace_(reason) {
  const email = sendingAccountEmail_();
  const removed = removeWorkspaceTriggers_();
  const why = reason || 'Disconnected by the client';
  cfgSet_('automation_paused', 'TRUE', 'Disconnected ' + iso_(), true);
  cfgSet_('pause_reason', why, '', true);
  cfgSet_('disconnect_reason', why, 'Disconnected ' + iso_(), true);
  cfgSet_('connected_at', '', 'Disconnected ' + iso_(), true);
  logEvent_('workspace_disconnected', '', email, 'setup', reason || '', email);
  flushAll_();

  const operator = operatorEmail_();
  if (operator) {
    sendOperatorEmail_(
      'Workspace disconnected — ' + (cfgGet_('org_name') || email),
      'Client: ' + email +
      '\nReason: ' + (reason || 'not given') +
      '\nTriggers removed: ' + removed +
      '\nTheir workbook and data were left untouched.' +
      '\n\nSending is paused. Reconnecting from their menu restores it.'
    );
  }
  return { ok: true, email: email, triggersRemoved: removed };
}

// ---------------------------------------------------------------------------
// Triggers (created by the client, so they run as the client)
// ---------------------------------------------------------------------------

const WORKSPACE_TRIGGER_HANDLERS = ['heartbeat', 'dailyJob'];

function listWorkspaceTriggers_() {
  return ScriptApp.getProjectTriggers().filter(function (t) {
    return WORKSPACE_TRIGGER_HANDLERS.indexOf(t.getHandlerFunction()) !== -1;
  });
}

function removeWorkspaceTriggers_() {
  let removed = 0;
  listWorkspaceTriggers_().forEach(function (t) {
    try { ScriptApp.deleteTrigger(t); removed++; } catch (e) { /* already gone */ }
  });
  return removed;
}

/**
 * Installs the two jobs. Safe to re-run, and safe to call from a job itself
 * (self-healing): getProjectTriggers() only ever returns this project's own
 * triggers, and this project belongs to one client.
 */
function installWorkspaceTriggers_() {
  const problems = [];
  try {
    removeWorkspaceTriggers_();
  } catch (e) {
    problems.push('Could not inspect existing triggers: ' + (e.message || e));
  }
  const labels = [];
  try {
    ScriptApp.newTrigger('heartbeat').timeBased().everyMinutes(HEARTBEAT_MINUTES).create();
    labels.push('sending check every ' + HEARTBEAT_MINUTES + ' minutes');
  } catch (e) {
    problems.push('Could not schedule the sending job: ' + (e.message || e));
  }
  try {
    ScriptApp.newTrigger('dailyJob').timeBased().atHour(7).nearMinute(15).everyDays(1).create();
    labels.push('daily job at 07:15');
  } catch (e) {
    problems.push('Could not schedule the daily job: ' + (e.message || e));
  }
  return { labels: labels, problems: problems };
}

/** Called by the job itself: if automation was lost, put it back. */
function ensureWorkspaceTriggers_() {
  try {
    if (!isConnected_()) return false;
    if (listWorkspaceTriggers_().length >= 2) return false;
    installWorkspaceTriggers_();
    return true;
  } catch (e) {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Details the client can change without touching the sheet
// ---------------------------------------------------------------------------

const CLIENT_EDITABLE_CONFIG = [
  'org_name', 'org_address', 'org_website', 'from_name', 'reply_to', 'notify_email',
  'booking_url', 'timezone', 'daily_cap', 'send_window_start', 'send_window_end', 'send_days'
];

function updateWorkspaceDetails_(fields) {
  const allowed = {};
  CLIENT_EDITABLE_CONFIG.forEach(function (k) {
    if (fields && fields[k] !== undefined && !isBlank_(fields[k])) allowed[k] = String(fields[k]).trim();
  });
  const problems = [];
  if (allowed.send_window_start !== undefined || allowed.send_window_end !== undefined) {
    const start = num_(allowed.send_window_start === undefined ? cfgGet_('send_window_start') : allowed.send_window_start, 8);
    const end = num_(allowed.send_window_end === undefined ? cfgGet_('send_window_end') : allowed.send_window_end, 17);
    if (end <= start) problems.push('The send window has to end after it starts.');
    if (start < 0 || end > 24) problems.push('Hours must be between 0 and 24.');
  }
  if (allowed.send_days !== undefined) {
    const parsed = String(allowed.send_days).split(',').map(function (d) { return key_(d).slice(0, 3); }).filter(Boolean);
    const valid = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
    if (!parsed.length || parsed.some(function (d) { return valid.indexOf(d) === -1; })) {
      problems.push('Send days must be a comma-separated list like Mon,Tue,Wed,Thu,Fri.');
    }
  }
  if (allowed.reply_to && !isEmail_(allowed.reply_to)) problems.push('The reply-to address is not a valid email address.');
  if (allowed.notify_email && !isEmail_(allowed.notify_email)) problems.push('The notification address is not a valid email address.');
  if (allowed.daily_cap !== undefined) {
    const cap = num_(allowed.daily_cap, 0);
    if (cap < 1 || cap > 800) problems.push('The daily limit must be between 1 and 800.');
  }
  if (problems.length) return { ok: false, problems: problems };

  const changed = Object.keys(allowed);
  changed.forEach(function (k) { cfgSet_(k, allowed[k]); });
  flushAll_();
  if (changed.length) logEvent_('details_updated', '', currentUserEmail_(), 'ui', changed.join(','), currentUserEmail_());
  return { ok: true, changed: changed, problems: [] };
}

// ---------------------------------------------------------------------------
// Failure reporting
// ---------------------------------------------------------------------------

/** Jobs are invisible to the client, so anything that went wrong is recorded where the dashboard can show it. */
function recordLastError_(where, error) {
  const message = truncate_((error && error.message) || String(error), 400);
  try {
    cfgSet_('last_error', where + ': ' + message, undefined, true);
    cfgSet_('last_error_at', iso_(), undefined, true);
    flushTab_(TABS.config);
  } catch (e) { /* even that failed; nothing more we can do */ }
  logLine_('[' + where + '] ' + message);
  return message;
}

function clearLastError_() {
  try {
    cfgSet_('last_error', '', undefined, true);
    cfgSet_('last_error_at', '', undefined, true);
    flushTab_(TABS.config);
  } catch (e) { /* ignore */ }
}

// ---------------------------------------------------------------------------
// Console-side helper: distributing the template
// ---------------------------------------------------------------------------

/** The copy link for the master template. Google shows its own "Make a copy" dialog. */
function templateCopyUrl_() {
  const id = String(cfgGet_('template_file_id') || '').trim();
  if (!id) return '';
  return 'https://docs.google.com/spreadsheets/d/' + id + '/copy';
}

/**
 * Where the agency shares the master template, and why the code does not.
 *
 * Sharing it programmatically would require the Drive scope on every client's
 * copy — a much bigger permission than sending mail as them — so it stays a
 * deliberate one-click act by the agency:
 *
 *   Drive ▸ right-click the template ▸ Share ▸ paste the client's address ▸
 *   Viewer ▸ Send.
 *
 * They can then use the copy link in the access email. View access to a
 * container also grants view access to its bound script, which is fine: that
 * client is about to own a copy of it anyway, and it makes "what does this
 * actually do" answerable rather than a matter of trust.
 *
 * Sharing with the whole world ("anyone with the link") also works and removes
 * the per-client step, at the cost of publishing the engine to anyone who has
 * the URL. Client work should use the per-client share.
 */
function templateShareInstructions_() {
  return 'Share the master template with the client in Drive (right-click ▸ Share ▸ their address ▸ Viewer), then send the access request.';
}
