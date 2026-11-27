/**
 * Test suite. This file is appended to the Apps Script sources and executed
 * inside the same context (see tests/run.js), so it sees real project globals.
 *
 * Everything here runs against the in-memory stubs: no Gmail, no network.
 */

function assertTrue(cond, msg) {
  if (!cond) throw new Error(msg || 'expected true');
}
function assertEq(actual, expected, msg) {
  if (String(actual) !== String(expected)) {
    throw new Error((msg || 'not equal') + ' — expected "' + expected + '", got "' + actual + '"');
  }
}
function assertIncludes(haystack, needle, msg) {
  if (String(haystack).indexOf(needle) === -1) {
    throw new Error((msg || 'missing') + ': "' + needle + '" not found');
  }
}
function assertNotIncludes(haystack, needle, msg) {
  if (String(haystack).indexOf(needle) !== -1) {
    throw new Error((msg || 'unexpected') + ': "' + needle + '" was present');
  }
}

/** Configures a client workspace that is ready to send. */
function configureTestWorkspace() {
  setupWorkbook({ withContent: true });
  cfgSet_('org_name', 'Sample Windows and Doors');
  cfgSet_('org_address', '1 Test Street, Toronto, ON M5V 1A1');
  cfgSet_('org_website', 'https://sample.example.com');
  cfgSet_('from_name', 'Alex at Sample Windows');
  cfgSet_('from_email', 'owner@client.com');
  cfgSet_('reply_to', 'owner@client.com');
  cfgSet_('notify_email', 'bifro@agency.example');
  cfgSet_('operator_email', 'bifro@agency.example');
  cfgSet_('connected_email', 'owner@client.com');
  cfgSet_('connected_at', iso_());
  cfgSet_('engine_version', ENGINE_VERSION);
  cfgSet_('warmup_mode', 'OFF');
  cfgSet_('automation_paused', 'FALSE');
  cfgSet_('send_window_start', 0);
  cfgSet_('send_window_end', 24);
  cfgSet_('send_days', 'Mon,Tue,Wed,Thu,Fri,Sat,Sun');
  cfgSet_('min_gap_seconds', 0);
  cfgSet_('newsletter_min_gap_seconds', 0);
  cfgSet_('daily_cap', 150);
  cfgSet_('hourly_cap', 150);
  cfgSet_('per_domain_daily_cap', 3);
  cfgSet_('strict_lint', 'TRUE');
  cfgSet_('consent_attested', 'TRUE');
  cfgSet_('attested_by', 'client@example.com');
  cfgSet_('attested_at', iso_());
}

/** Loads leads into the Import staging tab. */
function loadImportTab(rows) {
  const sheet = ss_().getSheetByName(TABS.importTab) || ss_().insertSheet(TABS.importTab);
  sheet.clear();
  const headers = ['Company', 'Business email', 'First name', 'City', 'Category', 'Phone', 'Priority', 'Consent date'];
  sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
  if (rows.length) sheet.getRange(2, 1, rows.length, headers.length).setValues(rows);
  return sheet;
}

function resetCache_() {
  Object.keys(CACHE.tabs).forEach(function (k) { delete CACHE.tabs[k]; });
  Object.keys(CACHE.flushed).forEach(function (k) { delete CACHE.flushed[k]; });
  // Identity, workspace and spreadsheet resolution are all memoised per
  // execution, so tests that change who is acting must clear them the same way
  // a fresh run would.
  resetSessionCache_();
  SS_CACHE.sheet = null;
  SS_CACHE.id = '';
  sbInvalidate_();
  GMAIL_STATE.checked = false;
  GMAIL_STATE.advanced = false;
}

/** The last email the system sent, whichever transport it used. */
function lastEmail() {
  const msg = __env.state.sent[__env.state.sent.length - 1];
  if (!msg) throw new Error('no email was sent');
  if (!msg.raw) return { html: msg.html || '', text: msg.text || '', subject: msg.subject };
  const part = function (type) {
    const block = String(msg.raw).split('Content-Type: ' + type)[1];
    if (!block) return '';
    const body = block.split('--')[0].split('\r\n\r\n')[1] || '';
    return Utilities.newBlob(Utilities.base64Decode(body.replace(/\r\n/g, ''))).getDataAsString();
  };
  return { html: part('text/html'), text: part('text/plain'), raw: msg.raw, subject: '' };
}

/**
 * The shape a time-driven trigger runs in: no open document, so the container
 * has to come from script properties. This is the behaviour the whole design
 * depends on, so it gets exercised on purpose.
 */
function asBackgroundRun() {
  __env.state.activeId = null;
  __env.state.uiAvailable = false;
  resetCache_();
  return __env;
}

/** Back to "a user has the workbook open". */
function asOpenWorkbook() {
  __env.state.activeId = __env.state.spreadsheet.getId();
  __env.state.uiAvailable = true;
  resetCache_();
  return __env;
}

/** Acts as an account, the way a signed-in user does. */
function actAs(email, opts) {
  __env.state.actAs(email, opts || {});
  resetCache_();
  return __env;
}

/** Runs Connect the way the dialog does. */
function connect(opts) {
  return uiProvision(Object.assign({
    company: 'Sample Windows and Doors',
    contactName: 'Alex',
    orgAddress: '123 Main Street, Toronto, ON M5V 1A1',
    fromName: 'Alex at Sample Windows',
    timezone: 'America/Toronto',
    supportAccess: true,
    attestation: STANDARD_ATTESTATION
  }, opts || {}));
}

/** Fakes the agency console answering over HTTP. */
function fakeConsole(opts) {
  opts = opts || {};
  const issuedTo = opts.clientEmail || 'owner@client.com';
  const request = { request_id: 'RREMOTE', company: opts.company || 'Sample Windows', client_email: issuedTo, contact_name: 'Alex' };
  __env.state.fetchHandler = function (url, params) {
    const payload = params && params.payload ? JSON.parse(params.payload) : null;
    if (payload && payload.action === 'verify_code') {
      return payload.code === opts.code
        ? { getContentText: function () { return JSON.stringify({ ok: true, request: request }); } }
        : { getContentText: function () { return JSON.stringify({ ok: false, error: 'That code is not recognised' }); } };
    }
    return { getContentText: function () { return JSON.stringify({ ok: true }); } };
  };
  return request;
}

/** Rebuilds the in-memory cache from what is actually written to the sheet. */
function reload() {
  flushAll_();
  resetCache_();
  getTab_(TABS.config);
}

const TEST_NAMES = [];

/**
 * Runs the suite, or a single named test.
 *   runAllTests(null, '__collect__')  → list of test names
 *   runAllTests(env, 'some test')     → just that test
 *   runAllTests(env)                  → everything in one context
 * The Node runner uses the first two so every test gets a clean workbook.
 */
function runAllTests(env, only) {
  const results = [];
  // Read the sentinel before reassigning `only`: in sloppy mode a parameter
  // assignment also rewrites arguments[i], which would erase it.
  const collecting = only === '__collect__';
  if (collecting) only = undefined;
  const test = function (name, fn) {
    if (TEST_NAMES.indexOf(name) === -1) TEST_NAMES.push(name);
    if (collecting) return;
    if (only && only !== name) return;
    try {
      const detail = fn();
      results.push({ name: name, ok: true, detail: detail === undefined || detail === null ? '' : String(detail) });
    } catch (e) {
      results.push({ name: name, ok: false, detail: (e && e.message) || String(e) });
    }
  };

  // =========================================================================
  // Pure logic
  // =========================================================================

  test('merge tags: substitution, fallbacks, no leftovers', function () {
    assertEq(renderTemplate_('Hi {{first_name}} at {{company}}', { first_name: 'Alex', company: 'Acme' }), 'Hi Alex at Acme');
    assertEq(renderTemplate_('Hi {{first_name|there}}', { first_name: '' }), 'Hi there');
    assertEq(renderTemplate_('{{unknown|safe}}', {}), 'safe');
    assertEq(renderTemplate_('{{ first_name }}', {}), 'there');
    assertNotIncludes(renderTemplate_('{{a}} {{b|c}} {{d}}', { a: '1' }), '{{');
  });

  test('consent: expiry windows per basis', function () {
    assertEq(consentExpiryDate_('Express', now_()), 'null');
    const inquiry = Math.round((consentExpiryDate_('Implied-BRR-Inquiry', now_()) - now_()) / 86400000);
    const purchase = Math.round((consentExpiryDate_('Implied-BRR-Purchase', now_()) - now_()) / 86400000);
    assertTrue(inquiry > 175 && inquiry < 190, 'inquiry window was ' + inquiry + ' days');
    assertTrue(purchase > 700 && purchase < 740, 'purchase window was ' + purchase + ' days');
  });

  test('consent: the send gate blocks the right things', function () {
    const fresh = { email: 'a@b.com', lead_id: 'L1', consent_basis: 'Express', consent_date: iso_(), status: LEAD_STATUS.new };
    assertTrue(assertSendable_(fresh).ok, 'fresh lead should be sendable: ' + assertSendable_(fresh).reason);

    const stale = Object.assign({}, fresh, { consent_basis: 'Implied-BRR-Inquiry', consent_date: iso_(addMonths_(now_(), -8)) });
    assertTrue(!assertSendable_(stale).ok, 'lapsed implied consent must block');
    assertTrue(isConsentExpired_(stale), 'should be recognised as expired');

    assertTrue(!assertSendable_(Object.assign({}, fresh, { status: LEAD_STATUS.unsubscribed })).ok, 'unsubscribed must block');
    assertTrue(!assertSendable_(Object.assign({}, fresh, { unsubscribed_at: iso_() })).ok, 'unsubscribed_at must block');
    assertTrue(!assertSendable_(Object.assign({}, fresh, { bounced_at: iso_() })).ok, 'bounced must block');
    assertTrue(!assertSendable_(Object.assign({}, fresh, { do_not_contact: 'TRUE' })).ok, 'do-not-contact must block');
    assertTrue(!assertSendable_({ email: 'not-an-email', consent_basis: 'Express', status: LEAD_STATUS.new }).ok, 'bad address must block');
  });

  test('lint: clean reactivation email passes', function () {
    configureTestWorkspace();
    const lint = lintContent_({
      subject: 'your project from a while back',
      html: '<p>Hi Alex, your quote is still open. Reply QUOTE and I will pick it up.</p>' + 'word '.repeat(60) +
        '<p><a href="https://x.test/exec?action=unsubscribe">Unsubscribe</a></p>',
      text: 'Hi Alex, your quote is still open. Reply QUOTE. Unsubscribe https://x.test/exec ' + 'word '.repeat(60),
      isNewsletter: false
    });
    assertTrue(lint.blockers.length === 0, 'unexpected blockers: ' + lint.blockers.join(' | '));
    assertTrue(lint.score >= 85, 'clean email should score well, got ' + lint.score);
    return 'score ' + lint.score;
  });

  test('lint: catches spam phrasing, shorteners, size, missing unsubscribe', function () {
    const spammy = lintContent_({
      subject: 'ACT NOW',
      html: '<p>act now! click here for this limited time risk free offer!!!</p>' + 'word '.repeat(40),
      text: 'act now click here limited time risk free buy now order now $$$ ' + 'word '.repeat(40)
    });
    assertTrue(spammy.blockers.length >= 2, 'expected multiple blockers, got: ' + spammy.blockers.join(' | '));
    assertTrue(spammy.score < 70, 'score should collapse, got ' + spammy.score);

    const shortened = lintContent_({ subject: 'hi', html: '<a href="https://bit.ly/xyz">x</a> Unsubscribe', text: 'Unsubscribe https://bit.ly/xyz ' + 'word '.repeat(40) });
    assertTrue(shortened.blockers.some(function (b) { return /shortener/i.test(b); }), 'URL shortener must block');

    const huge = lintContent_({ subject: 'hi', html: '<p>' + 'x'.repeat(110000) + '</p>Unsubscribe', text: 'Unsubscribe ' + 'word '.repeat(40) });
    assertTrue(huge.blockers.some(function (b) { return /102KB/i.test(b); }), 'oversized html must block');

    const noUnsub = lintContent_({ subject: 'hi', html: '<p>hello</p>', text: 'hello' });
    assertTrue(noUnsub.blockers.some(function (b) { return /unsubscribe/i.test(b); }), 'missing unsubscribe must block');
    const noAddress = lintContent_({
      subject: 'hi', html: '<p>x</p>Unsubscribe', text: 'Unsubscribe ' + 'word '.repeat(40)
    });
    return 'spam ' + spammy.score + ' / shortener+size+unsubscribe caught / address rule ' + (noAddress.blockers.length ? 'noted' : 'n/a');
  });

  test('segments: operators and AND semantics', function () {
    const lead = { city: 'Toronto', priority: 'A', messages_sent: 2, status: 'New' };
    assertTrue(segmentMatch_(lead, 'city=Toronto AND priority=A'));
    assertTrue(!segmentMatch_(lead, 'city=Ottawa AND priority=A'), 'AND must be strict');
    assertTrue(segmentMatch_(lead, 'city~=ront'), 'contains should be case-insensitive');
    assertTrue(segmentMatch_(lead, 'messages_sent>1'));
    assertTrue(segmentMatch_(lead, 'city!=Ottawa'));
    assertTrue(segmentMatch_(lead, ''), 'empty segment matches everyone');
  });

  test('opt-out route: mailto in the footer, in the header, and by reply', function () {
    configureTestWorkspace();
    const lead = { lead_id: 'LAB12CD', email: 'Someone@Example.com', first_name: 'Sam' };
    const url = unsubUrlFor_(lead);
    assertIncludes(url, 'mailto:owner@client.com', 'the route must be the sending mailbox');
    assertIncludes(url, encodeURIComponent('unsubscribe LAB12CD'), 'the subject must identify the lead');

    const built = buildMessage_(lead, 'Subject', 'Body text.', { logId: 'QL1' });
    assertIncludes(built.text, 'mailto:owner@client.com', 'the plain-text footer must carry the route');
    assertIncludes(built.html, 'mailto:owner@client.com', 'and so must the html footer');
    assertIncludes(built.text, 'reply', 'and it must tell them they can just reply');
    assertEq(leadId_('A@B.com'), leadId_('a@b.com'), 'lead ids must be case-insensitive');
    return 'mailto + reply route';
  });

  test('content: html/text conversion and sanitising', function () {
    const html = textToHtml_('Line one\nsame paragraph\n\nSecond paragraph');
    assertTrue(html.indexOf('<p') === 0, 'should build paragraphs');
    const text = htmlToText_(html);
    assertIncludes(text, 'Line one');
    assertIncludes(text, 'Second paragraph');
    assertIncludes(htmlToText_(textToHtml_('First line of a body')), 'First line of a body');

    const cleaned = sanitizeHtml_('<p onclick="x()">hi</p><script>bad()</script><a href="javascript:evil()">x</a><iframe src="x"></iframe>');
    assertNotIncludes(cleaned.html, '<script');
    assertNotIncludes(cleaned.html, 'onclick');
    assertNotIncludes(cleaned.html, 'javascript:');
    assertNotIncludes(cleaned.html, '<iframe');
  });

  test('mime: multipart, mailto unsubscribe, encoded subject, plain-text part', function () {
    const raw = buildRawMessage_({
      to: 'lead@example.com',
      fromEmail: 'me@example.com',
      fromName: 'Alex — Sample Windows',
      subject: 'quick — question',
      html: '<p>html version</p>',
      text: 'plain version',
      listUnsub: 'mailto:me@example.com?subject=unsubscribe'
    });
    assertIncludes(raw, 'List-Unsubscribe: <mailto:me@example.com?subject=unsubscribe>');
    // Claiming one-click without an https endpoint is worse than not claiming it:
    // Gmail and other receivers act on this header when they see it.
    assertNotIncludes(raw, 'List-Unsubscribe-Post', 'no one-click claim without an endpoint');
    assertIncludes(raw, 'Content-Type: multipart/alternative');
    assertIncludes(raw, 'Subject: =?UTF-8?B?', 'non-ascii subject must be RFC2047 encoded');
    assertIncludes(raw, 'From: =?UTF-8?B?');
    assertIncludes(raw, 'Content-Transfer-Encoding: base64');

    const plainBlock = raw.split('Content-Type: text/plain; charset="UTF-8"')[1].split('--')[0].split('\r\n\r\n')[1];
    const decoded = Utilities.newBlob(Utilities.base64Decode(plainBlock.replace(/\r\n/g, ''))).getDataAsString();
    assertIncludes(decoded, 'plain version', 'plain-text alternative must decode');
    const htmlBlock = raw.split('Content-Type: text/html; charset="UTF-8"')[1].split('--')[0].split('\r\n\r\n')[1];
    assertIncludes(Utilities.newBlob(Utilities.base64Decode(htmlBlock.replace(/\r\n/g, ''))).getDataAsString(), 'html version');
  });

  test('dsn parsing: hard vs soft bounce', function () {
    const hard = parseDsn_(fakeMessage_('Mail Delivery Subsystem <mailer-daemon@googlemail.com>', 'Delivery Status Notification', [
      'Final-Recipient: rfc822; gone@example.com',
      'Status: 5.1.1',
      'Diagnostic-Code: smtp; 550-5.1.1 The email account that you tried to reach does not exist.'
    ].join('\n')));
    assertEq(hard.email, 'gone@example.com');
    assertEq(hard.type, 'Hard');

    const soft = parseDsn_(fakeMessage_('mailer-daemon@googlemail.com', 'Delivery incomplete', [
      'Final-Recipient: rfc822; busy@example.com',
      'Status: 4.2.2',
      'Diagnostic-Code: smtp; 452 4.2.2 The email account that you tried to reach is over quota.'
    ].join('\n')));
    assertEq(soft.type, 'Soft');

    const unknown = parseDsn_(fakeMessage_('mailer-daemon@googlemail.com', 'Delivery Status Notification',
      'X-Failed-Recipients: nobody@example.com\nDiagnostic-Code: smtp; 550 No such user here'));
    assertEq(unknown.type, 'Hard', 'explicit 550 should be treated as hard');
  });

  test('schedule: gap honoured, weekend-aware, in window, deterministic', function () {
    const lead = { lead_id: 'LTEST0001', email: 'a@b.com' };
    const at = now_().getTime();
    cfgSet_('send_window_start', 8, undefined, true);
    cfgSet_('send_window_end', 17, undefined, true);
    cfgSet_('send_days', 'Mon,Tue,Wed,Thu,Fri', undefined, true);
    for (let step = 1; step <= 7; step++) {
      const when = nextSendTime_(lead, step, step);
      const days = (when.getTime() - at) / 86400000;
      // Gaps are calendar days, so elapsed time can be under `step` (a step due
      // tomorrow at 08:00 is less than 24h away) and over it when a weekend
      // roll-over applies. It must never be earlier than the target day though.
      assertTrue(days >= step - 1.05, 'step ' + step + ' fired too soon (' + days.toFixed(2) + ' days)');
      assertTrue(days <= step + 3.1, 'step ' + step + ' drifted to ' + days.toFixed(2) + ' days');
      assertTrue(fmt_(when, 'yyyy-MM-dd') >= dateOnly_(addDays_(now_(), step)), 'step ' + step + ' landed on an earlier calendar day');
      const hour = Number(fmt_(when, 'H'));
      assertTrue(hour >= 8 && hour < 17, 'step ' + step + ' hour was ' + hour);
      const weekday = fmt_(when, 'EEE');
      assertTrue(['Mon', 'Tue', 'Wed', 'Thu', 'Fri'].indexOf(weekday) !== -1, 'step ' + step + ' landed on ' + weekday);
    }
    assertEq(fmt_(nextSendTime_(lead, 2, 1)), fmt_(nextSendTime_(lead, 2, 1)), 'must be deterministic');
    // Slots are per second, so no two leads share a send timestamp — being in
    // the same minute is fine, sending at the same instant is not.
    const other = { lead_id: 'LTEST0002', email: 'c@d.com' };
    const a = fmt_(nextSendTime_(lead, 2, 1), 'HH:mm:ss');
    const b = fmt_(nextSendTime_(other, 2, 1), 'HH:mm:ss');
    assertTrue(a !== b, 'two leads should not share a send time (' + a + ' vs ' + b + ')');
    cfgSet_('send_window_start', 0, undefined, true);
    cfgSet_('send_window_end', 24, undefined, true);
    cfgSet_('send_days', 'Mon,Tue,Wed,Thu,Fri,Sat,Sun', undefined, true);
  });

  test('warmup ramp grows and caps', function () {
    const savedMode = cfgGet_('warmup_mode');
    const savedStart = cfgGet_('warmup_start_date');
    cfgSet_('warmup_mode', 'ON', undefined, true);
    cfgSet_('warmup_start_date', dateOnly_(), undefined, true);
    const day0 = warmupCap_();
    cfgSet_('warmup_start_date', dateOnly_(addDays_(now_(), -6)), undefined, true);
    const day6 = warmupCap_();
    cfgSet_('warmup_start_date', dateOnly_(addDays_(now_(), -400)), undefined, true);
    const long = warmupCap_();
    assertTrue(day0 < day6 && day6 < long, 'ramp should grow: ' + day0 + ' / ' + day6 + ' / ' + long);
    assertTrue(day0 <= 25, 'first day should be gentle, got ' + day0);
    cfgSet_('warmup_mode', savedMode, undefined, true);
    cfgSet_('warmup_start_date', savedStart, undefined, true);
  });

  test('seed: sequence and campaign content is present and clean', function () {
    configureTestWorkspace();
    const steps = sequenceSteps_(SEED_SEQUENCE_NAME);
    assertEq(steps.length, 7, 'seven steps expected');
    const totalGap = steps.reduce(function (acc, s) { return acc + num_(s.gap_days, 0); }, 0);
    assertEq(totalGap, 14, 'gaps should total the advertised 14 days');
    steps.forEach(function (s) {
      const built = buildMessage_(sampleLead_(), s.subject, s.body, { logId: 'lint' });
      assertTrue(built.lint.blockers.length === 0, 'step ' + s.step + ' blocked: ' + built.lint.blockers.join(' | '));
      assertNotIncludes(built.text, '{{', 'step ' + s.step + ' has an unresolved merge tag');
    });
    const campaigns = campaigns_();
    assertTrue(campaigns.length >= 2, 'sample campaigns should exist');
    return steps.length + ' steps, ' + campaigns.length + ' campaigns';
  });

  // =========================================================================
  // Workbook integration
  // =========================================================================

  test('workbook: setup creates every tab with the right headers', function () {
    setupWorkbook({ withContent: true });
    const ss = __env.state.spreadsheet;
    Object.keys(TABS).forEach(function (key) {
      const name = TABS[key];
      const sheet = ss.getSheetByName(name);
      assertTrue(!!sheet, 'missing tab: ' + name);
      const expected = HEADERS[HEADERS[name] ? name : TABS[key]];
      if (!expected) return;
      const header = sheet.getRange(1, 1, 1, expected.length).getValues()[0];
      assertEq(header.join('|'), expected.join('|'), 'header mismatch in ' + name);
    });
    return Object.keys(TABS).length + ' tabs';
  });

  test('import: aliases, dedupe, invalid and suppressed rows are handled', function () {
    configureTestWorkspace();
    sbAdd_('blocked@example.com', 'Unsubscribe', 'test', '');
    loadImportTab([
      ['Acme Windows', 'Sales@Acme.example.com', 'Dana', 'Toronto', 'Windows & Doors', '416-555-0001', 'A', '2026-01-15'],
      ['Acme Windows duplicate', 'sales@acme.example.com', 'Dana', '', '', '', '', ''],
      ['Beta HVAC', 'info@beta.example.com', 'Sam', 'Toronto', 'HVAC', '416-555-0002', 'B', '2026-02-01'],
      ['Blocked Co', 'blocked@example.com', 'Lee', 'Markham', '', '', '', ''],
      ['Bad Email Co', 'not-an-email', 'X', '', '', '', '', '']
    ]);
    const report = importLeads({ defaultBasis: 'Express', consentEvidence: 'unit test' });
    assertEq(report.read, 5);
    assertEq(report.imported, 2, 'two valid unique rows');
    assertEq(report.duplicates, 1);
    assertEq(report.suppressed, 1);
    assertEq(report.invalid, 1);

    reload();
    const leads = getTab_(TABS.leads).rows;
    assertEq(leads.length, 2);
    const dana = findLeadByEmail_('SALES@acme.example.com');
    assertTrue(!!dana, 'lead lookup should be case-insensitive');
    assertEq(dana.first_name, 'Dana');
    assertEq(dana.consent_basis, 'Express');
    assertEq(dana.status, LEAD_STATUS.new);
    assertTrue(String(dana.lead_id).length > 4, 'lead_id should be assigned');
    return JSON.stringify({ imported: report.imported, dup: report.duplicates, suppressed: report.suppressed, invalid: report.invalid });
  });

  test('enroll: eligible leads get a queued step 1, ineligible are skipped', function () {
    configureTestWorkspace();
    loadImportTab([
      ['Acme Windows', 'sales@acme.example.com', 'Dana', 'Toronto', 'Windows & Doors', '', 'A', '2026-01-15'],
      ['Beta HVAC', 'info@beta.example.com', 'Sam', 'Toronto', 'HVAC', '', 'B', '2026-02-01']
    ]);
    importLeads({ defaultBasis: 'Express', consentEvidence: 'unit test' });
    reload();

    // Park one lead as unsubscribed and one with lapsed consent.
    const beta = findLeadByEmail_('info@beta.example.com');
    updateLead_(beta, { status: LEAD_STATUS.unsubscribed, unsubscribed_at: iso_() });
    const report = enrollLeads_({ sequence: SEED_SEQUENCE_NAME });

    assertEq(report.enrolled, 1, 'only the eligible lead should enroll');
    assertEq(report.skippedStatus, 1, 'the unsubscribed lead should be skipped');
    assertEq(report.sequenceSteps, 7);

    reload();
    const dana = findLeadByEmail_('sales@acme.example.com');
    assertEq(dana.status, LEAD_STATUS.inSequence);
    assertEq(dana.enrolled_sequence, SEED_SEQUENCE_NAME);
    assertEq(dana.current_step, 0);

    const queue = getTab_(TABS.queue).rows;
    assertEq(queue.length, 1, 'exactly one pending message per enrolled lead');
    assertEq(queue[0].step, 1);
    assertEq(queue[0].status, 'Pending');
    assertEq(queue[0].source_type, 'sequence');
    assertIncludes(queue[0].subject, 'your project from a while back');
    return '1 enrolled, 1 skipped';
  });

  test('send: queue is processed once, logged, and the next step scheduled', function () {
    configureTestWorkspace();
    loadImportTab([['Acme Windows', 'sales@acme.example.com', 'Dana', 'Toronto', 'Windows & Doors', '', 'A', '2026-01-15']]);
    importLeads({ defaultBasis: 'Express', consentEvidence: 'unit test' });
    reload();
    enrollLeads_({ sequence: SEED_SEQUENCE_NAME });
    reload();

    const sentBefore = env.state.sent.length;
    const result = processQueueNow({ maxRunSeconds: 30 });
    assertEq(result.sent, 1, 'one message should send: ' + JSON.stringify(result));
    assertEq(env.state.sent.length - sentBefore, 1, 'exactly one Gmail send');
    assertEq(env.state.sent[env.state.sent.length - 1].transport, 'gmail-api', 'should use the Gmail API transport');
    assertIncludes(env.state.sent[env.state.sent.length - 1].raw, 'List-Unsubscribe');

    reload();
    const log = getTab_(TABS.log).rows;
    assertEq(log.length, 1, 'one Send_Log row');
    assertEq(log[0].status, 'Sent');
    assertEq(log[0].email, 'sales@acme.example.com');
    assertEq(log[0].step, 1);
    assertTrue(!isBlank_(log[0].gmail_message_id), 'message id should be recorded');

    const lead = findLeadByEmail_('sales@acme.example.com');
    assertEq(lead.current_step, 1, 'step counter should advance');
    assertEq(lead.messages_sent, 1);
    assertEq(lead.status, LEAD_STATUS.inSequence);
    assertTrue(!isBlank_(lead.last_thread_id), 'thread id should be stored for follow-ups');

    const queue = getTab_(TABS.queue).rows.filter(function (r) { return String(r.status) === 'Pending'; });
    assertEq(queue.length, 1, 'step 2 should now be queued');
    assertEq(queue[0].step, 2);
    assertTrue(parseDate_(queue[0].send_at).getTime() > now_().getTime(), 'step 2 should be scheduled in the future');

    // Idempotency: running again must not resend step 1 or duplicate it.
    const again = processQueueNow({ maxRunSeconds: 30 });
    assertEq(again.sent, 0, 'nothing should be due yet');
    assertEq(env.state.sent.length - sentBefore, 1, 'no extra send');
    reload();
    assertEq(getTab_(TABS.log).rows.filter(function (r) { return num_(r.step, 0) === 1; }).length, 1, 'step 1 must exist exactly once');
    return 'sent step 1, queued step 2 for ' + queue[0].send_at;
  });

  test('caps: the daily cap defers instead of over-sending', function () {
    configureTestWorkspace();
    cfgSet_('daily_cap', 1);
    loadImportTab([
      ['Acme Windows', 'sales@acme.example.com', 'Dana', '', '', '', '', '2026-01-15'],
      ['Beta HVAC', 'info@beta.example.com', 'Sam', '', '', '', '', '2026-02-01'],
      ['Gamma Roofing', 'hello@gamma.example.com', 'Pat', '', '', '', '', '2026-02-01']
    ]);
    importLeads({ defaultBasis: 'Express', consentEvidence: 'unit test' });
    reload();
    enrollLeads_({ sequence: SEED_SEQUENCE_NAME });
    reload();

    const result = processQueueNow({ maxRunSeconds: 30 });
    assertEq(result.sent, 1, 'daily cap of 1 must allow exactly one send');
    assertIncludes(result.stopped, 'Daily cap', 'should report why it stopped');
    assertEq(result.redistributed, 2, 'the two unsent leads should be rescheduled');

    const pending = getTab_(TABS.queue).rows.filter(function (r) { return String(r.status) === 'Pending'; });
    assertEq(pending.length, 3, 'two deferred step 1s plus step 2 for the lead that was sent');
    const unsent = pending.filter(function (p) { return num_(p.step, 0) === 1; });
    assertEq(unsent.length, 2, 'the unsent leads stay on step 1');
    unsent.forEach(function (p) {
      assertTrue(parseDate_(p.send_at).getTime() > now_().getTime(), 'deferred rows must be pushed to the future');
    });
    cfgSet_('daily_cap', 150);
    reload();
  });

  test('suppression: unsubscribe by reply suppresses, cancels the queue and stamps the log', function () {
    configureTestWorkspace();
    loadImportTab([['Acme Windows', 'sales@acme.example.com', 'Dana', '', '', '', '', '2026-01-15']]);
    importLeads({ defaultBasis: 'Express', consentEvidence: 'unit test' });
    reload();
    enrollLeads_({ sequence: SEED_SEQUENCE_NAME });
    reload();
    processQueueNow({ maxRunSeconds: 30 });
    reload();

    // This is the opt-out route in the mailbox model: they hit reply.
    __env.state.threads = [fakeThread_('t-stop', [fakeMessage_('Dana <sales@acme.example.com>', 'Re: your project', 'please unsubscribe')], ['in:inbox'])];
    const report = scanMailbox_({ days: 3 });
    assertEq(report.unsubscribes, 1, 'a reply saying unsubscribe must be honoured: ' + JSON.stringify(report));
    __env.state.threads = [];
    reload();

    const after = findLeadByEmail_('sales@acme.example.com');
    assertEq(after.status, LEAD_STATUS.unsubscribed);
    assertTrue(!isBlank_(after.unsubscribed_at));
    assertTrue(sbIsSuppressed_('sales@acme.example.com'), 'must land on the suppression list');

    const pending = getTab_(TABS.queue).rows.filter(function (r) { return String(r.status) === 'Pending'; });
    assertEq(pending.length, 0, 'all pending messages must be cancelled');
    const log = getTab_(TABS.log).rows[0];
    assertTrue(!isBlank_(log.unsubscribed_at), 'the send that caused it should be stamped');

    // The phone-call case: the operator marks it by hand from the dashboard.
    const manual = uiMarkUnsubscribed('walkin@example.com');
    assertTrue(manual.ok, 'a manual removal must succeed: ' + JSON.stringify(manual.problems));
    reload();
    assertTrue(sbIsSuppressed_('walkin@example.com'), 'a manual removal must suppress too');
    assertTrue(!uiMarkUnsubscribed('not-an-email').ok, 'a bad address must be refused');
    return 'reply honoured, manual removal suppressed';
  });

  test('replies: an inbound reply stops the sequence and alerts', function () {
    configureTestWorkspace();
    loadImportTab([['Beta HVAC', 'info@beta.example.com', 'Sam', '', '', '', '', '2026-02-01']]);
    importLeads({ defaultBasis: 'Express', consentEvidence: 'unit test' });
    reload();
    enrollLeads_({ sequence: SEED_SEQUENCE_NAME });
    reload();

    env.state.threads = [fakeThread_('t-reply-1', [fakeMessage_('Sam <info@beta.example.com>', 'Re: your project', 'QUOTE — let us talk')], ['in:inbox'])];
    const report = scanMailbox_({ days: 3 });

    assertEq(report.replies, 1, 'one reply expected: ' + JSON.stringify(report));
    reload();
    const lead = findLeadByEmail_('info@beta.example.com');
    assertEq(lead.status, LEAD_STATUS.replied);
    assertTrue(!isBlank_(lead.last_reply_at));
    assertEq(getTab_(TABS.queue).rows.filter(function (r) { return String(r.status) === 'Pending'; }).length, 0, 'sequence must stop');
    assertTrue(env.state.sent.some(function (s) { return s.to === 'bifro@agency.example'; }), 'operator should be alerted');
    env.state.threads = [];
    return 'replied, sequence cancelled, operator notified';
  });

  test('replies: an "unsubscribe" reply is treated as an unsubscribe request', function () {
    configureTestWorkspace();
    loadImportTab([['Gamma Roofing', 'hello@gamma.example.com', 'Pat', '', '', '', '', '2026-02-01']]);
    importLeads({ defaultBasis: 'Express', consentEvidence: 'unit test' });
    reload();
    env.state.threads = [fakeThread_('t-unsub-1', [fakeMessage_('Pat <hello@gamma.example.com>', 'Re: your project', 'Please unsubscribe me from this list.')], ['in:inbox'])];
    const report = scanMailbox_({ days: 3 });
    assertEq(report.unsubscribes, 1, 'reply unsubscribe should be detected: ' + JSON.stringify(report));
    reload();
    assertEq(findLeadByEmail_('hello@gamma.example.com').status, LEAD_STATUS.unsubscribed);
    assertTrue(sbIsSuppressed_('hello@gamma.example.com'));
    env.state.threads = [];
  });

  test('opt-out: a mailto one-click unsubscribe with an empty body is honoured', function () {
    configureTestWorkspace();
    loadImportTab([['Eta Interiors', 'sam@eta.example.com', 'Sam', '', '', '', '', '2026-02-01']]);
    importLeads({ defaultBasis: 'Express', consentEvidence: 'unit test' });
    reload();
    enrollLeads_({ sequence: SEED_SEQUENCE_NAME });
    reload();

    const lead = findLeadByEmail_('sam@eta.example.com');
    // This is what actually happens when a recipient clicks their mail client's
    // own Unsubscribe button against our List-Unsubscribe mailto: the client
    // sends it for them, with no body at all. Only the subject carries the lead.
    assertIncludes(unsubUrlFor_(lead), 'mailto:owner@client.com');
    assertIncludes(unsubUrlFor_(lead), encodeURIComponent('unsubscribe ' + lead.lead_id));

    env.state.threads = [fakeThread_('t-mailto-1',
      [fakeMessage_('Sam <sam@eta.example.com>', 'unsubscribe ' + lead.lead_id, '')], ['in:inbox'])];
    const report = scanMailbox_({ days: 3 });
    assertEq(report.unsubscribes, 1, 'a bodiless mailto unsubscribe must be detected: ' + JSON.stringify(report));
    reload();
    assertEq(findLeadByEmail_('sam@eta.example.com').status, LEAD_STATUS.unsubscribed);
    assertTrue(sbIsSuppressed_('sam@eta.example.com'), 'and it must be suppressed immediately');
    assertEq(getTab_(TABS.queue).rows.filter(function (r) { return String(r.status) === 'Pending'; }).length, 0,
      'anything already queued for them must be cancelled');
    env.state.threads = [];
    return 'empty-body mailto opt-out honoured';
  });

  test('bounces: hard bounce suppresses, soft bounce escalates after three', function () {
    configureTestWorkspace();
    loadImportTab([['Delta Doors', 'gone@delta.example.com', 'Kim', '', '', '', '', '2026-02-01']]);
    importLeads({ defaultBasis: 'Express', consentEvidence: 'unit test' });
    reload();

    env.state.threads = [fakeThread_('dsn-1', [fakeMessage_('mailer-daemon@googlemail.com', 'Delivery Status Notification', [
      'Final-Recipient: rfc822; gone@delta.example.com',
      'Status: 5.1.1',
      'Diagnostic-Code: smtp; 550-5.1.1 The email account that you tried to reach does not exist.'
    ].join('\n'))], ['mailer-daemon'])];
    const report = scanMailbox_({ days: 3 });
    assertEq(report.bouncesHard, 1, 'hard bounce should be recorded: ' + JSON.stringify(report));
    reload();
    const lead = findLeadByEmail_('gone@delta.example.com');
    assertEq(lead.status, LEAD_STATUS.bounced);
    assertTrue(sbIsSuppressed_('gone@delta.example.com'));
    assertEq(lead.bounce_type, 'Hard');
    env.state.threads = [];
  });

  test('complaints: a feedback report suppresses the address', function () {
    configureTestWorkspace();
    loadImportTab([['Epsilon Spa', 'hi@epsilon.example.com', 'Jo', '', '', '', '', '2026-02-01']]);
    importLeads({ defaultBasis: 'Express', consentEvidence: 'unit test' });
    reload();

    const arf = 'Content-Type: message/feedback-report\nFeedback-Type: abuse\nOriginal-Rcpt-To: hi@epsilon.example.com\n';
    env.state.threads = [fakeThread_('arf-1', [fakeMessage_('feedback-loop@example.net', 'Spam complaint', arf)], ['feedback-loop'])];
    const report = scanMailbox_({ days: 3 });
    assertEq(report.complaints, 1, 'complaint should be detected: ' + JSON.stringify(report));
    reload();
    assertEq(findLeadByEmail_('hi@epsilon.example.com').status, LEAD_STATUS.complained);
    assertTrue(sbIsSuppressed_('hi@epsilon.example.com'));
    env.state.threads = [];
  });

  test('reputation: complaint rate above the limit pauses automation', function () {
    configureTestWorkspace();
    cfgSet_('auto_pause_complaint_rate', 0.3);
    cfgSet_('auto_pause_min_sends', 20);
    cfgSet_('automation_paused', 'FALSE');
    // 25 sends with one complaint = 4% — well over the 0.3% ceiling.
    const log = getTab_(TABS.log);
    for (let i = 0; i < 25; i++) {
      addRow_(TABS.log, {
        log_id: 'M' + i, sent_at: iso_(), source_type: 'sequence', source_name: 'x', step: 1,
        lead_id: 'L' + i, email: 'l' + i + '@example.com', status: 'Sent'
      });
    }
    for (let i = 0; i < 24; i++) {
      addRow_(TABS.leads, { lead_id: 'L' + i, email: 'l' + i + '@example.com', status: LEAD_STATUS.complete, consent_basis: 'Express' });
    }
    addRow_(TABS.leads, { lead_id: 'L9', email: 'l9@example.com', status: LEAD_STATUS.complained, consent_basis: 'Express', complained_at: iso_() });
    const check = checkReputation_('test');
    assertTrue(check.paused, 'should have paused');
    assertTrue(cfgBool_('automation_paused'), 'config should record the pause');
    assertIncludes(cfgGet_('pause_reason'), 'complaint');

    const gate = sendGate_({ source_type: 'sequence', email: 'someone@example.com', lead_id: 'L1' });
    assertTrue(!gate.ok, 'gate must be closed while paused');
    assertIncludes(gate.reason, 'paused');
    resumeAutomation_();
    return 'paused then resumed';
  });

  test('newsletter: campaign materialises, paces, sends, then closes out', function () {
    configureTestWorkspace();
    cfgSet_('newsletter_min_gap_seconds', 0);
    loadImportTab([
      ['Acme Windows', 'sales@acme.example.com', 'Dana', '', '', '', '', '2026-01-15'],
      ['Beta HVAC', 'info@beta.example.com', 'Sam', '', '', '', '', '2026-02-01'],
      ['Zeta Locks', 'zeta@zeta.example.com', 'Lee', '', '', '', '', '2026-02-01']
    ]);
    importLeads({ defaultBasis: 'Express', consentEvidence: 'unit test' });
    reload();
    sbAdd_('zeta@zeta.example.com', 'Unsubscribe', 'test', '');

    const campaign = findCampaign_('Past Customers — Seasonal Check-in');
    assertTrue(!!campaign, 'seeded campaign should exist');
    const report = sendCampaignNow_(campaign);
    assertEq(report.queued, 2, 'two eligible recipients (one suppressed)');
    assertEq(report.skippedSuppressed, 1);
    assertTrue(report.lintBlockers.length === 0, 'campaign should pass lint: ' + report.lintBlockers.join(' | '));

    const result = processQueueNow({ maxRunSeconds: 60 });
    assertTrue(result.sent >= 2, 'newsletter rows should send: ' + JSON.stringify(result));
    reload();

    const logs = logRows_().filter(function (r) { return key_(r.source_type) === 'newsletter'; });
    assertEq(logs.length, 2, 'two newsletter sends logged');
    logs.forEach(function (r) { assertEq(r.status, 'Sent'); });

    closeFinishedCampaigns_();
    reload();
    const after = findCampaign_('Past Customers — Seasonal Check-in');
    assertTrue(['Queued', 'Sent', 'Active'].indexOf(String(after.status)) !== -1, 'unexpected status ' + after.status);
    return 'queued ' + report.queued + ', sent ' + logs.length;
  });

  test('newsletter: a bi-monthly cadence schedules the next run', function () {
    configureTestWorkspace();
    const campaign = findCampaign_('Past Customers — Seasonal Check-in');
    enableCampaign_(campaign);
    reload();
    const after = findCampaign_('Past Customers — Seasonal Check-in');
    assertTrue(bool_(after.enabled), 'should be enabled');
    const next = parseDate_(after.next_run_at);
    assertTrue(!!next && next.getTime() > now_().getTime(), 'next run should be in the future: ' + after.next_run_at);
    const days = Math.round((next.getTime() - now_().getTime()) / 86400000);
    assertTrue(days >= 14 && days <= 16, 'bi-monthly should be ~15 days out, got ' + days);
    return 'next run in ' + days + ' days';
  });

  test('sent message: nothing in it phones home', function () {
    configureTestWorkspace();
    const lead = { lead_id: 'LTRACK001', email: 'track@example.com', first_name: 'T', consent_basis: 'Express' };
    addRow_(TABS.leads, Object.assign({}, lead, { status: LEAD_STATUS.new }));
    addRow_(TABS.queue, {
      queue_id: 'QTRACK000001', created_at: iso_(), send_at: iso_(), source_type: 'sequence', source_name: 'x',
      step: 1, lead_id: lead.lead_id, email: lead.email,
      subject: 'your project from a while back',
      body: 'Hi {{first_name}}, is this still open? Reply and I will pick it up. See https://sample.example.com/quote',
      status: 'Pending', attempts: 0
    });
    flushAll_();
    const item = getTab_(TABS.queue).rows.find(function (r) { return r.queue_id === 'QTRACK000001'; });
    const sent = deliverQueueItem_(item, normalizeLead_(findLeadById_('LTRACK001')));
    assertTrue(sent.ok, 'send should succeed: ' + sent.error);

    const raw = __env.state.sent[__env.state.sent.length - 1].raw;
    assertNotIncludes(raw, 'action=open', 'there must be no open pixel');
    assertNotIncludes(raw, 'action=click', 'and no click redirect');
    // The body is base64, so decode it the way a mail client would.
    const decoded = lastEmail();
    assertNotIncludes(decoded.html, '<img', 'and no remote image of any kind');
    assertIncludes(decoded.html, 'https://sample.example.com/quote', 'links must go straight to the destination');

    reload();
    const row = getTab_(TABS.log).rows.find(function (r) { return String(r.log_id) === 'QTRACK000001'; });
    assertEq(row.open_count, 0, 'opens are not tracked at all');
    assertEq(row.click_count, 0, 'clicks are not tracked at all');
    assertEq(row.transport, 'gmail-api');

    // The public routes that used to serve tracking and one-click unsubscribes
    // must not exist any more — a client-owned workbook has no public surface.
    const openRoute = doGet({ parameter: { action: 'open', l: lead.lead_id, m: 'QTRACK000001', t: 'x' } });
    assertNotIncludes(openRoute.html, '<img', 'the open route must be gone');
    const clickRoute = doGet({ parameter: { action: 'click', u: 'aHR0cHM6Ly9ldmlsLmV4YW1wbGUuY29t' } });
    assertNotIncludes(clickRoute.html, 'evil.example.com', 'the click redirect must be gone');
    return 'no pixel, no redirect, transport recorded';
  });

  test('compliance: audit and health check run on a configured workspace', function () {
    configureTestWorkspace();
    const audit = complianceAudit();
    assertTrue(audit.attested, 'attestation should be recorded');
    assertTrue(audit.blockers.length === 0, 'no blockers expected: ' + audit.blockers.join(' | '));
    const health = healthCheck_();
    assertTrue(health.checks.length > 5, 'health check should cover the main preconditions');
    const named = health.checks.map(function (c) { return c.label; });
    assertTrue(named.some(function (n) { return /Opt-out route/.test(n); }), 'should name the opt-out route');
    assertEq(engineVersionInfo_({ skipNetwork: true }).running, ENGINE_VERSION, 'the engine version must be reported');
    assertTrue(health.checks.every(function (c) { return typeof c.clientActionable === 'boolean'; }), 'checks must be flagged as client-actionable or not');
    const clientFacing = healthCheck_({ skipNetwork: true }).checks.filter(function (c) { return !c.ok && c.clientActionable; });
    assertTrue(clientFacing.length === 0, 'a ready workspace should have nothing for the client to fix: ' + clientFacing.map(function (c) { return c.label; }).join(', '));
    assertTrue(named.some(function (n) { return /attestation/i.test(n); }), 'should check the attestation');
    return health.checks.filter(function (c) { return c.ok; }).length + '/' + health.checks.length + ' checks pass';
  });

  test('access request: the code handshake verifies and rejects correctly', function () {
    PropertiesService.getScriptProperties().setProperty('role', 'operator');
    cfgSet_('template_file_id', 'TPL1234567890abcdefgh');
    cfgSet_('operator_endpoint', 'https://console.example.com/exec');
    const issued = sendAccessRequest({ clientEmail: 'owner@client.com', company: 'Sample Windows', contactName: 'Alex' });
    assertTrue(!!issued.code && issued.code.indexOf('-') !== -1, 'code should carry the request id: ' + issued.code);

    const good = verifyAccessCode_(issued.code, 'sheet-abc123', 'owner@client.com');
    assertTrue(good.ok, 'valid code should verify: ' + good.error);
    assertEq(good.request.company, 'Sample Windows');

    const again = verifyAccessCode_(issued.code, 'sheet-abc123', 'owner@client.com');
    assertTrue(again.ok, 'the same code should still verify (idempotent)');

    const bad = verifyAccessCode_('RZZZZZZ-WRONG1', 'sheet-abc123', 'x@y.com');
    assertTrue(!bad.ok, 'unknown request must be rejected');
    const wrongSecret = verifyAccessCode_(issued.code.split('-')[0] + '-WRONG1', 'sheet-abc123', 'x@y.com');
    assertTrue(!wrongSecret.ok, 'wrong secret must be rejected');

    PropertiesService.getScriptProperties().deleteProperty('role');
    return 'code ' + issued.code + ' verified';
  });

  test('access: a client copy cannot act as the agency console', function () {
    // Script properties do not survive a copy, so role falls back to client.
    PropertiesService.getScriptProperties().deleteProperty('role');
    assertTrue(!isOperator_(), 'a copy must not be an operator console');
    let threw = false;
    try { sendAccessRequest({ clientEmail: 'x@y.com' }); } catch (e) { threw = true; }
    assertTrue(threw, 'a client copy must not be able to send access requests');

    const res = doPost({ postData: { contents: JSON.stringify({ action: 'verify_code', code: 'RAAAAAA-BBBBBB' }) } });
    const payload = JSON.parse(res.text);
    assertTrue(!payload.ok, 'client copies must not answer the handshake');
  });

  test('compliance footer carries identity, address and unsubscribe', function () {
    configureTestWorkspace();
    const built = buildMessage_({ email: 'x@y.com', lead_id: 'LX1', first_name: 'X' }, 'Subject line', 'Body of the message.', { logId: 'QL1' });
    assertIncludes(built.text, 'Sample Windows and Doors');
    assertIncludes(built.text, '1 Test Street, Toronto, ON M5V 1A1');
    assertIncludes(built.text, 'Unsubscribe');
    assertIncludes(built.text, 'previously contacted');
    assertIncludes(built.html, 'unsubscribe');
  });

  // =========================================================================
  // The client-facing web app (no spreadsheet, no code, ever)
  // =========================================================================

  test('connect: an unconnected workbook offers the dialog, not a dashboard', function () {
    actAs('owner@client.com');
    showSetupDialog_();
    const dialog = __env.state.lastDialog();
    assertTrue(!!dialog, 'the connect dialog should have been opened');
    assertIncludes(dialog.html, 'Connect your sending account');
    assertIncludes(dialog.html, 'connectBtn');
    assertIncludes(dialog.html, STANDARD_ATTESTATION, 'the CASL confirmation must be in the dialog');
    assertIncludes(dialog.html, 'add Bifro as an editor', 'the offer of agency access must be explicit');
    assertIncludes(dialog.html, 'manual step', 'and must be described as something the client does');
    assertIncludes(dialog.html, 'entirely optional', 'and as optional');
    assertIncludes(dialog.html, 'remove it at any time', 'and it must be revocable');
    assertNotIncludes(dialog.html, '<table', 'nothing about leads may appear before connect');

    // Connect refuses without each of the things CASL requires. Order matters:
    // a connect that gets far enough to write details will remember them, so
    // the missing-field cases are checked first, on a fresh workbook.
    assertTrue(!connect({ orgAddress: '' }).ok, 'the mailing address is mandatory');
    assertTrue(!connect({ company: '' }).ok, 'the business name is mandatory');
    const noAttest = connect({ attestation: '' });
    assertTrue(!noAttest.ok, 'attestation is mandatory');
    assertIncludes(noAttest.problems.join(' '), 'consent confirmation');
    assertTrue(!isConnected_(), 'a refused connect must leave the workbook unconnected');
    assertEq(__env.state.created.length, 0, 'nothing may be created: the client already owns this file');
    assertEq(__env.state.triggers.length, 0, 'and nothing may be scheduled');
    return 'dialog offered, nothing changed until it is filled in';
  });

  test('connect: identity, attestation and jobs are set up inside the client workbook', function () {
    actAs('owner@client.com');
    PropertiesService.getScriptProperties().setProperty('operator_email', 'bifro@agency.example');

    const result = connect();
    assertTrue(result.ok, 'connect should succeed: ' + JSON.stringify(result.problems));
    assertEq(result.problems.length, 0, 'no problems expected: ' + result.problems.join(' | '));
    assertEq(__env.state.created.length, 0, 'no spreadsheet is ever created for a client');

    assertEq(cfgGet_('org_name'), 'Sample Windows and Doors');
    assertEq(cfgGet_('org_address'), '123 Main Street, Toronto, ON M5V 1A1');
    assertEq(cfgGet_('from_email'), 'owner@client.com', 'mail can only come from the account that owns the workbook');
    assertEq(cfgGet_('timezone'), 'America/Toronto');
    assertEq(cfgGet_('consent_attested'), 'TRUE', 'the attestation is recorded at connect');
    assertIncludes(cfgGet_('attestation_text'), 'acquired through our own website');
    assertEq(cfgGet_('role'), 'client', 'a client workbook must never be an operator console');
    assertEq(cfgGet_('engine_version'), ENGINE_VERSION, 'the engine version is stamped');
    assertEq(cfgGet_('support_access'), 'Requested', 'the client asked for support access');

    // Sharing is a Drive permission. Nothing may be granted from script, so the
    // editor list must be exactly as the client left it: no entries at all.
    const sheet = __env.state.spreadsheet;
    assertEq(sheet.editors.length, 0, 'no script may ever add itself to a client\'s file');

    const handlers = __env.state.triggers.map(function (t) { return t.getHandlerFunction(); }).sort();
    assertEq(handlers.join(','), 'dailyJob,heartbeat', 'both jobs must run as the client');
    assertTrue(isConnected_(), 'the workbook reports itself connected');

    // Declining support access must be respected just as clearly.
    const declined = connect({ supportAccess: false });
    assertTrue(declined.ok, 'reconnecting must be safe: ' + JSON.stringify(declined.problems));
    assertEq(cfgGet_('support_access'), 'FALSE');
    assertEq(__env.state.spreadsheet.editors.length, 0, 'declining must not share anything');
    return 'connected, ' + handlers.length + ' jobs, engine v' + cfgGet_('engine_version');
  });

  test('support access: manual by design, requested then confirmed by the client', function () {
    actAs('owner@client.com');
    PropertiesService.getScriptProperties().setProperty('operator_email', 'bifro@agency.example');

    const result = connect();
    assertTrue(result.ok, 'connect should succeed: ' + JSON.stringify(result.problems));
    assertEq(__env.state.spreadsheet.editors.length, 0, 'connect must never share the file itself');
    assertEq(cfgGet_('support_access'), 'Requested', 'the client\'s agreement is recorded as a request');
    assertEq(result.supportAccess, 'requested');

    // They must be told the two clicks, in their own terms, and told it is optional.
    const told = result.steps.join(' ');
    assertIncludes(told, 'Share', 'the step must name the button');
    assertIncludes(told, 'bifro@agency.example', 'and the address to paste');
    assertIncludes(told, 'Editor', 'and the role');
    assertIncludes(told, 'Optional', 'and that nothing depends on it');

    // The dashboard nags until it is dealt with, and the nag names the address.
    showDashboardDialog_();
    let dialog = __env.state.lastDialog();
    assertIncludes(dialog.html, 'One optional step left');
    assertIncludes(dialog.html, 'bifro@agency.example');
    assertIncludes(dialog.html, 'data-act="confirmSupport"', 'and must offer a way to say it is done');
    assertIncludes(dialog.html, 'data-act="declineSupport"', 'and a way to say no');

    // Confirming is the client\'s word, and it clears the nag.
    const confirmed = uiSupportAccessGranted();
    assertTrue(confirmed.ok, 'confirmation should save: ' + JSON.stringify(confirmed.problems));
    assertEq(cfgGet_('support_access'), 'Granted');
    assertEq(__env.state.spreadsheet.editors.length, 0, 'and still share nothing from script');
    showDashboardDialog_();
    dialog = __env.state.lastDialog();
    assertNotIncludes(dialog.html, 'One optional step left', 'the nag must go away');

    // Reconnecting must not downgrade a confirmation back to "Requested".
    const again = connect();
    assertTrue(again.ok, 'reconnecting must be safe: ' + JSON.stringify(again.problems));
    assertEq(cfgGet_('support_access'), 'Granted', 'a confirmed share must survive a reconnect');
    return 'requested, nagged, confirmed, never shared by script';
  });

  test('connect: refuses a workbook copied by the wrong account', function () {
    PropertiesService.getScriptProperties().setProperty('operator_email', 'bifro@agency.example');
    PropertiesService.getScriptProperties().setProperty('operator_endpoint', 'https://console.example.com/exec');
    fakeConsole({ code: 'RREMOTE-ABC123', clientEmail: 'owner@client.com' });

    // The code was issued to owner@client.com, but somebody else made the copy:
    // email can only leave the account that owns the workbook, so this is the
    // single most important thing to catch before anything is scheduled.
    actAs('someone@else.test');
    const wrong = connect({ code: 'RREMOTE-ABC123' });
    assertTrue(!wrong.ok, 'a mismatched sending account must be refused');
    assertIncludes(wrong.problems.join(' '), 'owner@client.com', 'the message must name the right account');
    assertTrue(!isConnected_(), 'nothing may be connected');
    assertEq(__env.state.triggers.length, 0, 'and no jobs may be installed');

    // The intended account goes straight through.
    actAs('owner@client.com');
    const right = connect({ code: 'RREMOTE-ABC123' });
    assertTrue(right.ok, 'the intended account must be able to connect: ' + JSON.stringify(right.problems));
    assertEq(cfgGet_('from_email'), 'owner@client.com');
    assertEq(cfgGet_('request_id'), 'RREMOTE');
    return 'wrong account blocked, intended account accepted';
  });

  test('background run: a trigger with no open document still finds the workbook', function () {
    actAs('owner@client.com');
    assertTrue(connect().ok, 'connect should succeed');

    // No document is open inside a time-driven trigger. The container has to
    // come from script properties, which is the documented behaviour this whole
    // architecture leans on.
    asBackgroundRun();
    assertEq(ss_().getId(), 'sheet-abc123', 'the bound workbook must still resolve');
    const out = heartbeat();
    assertTrue(!out.error, 'the heartbeat must run headless: ' + out.error);
    assertTrue(cfgBool_('consent_attested'), 'and must see the same workbook config');
    return 'headless resolution ok';
  });

  test('dashboard: the panel renders and its actions stay local', function () {
    actAs('owner@client.com');
    PropertiesService.getScriptProperties().setProperty('operator_email', 'bifro@agency.example');
    assertTrue(connect().ok, 'connect should succeed');

    showDashboardDialog_();
    const dialog = __env.state.lastDialog();
    assertIncludes(dialog.html, 'Your outreach workspace');
    assertIncludes(dialog.html, 'Run now');
    assertIncludes(dialog.html, 'Pause sending');
    assertIncludes(dialog.html, 'Disconnect');
    assertIncludes(dialog.html, 'Mark someone unsubscribed');
    assertNotIncludes(dialog.html, 'connectBtn', 'a connected workbook must not offer Connect again');

    // Pause / resume, exactly as the buttons do.
    uiPause('client is checking something');
    assertTrue(cfgBool_('automation_paused'));
    assertIncludes(__env.state.lastDialog().html, 'Sending is paused');
    assertTrue(!sendGate_({ source_type: 'sequence', email: 'x@y.com', lead_id: 'L1' }).ok, 'pausing must close the send gate');
    uiResume();
    assertTrue(!cfgBool_('automation_paused'));

    // Details are editable from the panel, and validated.
    const saved = uiSaveDetails({ org_name: 'Renamed Co', daily_cap: '120', send_window_start: '9', send_window_end: '17' });
    assertTrue(saved.ok, 'valid details should save: ' + JSON.stringify(saved.problems));
    assertEq(cfgGet_('org_name'), 'Renamed Co');
    assertEq(cfgGet_('daily_cap'), '120');
    assertTrue(!uiSaveDetails({ send_window_start: '18', send_window_end: '9' }).ok, 'a window that ends before it starts must be rejected');
    assertTrue(!uiSaveDetails({ send_days: 'Someday' }).ok, 'unknown send days must be rejected');

    // Client input is escaped, never trusted as markup.
    uiSaveDetails({ org_name: '<b>bold</b>' });
    showDashboardDialog_();
    assertIncludes(__env.state.lastDialog().html, '&lt;b&gt;bold&lt;/b&gt;');
    assertNotIncludes(__env.state.lastDialog().html, '<b>bold</b>');

    // The consent confirmation can be restored from the panel.
    cfgSet_('consent_attested', 'FALSE');
    showDashboardDialog_();
    assertIncludes(__env.state.lastDialog().html, 'Confirm it now');
    assertTrue(!sendGate_({ source_type: 'sequence', email: 'x@y.com', lead_id: 'L1' }).ok, 'no attestation, no sending');
    uiAttest('');
    assertTrue(cfgBool_('consent_attested'));
    assertIncludes(cfgGet_('attestation_text'), 'CASL');

    // "Run now" processes the queue without throwing.
    const run = uiRun({});
    assertTrue(run.ok, 'a manual run must not fail: ' + JSON.stringify(run.problems));
    assertTrue(!!uiClearError().ok);
    return 'panel, pause/resume, details, attest, run';
  });

  test('disconnect: jobs removed, sending off, workbook and data untouched', function () {
    actAs('owner@client.com');
    PropertiesService.getScriptProperties().setProperty('operator_email', 'bifro@agency.example');
    assertTrue(connect().ok, 'connect should succeed');

    const off = uiDisconnect('client pressed disconnect');
    assertTrue(off.ok, 'disconnect should succeed: ' + JSON.stringify(off.problems || off));
    assertEq(__env.state.triggers.length, 0, 'the client jobs must be removed');
    assertTrue(!isConnected_(), 'the workbook is no longer connected');
    assertTrue(!sendGate_({ source_type: 'sequence', email: 'x@y.com', lead_id: 'L1' }).ok, 'nothing may send after a disconnect');

    const sheet = __env.state.spreadsheet;
    assertTrue(!!sheet, 'their workbook stays exactly where it is');
    assertTrue(!!sheet.getSheetByName(TABS.leads), 'and keeps its data');
    assertTrue(!!sheet.getSheetByName(TABS.log), 'including the history');

    showSetupDialog_();
    const dialog = __env.state.lastDialog();
    assertIncludes(dialog.html, 'Connect your sending account', 'they are offered connect again');
    assertIncludes(dialog.html, 'Reconnecting is safe');

    // Reconnecting must not demand a fresh code: request_id is only ever written
    // after a code checked out, so this workbook has already proved which
    // account it belongs to. (The connect above ran without one, so stand in for
    // the value a verified code would have left behind.)
    cfgSet_('request_id', 'RREMOTE');
    setRequireAccessCode_(true);
    const again = connect({ code: '' });
    assertTrue(again.ok, 'a previously verified workbook must reconnect without a new code: ' + JSON.stringify(again.problems));
    assertTrue(isConnected_());
    setRequireAccessCode_(false);
    return 'jobs removed, data intact, reconnected';
  });

  test('access: operator privileges follow the account, not the project', function () {
    const props = PropertiesService.getScriptProperties();
    props.setProperty('role', 'operator');
    props.setProperty('operator_email', 'bifro@agency.example');

    __env.state.actAs('bifro@agency.example', { effective: 'bifro@agency.example' });
    resetCache_();
    assertTrue(isOperator_(), 'the agency account is the operator');

    // Same project, same properties — a different account must get nothing.
    __env.state.actAs('someone@else.test', { effective: 'someone@else.test' });
    resetCache_();
    assertTrue(!isOperator_(), 'another account sharing the deployment is not the operator');
    let refused = false;
    try { sendAccessRequest({ clientEmail: 'x@y.com' }); } catch (e) { refused = true; }
    assertTrue(refused, 'a non-operator must not be able to issue access codes');
    const ack = doPost({ postData: { contents: JSON.stringify({ action: 'connected', request_id: 'R1', sheet_id: 'sheet-abc123' }) } });
    assertTrue(!JSON.parse(ack.text).ok, 'and must not be able to write the console\'s request log');
    return 'operator gated per account';
  });

  test('access: with codes required, a workbook cannot be connected without one', function () {
    actAs('walkin@example.com');
    setRequireAccessCode_(true);

    const none = connect({ code: '' });
    assertTrue(!none.ok, 'a code must be required once the agency has issued any');
    assertIncludes(none.problems.join(' '), 'access code');

    const wrong = connect({ code: 'RAAAAAA-BBBBBB' });
    assertTrue(!wrong.ok, 'an unknown code must be refused');
    assertTrue(!isConnected_(), 'nothing may be connected without a valid code');
    assertEq(__env.state.triggers.length, 0, 'and no jobs may be scheduled');

    // The console is a different project: the code is verified over HTTP.
    setRequireAccessCode_(false);
    PropertiesService.getScriptProperties().setProperty('operator_endpoint', 'https://console.example.com/exec');
    __env.state.fetchHandler = function (url, params) {
      const payload = JSON.parse(params.payload);
      if (payload.action === 'verify_code' && payload.code === 'RREMOTE-ABC123') {
        return { getContentText: function () { return JSON.stringify({ ok: true, request: { request_id: 'RREMOTE', company: 'Remote Co', client_email: 'walkin@example.com' } }); } };
      }
      return { getContentText: function () { return JSON.stringify({ ok: false, error: 'That code is not recognised' }); } };
    };
    const remote = verifyAccessCodeAnywhere_('RREMOTE-ABC123', '', 'walkin@example.com');
    assertTrue(remote.ok, 'a code held by the console must verify: ' + remote.reason);
    assertEq(remote.verifiedBy, 'console');
    const remoteBad = verifyAccessCodeAnywhere_('RNOTREAL-ABC123', '', 'walkin@example.com');
    assertTrue(!remoteBad.ok, 'a code the console rejects must fail');

    setRequireAccessCode_(true);
    const accepted = connect({ code: 'RREMOTE-ABC123' });
    assertTrue(accepted.ok, 'a verified code lets connect through: ' + JSON.stringify(accepted.problems));
    assertEq(cfgGet_('request_id'), 'RREMOTE');
    return 'no code, no connect; console-verified code works';
  });

  test('access request: emails a copy link and a code, and shares nothing itself', function () {
    const props = PropertiesService.getScriptProperties();
    props.setProperty('role', 'operator');
    props.setProperty('operator_email', 'bifro@agency.example');
    actAs('bifro@agency.example');
    configureTestWorkspace();
    cfgSet_('template_file_id', 'TPL1234567890abcdefgh');
    cfgSet_('operator_endpoint', 'https://console.example.com/exec');

    const issued = sendAccessRequest({ clientEmail: 'owner@client.com', company: 'Sample Windows', contactName: 'Alex' });
    assertTrue(issued.sent, 'the request email should be sent');
    assertIncludes(issued.copyUrl, '/copy', 'the link must open Google\'s own copy dialog');
    assertTrue(requireAccessCode_(), 'issuing a code turns the requirement on');

    const email = lastEmail();
    assertIncludes(email.html, 'Make my copy');
    assertIncludes(email.html, escapeHtml_(issued.copyUrl), 'the href must be HTML-escaped');
    assertIncludes(email.text, issued.copyUrl, 'and the plain-text part must carry the exact link');
    assertIncludes(email.text, 'ACCESS CODE: ' + issued.code);
    assertIncludes(email.text, 'the workbook becomes yours', 'ownership has to be stated plainly');
    assertIncludes(email.text, 'reply and we will share it', 'a sharing fallback must be offered');
    assertIncludes(email.text, 'Disconnect');
    // Nothing to install and nothing to type into a sheet.
    assertNotIncludes(email.text, 'paste this into');
    assertNotIncludes(email.text, 'your password');

    // Sharing is the agency's one click in Drive, precisely so that no client is
    // ever asked for a Drive-wide permission.
    assertIncludes(templateShareInstructions_(), 'Drive');
    return 'copy link + code, sharing left to the agency';
  });

  test('menu: a client sees connect first, and no agency tools', function () {
    PropertiesService.getScriptProperties().setProperty('operator_email', 'bifro@agency.example');
    actAs('owner@client.com');

    const labelsOf = function (menu) {
      return menu.items.filter(function (i) { return !!i.label; }).map(function (i) { return i.label; });
    };
    const lastMenu = function () { return __env.state.menus[__env.state.menus.length - 1]; };

    onOpen();
    let labels = labelsOf(lastMenu());
    assertEq(labels[0], '1. Connect my account', 'connect must be the first thing they see');
    assertTrue(labels.indexOf('Mark someone unsubscribed') !== -1, 'the phone-call case must be reachable');
    assertNotIncludes(JSON.stringify(lastMenu().items), 'Send an access request', 'agency tools must not be offered to a client');

    assertTrue(connect().ok, 'connect should succeed');
    onOpen();
    labels = labelsOf(lastMenu());
    assertEq(labels[0], 'Open my dashboard', 'once connected the first item is the dashboard');
    assertNotIncludes(JSON.stringify(lastMenu().items), 'Send an access request');

    // Same code, same workbook — the console account gets the agency submenu.
    PropertiesService.getScriptProperties().setProperty('role', 'operator');
    actAs('bifro@agency.example');
    onOpen();
    assertIncludes(JSON.stringify(lastMenu().items), 'Send an access request', 'the console account gets the agency menu');
    assertIncludes(JSON.stringify(lastMenu().items), 'Set the template + console URL');
    return 'client menu, then console menu';
  });

  test('public routes: a client workbook exposes nothing but liveness and its version', function () {
    actAs('owner@client.com');
    assertTrue(connect().ok, 'connect should succeed');

    const ping = JSON.parse(doGet({ parameter: { action: 'ping' } }).text);
    assertTrue(ping.ok, 'ping must answer');
    assertEq(ping.version, ENGINE_VERSION);
    assertNotIncludes(JSON.stringify(ping), 'owner@client.com', 'a public route must not name the client');
    assertNotIncludes(JSON.stringify(ping), '123 Main Street', 'nor their mailing address');

    const manifest = JSON.parse(doGet({ parameter: { action: 'version' } }).text);
    assertEq(manifest.version, ENGINE_VERSION, 'the manifest drives the drift check');

    const page = doGet({ parameter: { action: 'ui' } });
    assertIncludes(page.html, 'private outreach workspace', 'there is no dashboard to reach anonymously');
    assertNotIncludes(page.html, 'Sample Windows', 'and no dashboard is reachable anonymously');
    assertNotIncludes(page.html, '123 Main Street', 'no client identity on a public page');
    return 'liveness + version only';
  });

  test('newsletter: small audience stays in the mailbox, large one routes to the provider', function () {
    configureTestWorkspace();
    cfgSet_('newsletter_min_gap_seconds', 0);
    loadImportTab([
      ['Acme Windows', 'sales@acme.example.com', 'Dana', '', '', '', '', '2026-01-15'],
      ['Beta HVAC', 'info@beta.example.com', 'Sam', '', '', '', '', '2026-02-01'],
      ['Gamma Roofing', 'hello@gamma.example.com', 'Pat', '', '', '', '', '2026-02-01']
    ]);
    importLeads({ defaultBasis: 'Express', consentEvidence: 'unit test' });
    reload();

    const campaign = findCampaign_('Past Customers — Seasonal Check-in');
    const small = sendCampaignNow_(campaign);
    assertEq(small.queued, 3, 'three recipients should queue');
    const item = getTab_(TABS.queue).rows.filter(function (r) { return key_(r.source_type) === 'newsletter'; })[0];
    assertEq(deliveryRouteFor_(item), 'mailbox', 'with no provider configured everything stays in the mailbox');

    // Now a provider, with the threshold below the audience size.
    cfgSet_('newsletter_provider', 'brevo');
    cfgSet_('newsletter_provider_key', 'test-key');
    cfgSet_('newsletter_provider_threshold', 2);
    const requests = [];
    __env.state.fetchHandler = function (url, params) {
      requests.push({ url: url, params: params });
      return {
        getResponseCode: function () { return 201; },
        getContentText: function () { return JSON.stringify({ messageId: 'brevo-1' }); }
      };
    };
    assertEq(deliveryRouteFor_(item), 'provider', 'above the threshold it must go to the provider');

    const result = processQueueNow({ maxRunSeconds: 30 });
    assertTrue(result.sent >= 3, 'the campaign should send through the provider: ' + JSON.stringify(result));
    assertEq(requests.length, 3, 'one API call per recipient');
    assertEq(__env.state.sent.length, 0, 'nothing may go near the mailbox');

    const payload = JSON.parse(requests[0].params.payload);
    assertIncludes(payload.htmlContent, '1 Test Street, Toronto, ON M5V 1A1', 'the CASL address must survive the provider route');
    assertIncludes(payload.htmlContent, 'mailto:owner@client.com', 'and so must the opt-out route');
    assertEq(payload.headers['List-Unsubscribe'].indexOf('mailto:'), 1, 'the header carries the mailto in angle brackets');
    assertTrue(payload.headers['List-Unsubscribe-Post'] === undefined,
      'no one-click claim: RFC 8058 needs an https target and there is no public endpoint');

    reload();
    const log = logRows_().filter(function (r) { return key_(r.source_type) === 'newsletter'; })[0];
    assertEq(log.transport, 'provider:brevo', 'the route must be recorded per message');
    return 'mailbox below the threshold, provider above it';
  });

  // =========================================================================
  // Promises made to the client, guarded mechanically
  // =========================================================================

  test('manifest: the client is asked for the narrowest scopes that work', function () {
    const scopes = (__manifest.oauthScopes || []).map(function (s) { return String(s); });
    assertTrue(scopes.length > 0, 'a manifest must declare its scopes');
    scopes.forEach(function (s) {
      assertNotIncludes(s, '/auth/drive', 'no Drive scope: sharing the template is the agency\'s click, not a client permission');
      assertNotIncludes(s, 'gmail.modify', 'nothing here modifies mail; send + read is the whole ask');
      assertNotIncludes(s, 'gmail.metadata', 'not needed');
      assertNotIncludes(s, '/auth/calendar', 'not needed');
      assertNotIncludes(s, '/auth/contacts', 'not needed');
    });
    assertIncludes(scopes.join(' '), 'spreadsheets.currentonly', 'the workbook scope must be limited to this file');
    assertNotIncludes(scopes.join(' '), '/auth/spreadsheets ', 'and not every spreadsheet the account can see');
    assertIncludes(scopes.join(' '), 'gmail.send');
    assertIncludes(scopes.join(' '), 'gmail.readonly');
    return scopes.length + ' scopes, none of them Drive';
  });

  test('sources: no file reaches for Drive, another workbook, or a public page', function () {
    const offending = [];
    (__sources || []).forEach(function (file) {
      const code = file.text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
      // Support access is a manual share by the client, so no source may grant
      // it — not just "no DriveApp": no sharing call of any kind.
      if (/\bDriveApp\b|\.addEditor\(|\.addEditors\(|\.addViewer\(|\.addViewers\(|setShareableByEditors/.test(code)) {
        offending.push(file.name + ': touches Drive sharing');
      }
      if (/SpreadsheetApp\.openById/.test(code) && file.name !== '01_Util.gs') {
        offending.push(file.name + ': opens a spreadsheet by id');
      }
      if (/MailApp\.sendEmail|ScriptApp\.getService\(\)\.getUrl\(\)/.test(code)) {
        offending.push(file.name + ': unexpected send/url call');
      }
      // There is no https unsubscribe endpoint by design, so nothing may ever
      // emit a one-click header (RFC 8058 would be a false claim with a mailto).
      // Only an actual header assignment counts, not a test asserting its absence.
      if (/['"]List-Unsubscribe-Post['"]\s*:/.test(code)) {
        offending.push(file.name + ': emits a one-click header with no endpoint');
      }
    });
    assertEq(offending.join(' | '), '', 'unexpected capability: ' + offending.join(' | '));
    return (__sources || []).length + ' files checked';
  });

  test('self-tests bundled in the workbook run', function () {
    const summary = runSelfTests();
    assertTrue(summary.failed === 0, 'bundled self tests failed: ' + JSON.stringify(summary.failures));
    return summary.passed + '/' + summary.total + ' passed';
  });

  return collecting ? TEST_NAMES.slice() : results;
}

// ---------------------------------------------------------------------------
// Fake Gmail objects
// ---------------------------------------------------------------------------

function fakeMessage_(from, subject, body) {
  return {
    getFrom: function () { return from; },
    getSubject: function () { return subject; },
    getPlainBody: function () { return body; },
    getRawContent: function () { return body; },
    getDate: function () { return new Date(); }
  };
}

function fakeThread_(id, messages, tags) {
  return {
    getId: function () { return id; },
    getMessages: function () { return messages; },
    tags: tags || []
  };
}
