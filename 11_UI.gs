/**
 * Bifro Outreach OS — UI.gs
 * The client's entire interface, and the two public routes the agency needs.
 *
 * THE MODEL
 * The client copied the template, so they own this workbook and this script.
 * Everything they ever see is a MODAL DIALOG opened from the menu — they never
 * have to read a tab, fill in a cell, or touch a formula. Two screens:
 *
 *   1. Connect  — business details, the access code from the email, the CASL
 *                 attestation, and the optional offer to give Bifro support
 *                 access. Then Google's own permission screen, for THEIR
 *                 project, because they own it.
 *   2. Dashboard — run now, pause/resume, my details, mark someone
 *                 unsubscribed, what's gone out, disconnect.
 *
 * PUBLIC ROUTES (agency console only, and harmless in a client copy):
 *   GET  ?action=ping      liveness
 *   GET  ?action=version   the engine version manifest (drives the drift check)
 *   POST { action: 'verify_code' }  a client copy asking whether a code is good
 *   POST { action: 'connected' }    a client copy reporting a finished setup
 *
 * There is deliberately NO public unsubscribe endpoint any more. Only a
 * client's own project can write to a client's own sheet, so a shared endpoint
 * could never record an unsubscribe; opt-out is by reply instead (see
 * applyComplianceFooter_ and Config.unsubscribe_keyword_scan).
 *
 * SECURITY NOTE: google.script.run can call ANY global function, so every
 * function reachable from a dialog is written to be safe idempotent and
 * self-scoped: there is no parameter that names a workbook, because there is
 * only ever one workbook.
 */

function doGet(e) {
  const p = (e && e.parameter) || {};
  try {
    switch (key_(p.action || '')) {
      case 'ping':
        return json_({ ok: true, app: APP_NAME, version: APP_VERSION, engine: ENGINE_VERSION, operator: isOperator_() });
      case 'version':
        return json_({ ok: true, app: APP_NAME, version: ENGINE_VERSION, released: 'Bifro Outreach OS' });
      default:
        // A client's copy could be deployed by them; if it ever is, this route
        // says nothing about their data and offers no way in.
        return html_(page_(
          'Nothing to see here',
          '<p>This is a private outreach workspace. There is no public page — unsubscribe by replying to any of our emails, or by using the link in the footer.</p>'
        ), 'Private workspace');
    }
  } catch (err) {
    return json_({ ok: false, error: (err && err.message) || String(err) });
  }
}

function doPost(e) {
  const params = (e && e.parameter) || {};
  const body = (e && e.postData && e.postData.contents) || '';
  let payload = {};
  try { payload = body ? JSON.parse(body) : {}; } catch (err) { payload = {}; }
  Object.keys(params).forEach(function (k) { if (payload[k] === undefined) payload[k] = params[k]; });

  try {
    switch (key_(payload.action)) {
      case 'verify_code': {
        const res = verifyAccessCode_(payload.code, payload.sheet_id, payload.sender_email);
        return json_(res.ok ? { ok: true, request: res.request } : { ok: false, error: res.reason });
      }
      case 'connected':
        if (!isOperator_()) return json_({ ok: false, error: 'Not the agency console' });
        return json_(recordClientConnected_(payload));
      default:
        return json_({ ok: false, error: 'Unknown action' });
    }
  } catch (err) {
    return json_({ ok: false, error: (err && err.message) || String(err) });
  }
}

// ---------------------------------------------------------------------------
// Dialog entry points (menu actions land here)
// ---------------------------------------------------------------------------

/** Menu action: Connect, or open the dashboard if already connected. */
function openWorkspaceDialog() {
  const ui = safeUi_();
  if (!ui) throw new Error('Open your Bifro Outreach workbook and use its menu.');
  return isConnected_() ? showDashboardDialog_() : showSetupDialog_();
}

/** Menu action: the dashboard, regardless of connection state. */
function openDashboardDialog() { return showDashboardDialog_(); }

function showDialog_(html) {
  const ui = safeUi_();
  if (!ui) return false;
  ui.showModalDialog(
    HtmlService.createHtmlOutput(html).setWidth(620).setHeight(640).setTitle(APP_NAME),
    APP_NAME
  );
  return true;
}

function showSetupDialog_() {
  const email = currentUserEmail_();
  const record = workspaceRecord_() || {};
  const wasDisconnected = !isBlank_(cfgSafe_('disconnect_reason'));
  const zones = ['America/Toronto', 'America/Vancouver', 'America/Edmonton', 'America/Winnipeg', 'America/Halifax', 'America/New_York', 'America/Chicago', 'America/Denver', 'America/Los_Angeles', 'Europe/London', 'Australia/Sydney'];

  const body = [
    '<p class="close">This dialog is the entire interface. Nothing here needs the spreadsheet.</p>',
    wasDisconnected ? '<div class="note warn">This workspace was disconnected earlier. Reconnecting is safe: your workbook, leads and history are untouched.</div>' : '',
    '<p class="lead">This sets up email that comes from <strong>' + escapeHtml_(email) + '</strong> — your own Google account, your own reputation, nothing sent through anybody else\'s mail server.</p>',
    '<div class="card">',
    '<h2>What happens when you press Connect</h2>',
    '<ul class="checks">',
    '<li>Your business details are saved into this workbook (they go in the footer of every email by law).</li>',
    '<li>Two automatic jobs are scheduled under <em>your</em> account, and nothing else.</li>',
    '<li>The permissions screen is for this workbook\'s own script, which you own.</li>',
    '</ul>',
    '<p class="muted small">It can send email as you and read your mailbox to spot replies and bounces. It cannot read your Drive, calendar or contacts.</p>',
    '</div>',
    '<div class="card">',
    '<h2>Your details</h2>',
    '<div class="field"><label>Access code from your email <span class="hint" id="codeHint"></span></label><input id="code" placeholder="R1A2B3C-9F3QXZ"></div>',
    '<div class="field"><label>Business name <span class="req">(required)</span></label><input id="company" value="' + escapeHtml_(record.company || '') + '" placeholder="Sample Windows and Doors"></div>',
    '<div class="field"><label>Your name</label><input id="contact" value="' + escapeHtml_(record.contact_name || '') + '" placeholder="Alex Nguyen"></div>',
    '<div class="field"><label>Full physical mailing address <span class="req">(required by CASL)</span></label><input id="orgAddress" value="' + escapeHtml_(cfgSafe_('org_address')) + '" placeholder="123 Main Street, Toronto, ON M5V 1A1">' +
      '<span class="hint">Canadian anti-spam law requires this in every email footer. A P.O. box is not enough.</span></div>',
    '<div class="field"><label>Name shown in the "from" line</label><input id="fromName" value="' + escapeHtml_(cfgSafe_('from_name')) + '" placeholder="Alex at Sample Windows"></div>',
    '<div class="field"><label>Website</label><input id="website" value="' + escapeHtml_(cfgSafe_('org_website')) + '" placeholder="https://samplewindows.ca"></div>',
    '<div class="field"><label>Timezone</label><select id="timezone">' +
      zones.map(function (z) { return '<option value="' + z + '"' + (z === cfgSafe_('timezone') ? ' selected' : '') + '>' + z + '</option>'; }).join('') +
      '</select></div>',
    '<label class="attest"><input type="checkbox" id="attest"> ' + escapeHtml_(STANDARD_ATTESTATION) + '</label>',
    '<label class="attest"><input type="checkbox" id="support" checked> I will add Bifro as an editor on this workbook (Share ▸ their address ▸ Editor) so they can help and keep it up to date. It is a manual step in your own Drive share dialog, it is entirely optional, and you can remove it at any time.</label>',
    '<div id="setupError" class="note err" style="display:none"></div>',
    '<button class="btn primary big" id="connectBtn">Connect</button>',
    '<p class="muted small">Trouble connecting? Reply to our email and we will sort it out.</p>',
    '</div>'
  ].join('');

  const script = [
    'var btn = document.getElementById("connectBtn");',
    'var codeRequired = ' + (requireAccessCode_() ? 'true' : 'false') + ';',
    'document.getElementById("codeHint").textContent = codeRequired ? "(required)" : "(if we sent you one)";',
    'btn.addEventListener("click", function () {',
    '  var err = document.getElementById("setupError");',
    '  err.style.display = "none";',
    '  function fail(html) { err.innerHTML = html; err.style.display = "block"; btn.disabled = false; btn.textContent = "Try again"; }',
    '  if (!document.getElementById("attest").checked) { fail("Please tick the consent confirmation — it is a legal requirement before anything can be sent."); return; }',
    '  btn.disabled = true; btn.textContent = "Setting up…";',
    '  google.script.run',
    '    .withSuccessHandler(function (res) {',
    '      if (res && res.ok) { close(); return; }',
    '      var problems = (res && res.problems && res.problems.length) ? res.problems : [(res && res.message) || "Something went wrong. Reply to our email and we will fix it."];',
    '      fail(problems.join("<br>"));',
    '    })',
    '    .withFailureHandler(function (e) { fail(e.message); })',
    '    .uiProvision({',
    '      code: document.getElementById("code").value,',
    '      company: document.getElementById("company").value,',
    '      contactName: document.getElementById("contact").value,',
    '      orgAddress: document.getElementById("orgAddress").value,',
    '      fromName: document.getElementById("fromName").value,',
    '      website: document.getElementById("website").value,',
    '      timezone: document.getElementById("timezone").value,',
    '      supportAccess: document.getElementById("support").checked,',
    '      attestation: document.getElementById("attest").checked ? ' + JSON.stringify(STANDARD_ATTESTATION) + ' : ""',
    '    });',
    '});'
  ].join('\n');

  return showDialog_(dialogShell_('Connect your sending account', body, script));
}

function showDashboardDialog_() {
  const summary = workspaceSummary_();
  const blocks = [];

  if (summary.paused) {
    blocks.push('<div class="note warn"><strong>Sending is paused.</strong> ' + escapeHtml_(summary.pauseReason || '') +
      ' <button class="link" data-act="resume">Resume sending</button></div>');
  }
  if (summary.lastError) {
    blocks.push('<div class="note err">Last problem (' + escapeHtml_(summary.lastErrorAt) + '): ' + escapeHtml_(summary.lastError) +
      ' <button class="link" data-act="clearError">Dismiss</button></div>');
  }
  summary.fixes.forEach(function (f) { blocks.push('<div class="note warn">' + escapeHtml_(f) + '</div>'); });
  if (!summary.consentAttested) {
    blocks.push('<div class="note err">The consent confirmation is missing, so nothing can be sent. ' +
      '<button class="link" data-act="attest">Confirm it now</button></div>');
  }
  if (!summary.version.upToDate) {
    blocks.push('<div class="note warn">This workbook runs engine v' + escapeHtml_(summary.version.running) +
      ' and the current version is v' + escapeHtml_(summary.version.latest) + '. Ask us to refresh it — your data is unaffected.</div>');
  }
  if (summary.supportAccess === 'Requested') {
    // Deliberately a reminder, not an auto-share: granting editor access is a
    // Drive permission the client gives in their own share dialog, not something
    // we do to them from script.
    blocks.push('<div class="note warn"><strong>One optional step left.</strong> To let us help and keep this up to date, add '
      + escapeHtml_(summary.operatorEmail) + ' as an editor: press <em>Share</em> at the top right of the spreadsheet, paste that address, choose <em>Editor</em>.'
      + ' <button class="link" data-act="confirmSupport">Done — I have added them</button>'
      + ' <button class="link" data-act="declineSupport">No thanks</button></div>');
  }

  blocks.push('<div class="grid">');
  blocks.push(statCard_('Sent today', summary.sentToday, 'limit ' + summary.dailyCap));
  blocks.push(statCard_('Replies', summary.replies7d, summary.replyRate + '% of sends'));
  blocks.push(statCard_('Queued', summary.queuePending, summary.nextDue ? 'next ' + summary.nextDue : 'nothing due'));
  blocks.push(statCard_('Unsubscribed', summary.unsubscribes7d, 'honoured immediately'));
  blocks.push('</div>');

  blocks.push('<div class="card actions">');
  blocks.push('<button class="btn primary" data-act="run">Run now</button>');
  blocks.push(summary.paused ? '<button class="btn" data-act="resume">Resume sending</button>' : '<button class="btn" data-act="pause">Pause sending</button>');
  blocks.push('<button class="btn" data-act="details">My details</button>');
  blocks.push('<button class="btn quiet" data-act="unsubscribe">Mark someone unsubscribed</button>');
  blocks.push('<button class="btn quiet" data-act="disconnect">Disconnect</button>');
  blocks.push('</div>');

  blocks.push('<div class="card" id="unsubCard" style="display:none">');
  blocks.push('<h2>Remove someone from all email</h2>');
  blocks.push('<div class="field"><label>Their email address</label><input id="u_email" placeholder="name@company.com">' +
    '<span class="hint">Use this when somebody asks you by phone or in person. It takes effect immediately and permanently.</span></div>');
  blocks.push('<div id="unsubMsg"></div>');
  blocks.push('<button class="btn primary" data-act="saveUnsub">Remove them</button>');
  blocks.push('</div>');

  blocks.push('<div class="card" id="detailsCard" style="display:none">');
  blocks.push('<h2>Your details</h2>');
  blocks.push('<div class="field"><label>Business name</label><input id="d_org_name" value="' + escapeHtml_(summary.details.org_name) + '"></div>');
  blocks.push('<div class="field"><label>Mailing address (in every email footer)</label><input id="d_org_address" value="' + escapeHtml_(summary.details.org_address) + '"></div>');
  blocks.push('<div class="field"><label>From name</label><input id="d_from_name" value="' + escapeHtml_(summary.details.from_name) + '"></div>');
  blocks.push('<div class="field"><label>Replies go to</label><input id="d_reply_to" value="' + escapeHtml_(summary.details.reply_to) + '"></div>');
  blocks.push('<div class="field"><label>Where alerts go</label><input id="d_notify_email" value="' + escapeHtml_(summary.details.notify_email) + '"></div>');
  blocks.push('<div class="field"><label>Booking link (optional)</label><input id="d_booking_url" value="' + escapeHtml_(summary.details.booking_url) + '"></div>');
  blocks.push('<div class="row">');
  blocks.push('<div class="field small"><label>Send from (hour)</label><input id="d_send_window_start" value="' + escapeHtml_(summary.details.send_window_start) + '"></div>');
  blocks.push('<div class="field small"><label>Send until (hour)</label><input id="d_send_window_end" value="' + escapeHtml_(summary.details.send_window_end) + '"></div>');
  blocks.push('<div class="field small"><label>Per day limit</label><input id="d_daily_cap" value="' + escapeHtml_(summary.details.daily_cap) + '"></div>');
  blocks.push('</div>');
  blocks.push('<div class="field"><label>Days we may send</label><input id="d_send_days" value="' + escapeHtml_(summary.details.send_days) + '"></div>');
  blocks.push('<div id="detailsMsg"></div>');
  blocks.push('<button class="btn primary" data-act="saveDetails">Save</button>');
  blocks.push('</div>');

  blocks.push('<div class="card"><h2>What has gone out</h2>');
  blocks.push(summary.recent.length
    ? '<table class="tbl"><tr><th>When</th><th>To</th><th>Result</th></tr>' + summary.recent.map(function (r) {
      return '<tr><td>' + escapeHtml_(r.when) + '</td><td>' + escapeHtml_(r.email) + '</td><td>' + escapeHtml_(r.result) + '</td></tr>';
    }).join('') + '</table>'
    : '<p class="muted">Nothing has been sent yet. As soon as leads are loaded this list fills in.</p>');
  blocks.push('<p class="muted small">Every lead and every message is recorded in your own workbook: <a href="' + escapeHtml_(summary.sheetUrl) + '" target="_blank" rel="noopener">open it</a>. You never need to, but it is yours.</p>');
  blocks.push('</div>');

  blocks.push('<div class="card"><h2>Good to know</h2><ul class="checks">');
  blocks.push('<li>Every email carries your business name, your mailing address and an unsubscribe route.</li>');
  blocks.push('<li>Anyone who unsubscribes, bounces or complains is removed immediately and permanently.</li>');
  blocks.push('<li>A reply stops that person\'s sequence at once, and you get told.</li>');
  blocks.push('<li>Volume and timing are deliberately limited to protect your email reputation.</li>');
  blocks.push('<li>Engine v' + escapeHtml_(summary.version.running) + (summary.version.checked && summary.version.upToDate ? ' — up to date' : '') + '.</li>');
  blocks.push('</ul>');
  blocks.push('<p class="muted small">To remove access entirely: press Disconnect, or revoke it in your <a href="https://myaccount.google.com/permissions" target="_blank" rel="noopener">Google account permissions</a>. Either way sending stops and your data stays yours.</p>');
  blocks.push('</div>');

  const script = [
    'function tell(id, html) { var el = document.getElementById(id); if (el) el.innerHTML = html; }',
    'function call(fn, args) {',
    '  document.body.style.opacity = "0.6";',
    '  var runner = google.script.run.withFailureHandler(function (e) { document.body.style.opacity = "1"; alert("That did not work: " + e.message); });',
    '  runner[fn].apply(runner, args);',
    '}',
    'document.querySelectorAll("[data-act]").forEach(function (el) {',
    '  el.addEventListener("click", function () {',
    '    var act = el.getAttribute("data-act");',
    '    if (act === "details") { document.getElementById("detailsCard").style.display = "block"; document.getElementById("unsubCard").style.display = "none"; return; }',
    '    if (act === "unsubscribe") { document.getElementById("unsubCard").style.display = "block"; document.getElementById("detailsCard").style.display = "none"; return; }',
    '    if (act === "pause") { var why = prompt("Why are you pausing? (optional)"); call("uiPause", [why || ""]); return; }',
    '    if (act === "attest") {',
    '      if (!confirm("Confirm that every contact here was acquired through your own website, ads, phone or in-person enquiries, and that you have the consent CASL requires to email them?")) return;',
    '      call("uiAttest", [""]); return;',
    '    }',
    '    if (act === "confirmSupport") {',
    '      google.script.run.withSuccessHandler(function (res) {',
    '        if (res && res.ok) { alert(res.message); location.reload(); return; }',
    '        alert((res && res.problems || ["That did not save."]).join("\\n"));',
    '      }).withFailureHandler(function (e) { alert(e.message); }).uiSupportAccessGranted();',
    '      return;',
    '    }',
    '    if (act === "declineSupport") {',
    '      if (!confirm("Skip this? You can add an editor from Share at any time.")) return;',
    '      google.script.run.withSuccessHandler(function () { location.reload(); }).uiDeclineSupportAccess();',
    '      return;',
    '    }',
    '    if (act === "disconnect") {',
    '      if (!confirm("Disconnect? Sending stops immediately and the automatic jobs are removed. Your workbook and data stay exactly where they are.")) return;',
    '      call("uiDisconnect", ["client pressed disconnect"]); return;',
    '    }',
    '    if (act === "saveUnsub") {',
    '      var addr = document.getElementById("u_email").value;',
    '      google.script.run.withSuccessHandler(function (res) {',
    '        if (res && res.ok) { document.body.style.opacity = "1"; tell("unsubMsg", "<div class=\\"note ok\\">" + res.message + "</div>"); return; }',
    '        tell("unsubMsg", "<div class=\\"note err\\">" + ((res && res.problems || []).join("<br>")) + "</div>");',
    '      }).withFailureHandler(function (e) { tell("unsubMsg", "<div class=\\"note err\\">" + e.message + "</div>"); }).uiMarkUnsubscribed(addr);',
    '      return;',
    '    }',
    '    if (act === "saveDetails") {',
    '      var fields = {};',
    '      ["org_name","org_address","from_name","reply_to","notify_email","booking_url","send_window_start","send_window_end","daily_cap","send_days"].forEach(function (k) {',
    '        var input = document.getElementById("d_" + k); if (input) fields[k] = input.value;',
    '      });',
    '      google.script.run.withSuccessHandler(function (res) {',
    '        tell("detailsMsg", res.ok ? "<div class=\\"note ok\\">Saved. It applies from the next email.</div>" : "<div class=\\"note err\\">" + (res.problems || []).join("<br>") + "</div>");',
    '      }).withFailureHandler(function (e) { tell("detailsMsg", "<div class=\\"note err\\">" + e.message + "</div>"); }).uiSaveDetails(fields);',
    '      return;',
    '    }',
    '    call("ui" + act.charAt(0).toUpperCase() + act.slice(1), []);',
    '  });',
    '});'
  ].join('\n');

  return showDialog_(dialogShell_('Your outreach workspace', blocks.join(''), script));
}

function statCard_(label, value, sub) {
  return '<div class="stat"><div class="stat-label">' + escapeHtml_(label) + '</div><div class="stat-value">' + escapeHtml_(value) + '</div><div class="stat-sub">' + escapeHtml_(sub) + '</div></div>';
}

/**
 * Shell for a modal dialog.
 * NOTE: HtmlService renders inside a sandboxed iframe. `allow-modals` IS set,
 * so confirm()/prompt() work; top-level navigation is NOT allowed, which is why
 * every link carries target="_blank" and actions go through google.script.run
 * rather than reloading the page.
 */
function dialogShell_(title, bodyHtml, script) {
  return '<!doctype html><html><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<meta name="robots" content="noindex">' +
    '<title>' + escapeHtml_(title) + '</title><style>' + appCss_() + '</style></head><body>' +
    '<header><div class="brand">Bifro <span>Outreach</span></div></header>' +
    '<main><h1>' + escapeHtml_(title) + '</h1>' + bodyHtml + '</main>' +
    '<footer>Engine v' + escapeHtml_(ENGINE_VERSION) + ' · <a href="https://myaccount.google.com/permissions" target="_blank" rel="noopener">manage access</a></footer>' +
    '<script>' + (script || '') + '</script></body></html>';
}

/** Config access that cannot throw before a workspace exists. */
function cfgSafe_(key) {
  try { return cfgGet_(key) || ''; } catch (e) { return ''; }
}

function appCss_() {
  return [
    ':root{--navy:#111a2c;--ink:#1b2538;--slate:#536176;--blue:#356dff;--pale:#eaf0ff;--line:#dde3ec;--bg:#f7f8fa;--green:#1b806a;--red:#b4231f}',
    '*{box-sizing:border-box}',
    'body{margin:0;background:var(--bg);color:var(--ink);font:14px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif}',
    'header{padding:14px 18px;border-bottom:1px solid var(--line);background:#fff}',
    '.brand{font-weight:800;letter-spacing:.02em;color:var(--navy)}.brand span{color:var(--blue)}',
    'main{padding:16px 18px 40px}',
    'h1{font-size:19px;margin:2px 0 14px}h2{font-size:14px;margin:0 0 10px;letter-spacing:.01em}',
    '.lead{color:var(--slate)}.muted{color:var(--slate)}.small{font-size:12px}.close{margin-top:0;color:var(--slate);font-size:12px}',
    '.card{background:#fff;border:1px solid var(--line);border-radius:9px;padding:15px;margin:0 0 12px}',
    '.checks{margin:0;padding-left:18px;color:var(--slate)}.checks li{margin-bottom:6px}',
    '.field{margin-bottom:12px;display:flex;flex-direction:column}',
    '.field label{font-size:12px;font-weight:600;margin-bottom:4px}',
    '.field input,.field select{padding:8px 10px;border:1px solid var(--line);border-radius:6px;font-size:14px;background:#fff;color:var(--ink)}',
    '.field input:focus,.field select:focus{outline:2px solid var(--pale);border-color:var(--blue)}',
    '.req{color:var(--red);font-weight:500}.hint{font-size:11px;color:var(--slate);margin-top:3px}',
    '.attest{display:flex;gap:9px;align-items:flex-start;font-size:13px;color:var(--slate);margin:5px 0 12px;background:#fbfcfe;border:1px solid var(--line);border-radius:7px;padding:10px}',
    '.attest input{margin-top:3px;width:15px;height:15px}',
    '.btn{appearance:none;border:1px solid var(--line);background:#fff;color:var(--ink);padding:8px 14px;border-radius:6px;font-size:13px;font-weight:600;cursor:pointer;text-decoration:none;display:inline-block}',
    '.btn:hover{border-color:#c6cedd}',
    '.btn.primary{background:var(--blue);border-color:var(--blue);color:#fff}',
    '.btn.primary:hover{background:#2455d1;border-color:#2455d1}',
    '.btn.big{font-size:15px;padding:12px 20px;width:100%;text-align:center}',
    '.btn.quiet{color:var(--slate)}.btn[disabled]{opacity:.6;cursor:default}',
    '.actions{display:flex;flex-wrap:wrap;gap:8px}',
    '.note{border-radius:7px;padding:10px 12px;margin:0 0 12px;font-size:13px}',
    '.note.warn{background:#fff8e8;border:1px solid #f0dcae;color:#6b5316}',
    '.note.err{background:#fdf0ef;border:1px solid #f2c9c6;color:#7d2320}',
    '.note.ok{background:#eefaf4;border:1px solid #bfe6d5;color:#155f4c}',
    '.link{background:none;border:0;color:var(--blue);font-weight:600;cursor:pointer;padding:0 4px;font-size:13px;text-decoration:underline}',
    '.grid{display:grid;grid-template-columns:repeat(2,1fr);gap:9px;margin-bottom:12px}',
    '.stat{background:#fff;border:1px solid var(--line);border-radius:9px;padding:12px}',
    '.stat-label{font-size:10px;text-transform:uppercase;letter-spacing:.06em;color:var(--slate);font-weight:700}',
    '.stat-value{font-size:22px;font-weight:700;margin:4px 0 1px}.stat-sub{font-size:11px;color:var(--slate)}',
    '.tbl{width:100%;border-collapse:collapse;font-size:13px}',
    '.tbl th{text-align:left;font-size:10px;text-transform:uppercase;letter-spacing:.05em;color:var(--slate);border-bottom:1px solid var(--line);padding:0 6px 6px 0}',
    '.tbl td{padding:7px 6px 7px 0;border-bottom:1px solid #f1f4f8;vertical-align:top;word-break:break-word}',
    '.row{display:flex;gap:10px}.field.small{flex:1}',
    'footer{padding:16px 18px 24px;color:var(--slate);font-size:12px}footer a{color:var(--slate)}'
  ].join('');
}

// ---------------------------------------------------------------------------
// RPC surface used by the dialogs
// ---------------------------------------------------------------------------

function uiProvision(payload) {
  payload = payload || {};
  try {
    return connectWorkspace_(payload);
  } catch (err) {
    return { ok: false, problems: ['Setup failed: ' + ((err && err.message) || String(err))] };
  }
}

function uiSummary() { return workspaceSummary_(); }

function uiRun() {
  try {
    clearLastError_();
    return { ok: true, result: heartbeat() };
  } catch (err) {
    return { ok: false, problems: [recordLastError_('run', err)] };
  }
}

function uiPause(reason) {
  pauseAutomation_(String(reason || '').trim() || 'Paused from the dashboard');
  flushAll_();
  showDashboardDialog_();
  return { ok: true };
}

function uiResume() {
  resumeAutomation_();
  clearLastError_();
  flushAll_();
  showDashboardDialog_();
  return { ok: true };
}

function uiClearError() {
  clearLastError_();
  showDashboardDialog_();
  return { ok: true };
}

/**
 * Re-records the CASL attestation. Sending is blocked without it, so a client
 * must be able to restore it without going back through the whole of Connect.
 */
function uiAttest(text) {
  const statement = String(text || '').trim() || STANDARD_ATTESTATION;
  attestConsent_(statement);
  flushAll_();
  showDashboardDialog_();
  return { ok: true, text: statement };
}

function uiSaveDetails(fields) { return updateWorkspaceDetails_(fields || {}); }

/**
 * The client telling us they have added us as an editor themselves. Nothing is
 * shared from script — see markSupportAccessGranted_ for why.
 */
function uiSupportAccessGranted() { return markSupportAccessGranted_(); }

function uiDeclineSupportAccess() {
  cfgSet_('support_access', 'FALSE', 'Declined from the dashboard ' + iso_(), true);
  logEvent_('support_access_declined', '', '', 'setup', 'declined by ' + currentUserEmail_(), currentUserEmail_());
  flushAll_();
  return { ok: true };
}

/** The phone-call case: somebody asked to be removed and will not use the link. */
function uiMarkUnsubscribed(email) {
  const target = normalizeEmail_(email);
  if (!isEmail_(target)) return { ok: false, problems: ['Enter a valid email address.'] };
  const lead = findLeadByEmail_(target);
  if (lead) {
    recordUnsubscribeRequest_(lead, 'manual', 'marked from the dashboard');
  } else {
    sbAdd_(target, 'Unsubscribe', 'manual', 'marked from the dashboard (not in the lead list)');
    logEvent_('unsubscribe_unknown', '', target, 'manual', '', actorEmail_());
  }
  flushAll_();
  return { ok: true, message: target + ' has been removed and will not be emailed again.' };
}

function uiDisconnect(reason) {
  try {
    const res = disconnectWorkspace_(String(reason || ''));
    showSetupDialog_();
    return res;
  } catch (err) {
    return { ok: false, problems: [(err && err.message) || String(err)] };
  }
}

/**
 * Everything the dashboard shows, for this workbook only.
 * @returns {Object}
 */
function workspaceSummary_() {
  const record = workspaceRecord_() || {};
  const sheetUrl = (function () {
    try { return ss_().getUrl(); } catch (e) { return ''; }
  })();

  const stats = reputationStats_();
  const queue = getTab_(TABS.queue).rows;
  const pending = queue.filter(function (r) { return String(r.status) === 'Pending'; });
  const dueDates = pending.map(function (r) { return parseDate_(r.send_at); }).filter(Boolean).sort(function (a, b) { return a - b; });

  const recent = logRows_().slice(-10).reverse().map(function (r) {
    const bits = [];
    if (!isBlank_(r.unsubscribed_at)) bits.push('unsubscribed');
    if (!isBlank_(r.bounce_type)) bits.push(key_(r.bounce_type) === 'hard' ? 'bounced' : 'soft bounce');
    if (!isBlank_(r.error) && String(r.status) !== 'Sent') bits.push('failed');
    return {
      when: r.sent_at,
      email: r.email,
      subject: r.subject,
      result: bits.length ? bits.join(', ') : 'delivered'
    };
  });

  const health = safeHealthCheck_();
  const fixes = health.checks.filter(function (c) { return !c.ok && c.clientActionable; })
    .map(function (c) { return c.label + ' — ' + c.detail; });

  const details = {};
  CLIENT_EDITABLE_CONFIG.forEach(function (k) { details[k] = cfgSafe_(k); });

  return {
    email: record.email || currentUserEmail_(),
    company: record.company,
    sheetUrl: sheetUrl,
    paused: cfgBool_('automation_paused'),
    pauseReason: cfgSafe_('pause_reason'),
    lastError: cfgSafe_('last_error'),
    lastErrorAt: cfgSafe_('last_error_at'),
    consentAttested: cfgBool_('consent_attested'),
    sentToday: sendsToday_(''),
    dailyCap: dailyCapFor_('sequence'),
    replies7d: stats.replies,
    replyRate: stats.replyRate,
    unsubscribeRate: stats.unsubscribeRate,
    unsubscribes7d: stats.unsubscribes,
    bounces7d: stats.hardBounces,
    complaintRate: stats.complaintRate,
    leads: getTab_(TABS.leads).rows.length,
    queuePending: pending.length,
    nextDue: dueDates.length ? fmt_(dueDates[0], 'EEE d MMM HH:mm') : '',
    supportAccess: String(cfgSafe_('support_access') || 'FALSE'),
    operatorEmail: operatorEmail_(),
    recent: recent,
    fixes: fixes,
    version: engineVersionInfo_({ skipNetwork: true }),
    details: details
  };
}

/** Health check that degrades gracefully and never blocks a dialog on HTTP. */
function safeHealthCheck_() {
  try {
    return healthCheck_({ skipNetwork: true });
  } catch (e) {
    return { ok: false, checks: [], failed: 1 };
  }
}

// ---------------------------------------------------------------------------
// Shared output helpers
// ---------------------------------------------------------------------------

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function html_(body, title) {
  return HtmlService.createHtmlOutput(body).setTitle(title || APP_NAME);
}

/**
 * Minimal page shell for the one public page a client copy might ever serve.
 *
 * It deliberately reads NO workspace config: this page can be reached without
 * signing in, so it must not name the business, the address, the operator or
 * anything else about whose workbook it is.
 */
function page_(heading, bodyHtml) {
  return '<!doctype html><html><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<meta name="robots" content="noindex">' +
    '<title>' + escapeHtml_(heading) + '</title></head>' +
    '<body style="margin:0;background:#f7f8fa;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#1b2538;">' +
    '<div style="max-width:520px;margin:64px auto;background:#fff;border:1px solid #e3e6ec;border-radius:10px;padding:32px;">' +
    '<div style="font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:#356DFF;font-weight:700;margin-bottom:12px;">' + escapeHtml_(APP_NAME) + '</div>' +
    '<h1 style="font-size:20px;margin:0 0 12px;">' + escapeHtml_(heading) + '</h1>' +
    '<div style="font-size:15px;line-height:1.6;color:#42506a;">' + bodyHtml + '</div>' +
    '</div></body></html>';
}
