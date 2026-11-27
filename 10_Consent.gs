/**
 * Bifro Outreach OS — Consent.gs
 * The access handshake: "send a request, they press a button and grant access".
 *
 * WHY IT WORKS THIS WAY
 * Apps Script can only send mail as the account that *runs* it, and installable
 * triggers run as the account that created them. So the only way a client's
 * address can send on a schedule is if the script lives in their own account.
 * That is why they make their own copy of the template: the copy carries this
 * whole engine, the script project becomes theirs, and their triggers send from
 * their mailbox with SPF/DKIM aligned and their own quota as the ceiling.
 *
 * WHAT THE CLIENT DOES (four clicks, all in Google's own dialogs)
 *   1. Make a copy   — from the link in the email (we shared the template with
 *                      that one address first, so it is not public)
 *   2. Open the copy — a Start here tab tells them what to do
 *   3. Press Connect — menu ▸ Bifro Outreach ▸ 1. Connect my account
 *   4. Approve the permission screen — for their own project, not ours
 *
 * WHAT THE CODE IS FOR
 * The access code keeps a stray copy from provisioning itself, and the console's
 * Access_Requests row is the agency's record of who connected, when, and which
 * account they send from.
 */

/**
 * Agency side. Records the request and emails a link that opens Google's own
 * "Make a copy" dialog, together with the access code.
 *
 * It deliberately does NOT share the template itself: doing that here would mean
 * asking every client for a Drive-wide OAuth scope, which is a far bigger
 * permission than "send email as me and read my replies". Sharing the template
 * is one click in Drive, done once per client, by the agency.
 *
 * @param {Object} opts { clientEmail, company, contactName, notes }
 */
function sendAccessRequest(opts) {
  opts = opts || {};
  if (!isOperator_()) {
    throw new Error('This workbook is not the agency console. Run markAsOperatorConsole once from the script editor of Bifro\'s own copy first.');
  }
  const email = normalizeEmail_(opts.clientEmail || '');
  if (!isEmail_(email)) throw new Error('A valid client email address is required.');

  const endpoint = operatorEndpoint_();
  const copyUrl = templateCopyUrl_();
  if (!copyUrl) {
    throw new Error('Set the master template first: menu ▸ Set the template + console URL (Config.template_file_id).');
  }

  const requestId = 'R' + randomToken_(6);
  const secret = randomToken_(6);
  const code = requestId + '-' + secret;

  const row = {
    request_id: requestId,
    created_at: iso_(),
    client_email: email,
    company: String(opts.company || '').trim(),
    contact_name: String(opts.contactName || '').trim(),
    status: 'Pending',
    code_hash: sha256Hex_(code),
    approved_at: '',
    sheet_id: '',
    webapp_url: '',
    sender_email: '',
    attests: '',
    notes: 'endpoint: ' + (endpoint || '(not set)') +
      ' | template shared with the client separately (no Drive scope is requested, by design)'
  };
  addRow_(TABS.requests, row);
  markDirty_(TABS.requests);
  flushTab_(TABS.requests);

  // From here on, a workspace can only be set up by someone holding a code.
  setRequireAccessCode_(true);

  const mail = accessRequestEmail_(row, code, copyUrl);
  const sent = sendClientEmail_(email, mail.subject, mail.text, mail.html);
  logEvent_('access_request', '', email, 'consent', 'request ' + requestId + ' sent=' + sent, actorEmail_());
  return { requestId: requestId, code: code, email: email, sent: sent, copyUrl: copyUrl };
}

function accessRequestEmail_(row, code, copyUrl) {
  const agency = cfgGet_('org_name') || cfgGet_('from_name') || 'Bifro';
  const subject = 'Your email workspace — two minutes, and nothing to install';
  const steps = [
    'Click the button below. It opens Google\'s own "Make a copy" dialog — the workbook becomes yours and lives in your Drive.',
    'Open the copy. On the "Start here" tab, use the Bifro Outreach menu and choose "1. Connect my account".',
    'Confirm your business name and mailing address (anti-spam law requires both in the footer of every email), paste the access code below, and tick the consent confirmation.',
    'Approve the Google permission screen. That screen is for your own copy, and it is the last step — you then land on a simple panel with Run, Pause, My details and Disconnect.'
  ];
  const context = [
    agency + ' will run your lead reactivation sequence and your newsletter from ' + row.client_email + '.',
    'Every message carries your business name, your mailing address and an unsubscribe route, and volume and timing are throttled deliberately so your domain does not look like bulk mail.',
    'You can revoke everything at any time: press Disconnect, revoke the permissions in your Google account, or simply delete the workbook. Sending stops immediately either way.'
  ];
  const text = [
    'Hi' + (row.contact_name ? ' ' + row.contact_name : '') + ',',
    '',
    'Here is the workspace link for ' + (row.company || 'your company') + '.',
    '',
    'MAKE A COPY: ' + copyUrl,
    'ACCESS CODE: ' + code,
    '(If the link asks for permission, reply and we will share it with you — it takes a second.)',
    '',
    'What to do:',
    steps.map(function (s, i) { return (i + 1) + '. ' + s; }).join('\n'),
    '',
    'Nothing is installed on your computer, there is no password to remember, and you never have to type into the spreadsheet — the panel handles everything.',
    '',
    context.join('\n\n'),
    '',
    'If anything looks off, reply to this email and we will walk through it.',
    '',
    agency
  ].join('\n');

  const html = [
    '<div style="font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;font-size:15px;line-height:1.6;color:#1b2538;max-width:560px;">',
    '<p>Hi' + (row.contact_name ? ' ' + escapeHtml_(row.contact_name) : '') + ',</p>',
    '<p>Here is the workspace link for <strong>' + escapeHtml_(row.company || 'your company') + '</strong>.</p>',
    '<p style="margin:26px 0;"><a href="' + escapeHtml_(copyUrl) + '" style="background:#356DFF;color:#ffffff;text-decoration:none;padding:13px 22px;border-radius:6px;font-weight:600;display:inline-block;">Make my copy</a></p>',
    '<p style="margin:0 0 6px;font-size:13px;color:#536176;">Your access code:</p>',
    '<p style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:19px;letter-spacing:1px;background:#f1f4f8;border:1px solid #dde3ec;border-radius:6px;padding:12px 14px;margin:0 0 22px;">' + escapeHtml_(code) + '</p>',
    '<ol style="padding-left:20px;margin:0 0 20px;">' + steps.map(function (s) { return '<li style="margin-bottom:6px;">' + escapeHtml_(s) + '</li>'; }).join('') + '</ol>',
    '<div style="border-left:3px solid #eaf0ff;padding-left:14px;color:#536176;font-size:14px;">' + context.map(function (c) { return '<p style="margin:0 0 8px;">' + escapeHtml_(c) + '</p>'; }).join('') + '</div>',
    '<p style="color:#536176;font-size:13px;margin-top:22px;">If anything looks off, just reply to this email.</p>',
    '<p style="margin:0;">' + escapeHtml_(agency) + '</p>',
    '</div>'
  ].join('');

  return { subject: subject, text: text, html: html };
}

/** Sends the access request from the agency's own mailbox. */
function sendClientEmail_(to, subject, text, html) {
  try {
    if (advancedGmailAvailable_()) {
      const raw = buildRawMessage_({
        to: to,
        fromEmail: sendingAddress_(),
        fromName: cfgGet_('from_name') || cfgGet_('org_name') || '',
        replyTo: normalizeEmail_(cfgGet_('reply_to')) || sendingAddress_(),
        subject: subject,
        html: html,
        text: text
      });
      Gmail.Users.Messages.send({ raw: Utilities.base64EncodeWebSafe(Utilities.newBlob(raw).getBytes()).replace(/=+$/, '') }, 'me');
      return true;
    }
    GmailApp.sendEmail(to, subject, text, { htmlBody: html, name: cfgGet_('from_name') || cfgGet_('org_name') || '' });
    return true;
  } catch (e) {
    logLine_('access request email failed: ' + (e.message || e));
    return false;
  }
}

// ---------------------------------------------------------------------------
// Agency side: the two routes a client's copy calls
// ---------------------------------------------------------------------------

/**
 * Verifies a pasted code against the stored hash.
 * The code is "<request_id>-<secret>", so no extra lookup field is needed.
 * @returns {Object} { ok, reason, request }
 */
function verifyAccessCode_(code, sheetId, senderEmail) {
  const raw = String(code || '').trim().toUpperCase().replace(/\s+/g, '');
  if (!raw) return { ok: false, reason: 'No code supplied' };
  const parts = raw.split('-');
  if (parts.length !== 2) return { ok: false, reason: 'Code format looks wrong' };
  const requestId = parts[0];
  const tab = getTab_(TABS.requests);
  const row = tab.rows.find(function (r) { return String(r.request_id).toUpperCase() === requestId; });
  if (!row) return { ok: false, reason: 'That code is not recognised' };
  if (sha256Hex_(raw) !== String(row.code_hash)) return { ok: false, reason: 'That code does not match our records' };
  if (String(row.status) === 'Revoked') return { ok: false, reason: 'This access request was revoked' };

  row.status = 'Approved';
  row.approved_at = iso_();
  row.sheet_id = sheetId || row.sheet_id;
  row.sender_email = senderEmail || row.sender_email;
  markDirty_(TABS.requests);
  flushTab_(TABS.requests);
  logEvent_('access_approved', '', row.client_email, 'consent', 'request ' + requestId, senderEmail || '');

  return {
    ok: true,
    request: {
      request_id: row.request_id,
      client_email: row.client_email,
      company: row.company,
      contact_name: row.contact_name
    }
  };
}

/** Agency-side: a client's copy reports that it is connected. */
function recordClientConnected_(payload) {
  const tab = getTab_(TABS.requests);
  const row = tab.rows.find(function (r) { return String(r.request_id) === String(payload.request_id); });
  if (!row) return { ok: false, reason: 'Unknown request' };
  row.status = 'Connected';
  row.sheet_id = payload.sheet_id || row.sheet_id;
  row.sender_email = payload.sender_email || row.sender_email;
  row.attests = payload.attests || row.attests;
  const support = String(payload.support_access || '').trim();
  row.notes = truncate_(String(row.notes || '') + ' | connected ' + iso_() + ' engine v' + (payload.engine_version || '?') +
    ' | support access: ' + (support || 'not stated'), 500);
  markDirty_(TABS.requests);
  flushTab_(TABS.requests);
  logEvent_('access_connected', '', row.client_email, 'consent', JSON.stringify(payload), '');
  sendOperatorEmail_(
    'Workspace connected — ' + (row.company || row.client_email),
    'Client: ' + row.client_email +
    '\nSender account: ' + (payload.sender_email || '') +
    '\nWorkbook: ' + (payload.sheet_url || payload.sheet_id || '') +
    '\nEngine: v' + (payload.engine_version || '?') +
    '\nConsent attestation: ' + (payload.attests || 'no') +
    '\nSupport access: ' + (support || 'not stated') +
    (key_(support) === 'requested'
      ? '\n\nThey agreed to add us but the share is manual — it is a Drive permission, and we ask for no Drive scope. It is done when they press "Done" on their dashboard, or you can ask them to add you from Share.'
      : '')
  );
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Agency-side menu actions
// ---------------------------------------------------------------------------

/** Records where the template lives and where the console answers. */
function menuSetTemplate() {
  const ui = safeUi_();
  const props = props_();

  const tpl = ui.prompt(
    'Master template (1 of 2)',
    'Paste the MASTER TEMPLATE\'s URL or id. This is the workbook clients copy — it must contain the engine and no client data.\n\nCurrent: ' + (cfgGet_('template_file_id') || '(not set)'),
    ui.ButtonSet.OK_CANCEL
  );
  if (tpl.getSelectedButton() !== ui.Button.OK) return;
  const templateId = extractFileId_(tpl.getResponseText());

  const url = ui.prompt(
    'Console URL (2 of 2)',
    'Paste this console project\'s WEB APP URL (ends in /exec).\nDeploy ▸ New deployment ▸ Web app\n  Execute as: Me    Who has access: Anyone\n\nClients call it to check their access code and report that they connected.\n\nCurrent: ' + (operatorEndpoint_() || '(not set)'),
    ui.ButtonSet.OK_CANCEL
  );
  if (url.getSelectedButton() !== ui.Button.OK) return;
  const endpoint = url.getResponseText().trim();

  const problems = [];
  if (!templateId) problems.push('That does not look like a spreadsheet URL or id.');
  if (endpoint && !/^https:\/\/script\.google\.com\/macros\/s\/[^/]+\/exec$/.test(endpoint)) {
    problems.push('The web app URL should look like https://script.google.com/macros/s/.../exec — note you must Deploy as a web app, not just save.');
  }
  if (templateId && templateId === safeSheetId_()) {
    problems.push('That is this console workbook. Point it at the separate master template clients copy.');
  }
  if (problems.length) {
    ui.alert('Those do not look right', problems.join('\n'), ui.ButtonSet.OK);
    return;
  }

  cfgSet_('template_file_id', templateId, 'Master template clients copy');
  cfgSet_('operator_endpoint', endpoint, 'Console web app');
  props.setProperty(PROPS.operatorEndpoint, endpoint);
  props.setProperty(PROPS.consolePingAt, '');
  flushAll_();

  let reachable = 'not checked';
  if (endpoint) {
    try {
      const res = UrlFetchApp.fetch(endpoint + (endpoint.indexOf('?') === -1 ? '?' : '&') + 'action=version', { muteHttpExceptions: true });
      const parsed = JSON.parse(res.getContentText());
      reachable = parsed && parsed.version ? 'responds correctly (engine v' + parsed.version + ')' : 'replied but is not an outreach deployment';
    } catch (e) {
      reachable = 'could not reach it: ' + (e.message || e);
    }
  }

  logEvent_('console_configured', '', '', 'setup', templateId + ' | ' + endpoint, actorEmail_());
  ui.alert('Saved',
    'Template: ' + templateId +
    '\nConsole URL: ' + (endpoint || '(not set)') +
    '\n\nVersion manifest: ' + reachable +
    '\n\nNext: send yourself an access request and run the four clicks on a phone before you use it with a client.',
    ui.ButtonSet.OK);
}

/** Accepts a full Sheets URL or a bare id. */
function extractFileId_(value) {
  const s = String(value || '').trim();
  const match = s.match(/\/d\/([a-zA-Z0-9-_]{20,})/);
  if (match) return match[1];
  const bare = s.match(/^([a-zA-Z0-9-_]{20,})$/);
  return bare ? bare[1] : '';
}

/** Agency-side menu action: allow clients to set up without a code. */
function menuToggleAccessCode() {
  const ui = safeUi_();
  const required = requireAccessCode_();
  const answer = ui.alert(
    required ? 'Turn the access code off?' : 'Turn the access code on?',
    required
      ? 'Anyone holding the template link could then connect without a code from you. Only do this for a short onboarding window.'
      : 'New workspaces will need one of the codes you issued. This is already the case once you have sent an access request.',
    ui.ButtonSet.YES_NO
  );
  if (answer !== ui.Button.YES) return;
  setRequireAccessCode_(!required);
  ui.alert('Updated', 'Access codes are now ' + (required ? 'optional' : 'required') + '.', ui.ButtonSet.OK);
}

/** Agency-side menu action: prompt for the client's details and send the request. */
function promptSendAccessRequest() {
  const ui = safeUi_();
  if (!ui) throw new Error('Menus are only available in the spreadsheet.');
  const email = ui.prompt('Send access request', 'Client email address (the Google account the email must be sent from):', ui.ButtonSet.OK_CANCEL);
  if (email.getSelectedButton() !== ui.Button.OK) return;
  const company = ui.prompt('Send access request', 'Company name:', ui.ButtonSet.OK_CANCEL).getResponseText().trim();
  const contact = ui.prompt('Send access request', 'Contact first name (optional):', ui.ButtonSet.OK_CANCEL).getResponseText().trim();
  const result = sendAccessRequest({ clientEmail: email.getResponseText().trim(), company: company, contactName: contact });
  ui.alert('Access request sent',
    'To: ' + result.email +
    '\nCode: ' + result.code +
    '\nCopy link: ' + result.copyUrl +
    '\nEmail delivered: ' + (result.sent ? 'yes' : 'no — check Config.from_email and try again') +
    '\n\nONE THING TO DO: ' + templateShareInstructions_(),
    '\n\nThey make their own copy, press Connect in its menu, paste the code, tick the consent confirmation and approve Google\'s permission screen.' +
    '\n\nTheir copy has to be made while signed in as ' + result.email + ' — if it is made from a different account, Connect stops and says so, because email can only be sent from the account that owns the workbook.' +
    '\n\nStatus is tracked in the ' + TABS.requests + ' tab.',
    ui.ButtonSet.OK);
}
