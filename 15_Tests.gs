/**
 * Bifro Outreach OS — Tests.gs
 * Self-tests that run inside Apps Script (no Gmail sends, no external calls).
 * Also mirrored by the Node harness in /tests for CI-style checking.
 *
 * Run from the editor:  runSelfTests()
 */

function runSelfTests() {
  const results = [];
  const t = function (name, fn) {
    try {
      const detail = fn();
      results.push({ name: name, ok: true, detail: detail === undefined ? '' : String(detail) });
    } catch (e) {
      results.push({ name: name, ok: false, detail: (e && e.message) || String(e) });
    }
  };
  const assert = function (cond, msg) { if (!cond) throw new Error(msg || 'assertion failed'); };
  const assertEqual = function (a, b, msg) { if (String(a) !== String(b)) throw new Error((msg || 'expected equal') + ': ' + a + ' !== ' + b); };

  // The lint tests need a minimal business identity, or the CASL rules will
  // (correctly) block every message. Restored at the end.
  const savedName = cfgGet_('org_name');
  const savedAddress = cfgGet_('org_address');
  if (isBlank_(savedName)) cfgSet_('org_name', 'Sample Windows and Doors', undefined, true);
  if (isBlank_(savedAddress)) cfgSet_('org_address', '1 Test Street, Toronto, ON M5V 1A1', undefined, true);

  // --- merge tags ---------------------------------------------------------
  t('merge tags: basic substitution', function () {
    const out = renderTemplate_('Hi {{first_name}} at {{company}}', { first_name: 'Alex', company: 'Sample Co' });
    assertEqual(out, 'Hi Alex at Sample Co');
  });
  t('merge tags: fallback for empty value', function () {
    assertEqual(renderTemplate_('Hi {{first_name|there}}', { first_name: '' }), 'Hi there');
  });
  t('merge tags: unknown tag with fallback', function () {
    assertEqual(renderTemplate_('{{nope|safe}}', {}), 'safe');
  });
  t('merge tags: no unresolved braces survive', function () {
    const out = renderTemplate_('{{a}} {{b|c}} {{d}}', { a: '1' });
    assert(out.indexOf('{{') === -1, 'leftover placeholder: ' + out);
  });

  // --- consent ------------------------------------------------------------
  t('consent: express never expires', function () {
    assert(consentExpiryDate_('Express', now_()) === null);
  });
  t('consent: inquiry expires in 6 months', function () {
    const expiry = consentExpiryDate_('Implied-BRR-Inquiry', now_());
    const days = Math.round((expiry.getTime() - now_().getTime()) / 86400000);
    assert(days >= 180 && days <= 185, 'unexpected window: ' + days);
  });
  t('consent: expired lead is blocked', function () {
    const lead = { email: 'a@b.com', consent_basis: 'Implied-BRR-Inquiry', consent_date: iso_(addMonths_(now_(), -8)), status: LEAD_STATUS.new };
    assert(!assertSendable_(lead).ok, 'should have been blocked');
  });
  t('consent: fresh lead is allowed', function () {
    const lead = { email: 'a@b.com', consent_basis: 'Express', consent_date: iso_(), status: LEAD_STATUS.new };
    assert(assertSendable_(lead).ok, assertSendable_(lead).reason);
  });
  t('consent: dead status is blocked', function () {
    const lead = { email: 'a@b.com', consent_basis: 'Express', consent_date: iso_(), status: LEAD_STATUS.unsubscribed };
    assert(!assertSendable_(lead).ok);
  });

  // --- lint --------------------------------------------------------------
  t('lint: clean message passes', function () {
    const lint = lintContent_({
      subject: 'your project from a while back',
      html: '<p>Hi Alex, your quote is still open.</p><p><a href="https://x.test/u?unsubscribe=1">Unsubscribe</a></p>' + 'word '.repeat(40),
      text: 'Hi Alex, your quote is still open. Unsubscribe: https://x.test/u ' + 'word '.repeat(40),
      reasonLine: true
    });
    assert(!lint.blockers.length, 'unexpected blockers: ' + lint.blockers.join(', '));
  });
  t('lint: missing unsubscribe is a blocker', function () {
    const lint = lintContent_({ subject: 'hi', html: '<p>hello</p>', text: 'hello' });
    assert(lint.blockers.some(function (b) { return /unsubscribe/i.test(b); }), 'should require unsubscribe');
  });
  t('lint: spam phrasing is caught', function () {
    const lint = lintContent_({
      subject: 'ACT NOW',
      html: '<p>act now, click here, limited time, risk free</p>',
      text: 'act now click here limited time risk free buy now order now Unsubscribe: x' + ' word'.repeat(40)
    });
    assert(lint.blockers.length > 0, 'should flag spam phrasing');
    assert(lint.score < 70, 'score should drop: ' + lint.score);
  });
  t('lint: shortener is a blocker', function () {
    const lint = lintContent_({ subject: 'hi', html: '<a href="https://bit.ly/x">link</a> Unsubscribe', text: 'https://bit.ly/x Unsubscribe' + ' word'.repeat(40) });
    assert(lint.blockers.some(function (b) { return /shortener/i.test(b); }));
  });
  t('lint: oversized html is a blocker', function () {
    const lint = lintContent_({ subject: 'hi', html: '<p>' + 'x'.repeat(110000) + '</p>Unsubscribe', text: 'Unsubscribe' + ' word'.repeat(40) });
    assert(lint.blockers.some(function (b) { return /102KB|clips/i.test(b); }), lint.blockers.join(','));
  });

  // --- scheduling ---------------------------------------------------------
  t('schedule: gap days are respected', function () {
    const lead = { lead_id: 'LTEST1', email: 'a@b.com' };
    const when = nextSendTime_(lead, 3, 2);
    const days = (when.getTime() - now_().getTime()) / 86400000;
    // Calendar-day gap: at least 3 days out, and up to a weekend roll-over later.
    assert(days >= 1.95 && days <= 6.1, 'expected ~3 days, got ' + days.toFixed(2));
    assert(fmt_(when, 'yyyy-MM-dd') >= dateOnly_(addDays_(now_(), 3)), 'landed on an earlier day than the gap allows');
    const hour = Number(fmt_(when, 'H'));
    assert(hour >= cfgNum_('send_window_start', 8) && hour < cfgNum_('send_window_end', 17), 'outside the send window: ' + hour);
  });
  t('schedule: lands inside the configured window', function () {
    const lead = { lead_id: 'LTEST2', email: 'a@b.com' };
    for (let step = 1; step <= 7; step++) {
      const when = nextSendTime_(lead, step, step);
      const hour = Number(Utilities.formatDate(when, tz_(), 'H'));
      assert(hour >= cfgNum_('send_window_start', 8) && hour < cfgNum_('send_window_end', 17), 'step ' + step + ' hour ' + hour);
    }
  });
  t('schedule: deterministic per lead and step', function () {
    const lead = { lead_id: 'LTEST3', email: 'a@b.com' };
    assertEqual(fmt_(nextSendTime_(lead, 2, 1)), fmt_(nextSendTime_(lead, 2, 1)));
  });

  // --- opt-out route ------------------------------------------------------
  t('opt-out: the route is a mailto to the sending mailbox', function () {
    const url = unsubUrlFor_({ lead_id: 'LAB12', email: 'Someone@Example.com' });
    assert(url.indexOf('mailto:') === 0, 'the opt-out route must be mailto: ' + url);
    assert(url.indexOf('unsubscribe') !== -1, 'the subject must say unsubscribe');
  });
  t('opt-out: it appears in the html, the text and the header', function () {
    const built = buildMessage_({ email: 'a@b.com', lead_id: 'L1', first_name: 'A' }, 's', 'Body text', { logId: 'Q1' });
    assert(/mailto:/i.test(built.html), 'no mailto in the html footer');
    assert(/mailto:/i.test(built.text), 'no mailto in the plain-text footer');
    const raw = buildRawMessage_({
      to: 'a@b.com', fromEmail: 'me@x.com', subject: 's', html: built.html, text: built.text,
      listUnsub: unsubUrlFor_({ lead_id: 'L1', email: 'a@b.com' })
    });
    assert(raw.indexOf('List-Unsubscribe: <mailto:') !== -1, 'the header must carry the mailto');
    assert(raw.indexOf('List-Unsubscribe-Post') === -1, 'a one-click claim would be a lie without an endpoint');
  });
  t('opt-out: ids are stable and case-insensitive', function () {
    assertEqual(leadId_('A@B.com'), leadId_('a@b.com'));
  });

  // --- segmentation ------------------------------------------------------
  t('segments: equality and boolean AND', function () {
    const lead = { city: 'Toronto', priority: 'A', messages_sent: 2 };
    assert(segmentMatch_(lead, 'city=Toronto AND priority=A'));
    assert(!segmentMatch_(lead, 'city=Ottawa AND priority=A'));
    assert(segmentMatch_(lead, 'city~=ront'));
    assert(segmentMatch_(lead, 'messages_sent>1'));
    assert(segmentMatch_(lead, 'city!=Ottawa'));
  });

  // --- content -----------------------------------------------------------
  t('content: text becomes html and back', function () {
    const html = textToHtml_('Line one\nsame paragraph\n\nNew paragraph');
    assert(html.indexOf('<p') === 0, 'should start with a paragraph');
    const text = htmlToText_(html);
    assert(text.indexOf('Line one') === 0 && text.indexOf('New paragraph') !== -1, text);
  });
  t('content: sanitizer removes scripts and handlers', function () {
    const cleaned = sanitizeHtml_('<p onclick="x()">hi</p><script>bad()</script><a href="javascript:evil()">x</a>');
    assert(cleaned.html.indexOf('script') === -1, 'script survived');
    assert(cleaned.html.indexOf('onclick') === -1, 'handler survived');
    assert(cleaned.html.indexOf('javascript:') === -1, 'javascript: url survived');
  });
  t('content: compliance footer is appended', function () {
    const built = buildMessage_({ email: 'a@b.com', lead_id: 'L1', first_name: 'A' }, 'subj', 'Body text here', { logId: 'Q1' });
    assert(/unsubscribe/i.test(built.html), 'no unsubscribe in html');
    assert(/unsubscribe/i.test(built.text), 'no unsubscribe in text');
  });

  // --- MIME --------------------------------------------------------------
  t('mime: multipart alternative with a mailto unsubscribe header', function () {
    const raw = buildRawMessage_({
      to: 'lead@example.com', fromEmail: 'me@example.com', fromName: 'Me',
      subject: 'Hello — with an em dash', html: '<p>hi</p>', text: 'hi',
      listUnsub: 'mailto:me@example.com?subject=unsubscribe'
    });
    assert(raw.indexOf('List-Unsubscribe: <mailto:me@example.com?subject=unsubscribe>') !== -1, 'missing List-Unsubscribe');
    assert(raw.indexOf('multipart/alternative') !== -1, 'not multipart');
    assert(raw.indexOf('Subject: =?UTF-8?B?') !== -1, 'non-ascii subject should be encoded');
    assert(raw.indexOf('Content-Transfer-Encoding: base64') !== -1, 'parts should be base64');
  });
  t('mime: gets a plain-text part', function () {
    const raw = buildRawMessage_({ to: 'a@b.com', fromEmail: 'c@d.com', subject: 's', html: '<p>x</p>', text: 'plain version' });
    const encoded = raw.split('Content-Type: text/plain; charset="UTF-8"')[1].split('--')[0].split('\r\n\r\n')[1];
    const decoded = Utilities.newBlob(Utilities.base64Decode(encoded.replace(/\r\n/g, ''))).getDataAsString();
    assert(decoded.indexOf('plain version') !== -1, 'plain part missing: ' + decoded);
  });

  // --- caps (read-only checks) -------------------------------------------
  t('caps: warmup ramp starts low and grows', function () {
    const savedStart = cfgGet_('warmup_start_date');
    const savedMode = cfgGet_('warmup_mode');
    cfgSet_('warmup_mode', 'ON', undefined, true);
    cfgSet_('warmup_start_date', dateOnly_(), undefined, true);
    const day0 = warmupCap_();
    cfgSet_('warmup_start_date', dateOnly_(addDays_(now_(), -5)), undefined, true);
    const day5 = warmupCap_();
    cfgSet_('warmup_mode', savedMode, undefined, true);
    cfgSet_('warmup_start_date', savedStart, undefined, true);
    assert(day0 < day5, 'ramp should grow: ' + day0 + ' then ' + day5);
  });
  t('caps: window honours weekdays and hours', function () {
    assert(typeof windowOpenNow_() === 'boolean');
  });

  // --- guide -------------------------------------------------------------
  t('guide: content is present', function () {
    assert(GUIDE_LINES.length > 40, 'guide looks empty');
  });
  t('guide: explains the copy step and the menu, not a deployment', function () {
    const flat = GUIDE_LINES.map(function (r) { return String(r[0] || ''); }).join('\n');
    assert(flat.indexOf('Make my copy') !== -1, 'the copy step must be documented');
    assert(flat.indexOf('Connect my account') !== -1, 'and the connect step');
    assert(flat.indexOf('CLIENT PAGE') === -1, 'the two-deployment model must be gone from the guide');
    assert(flat.indexOf('Execute as: User accessing the web app') === -1, 'and so must the web app settings');
    assert(flat.indexOf('automation_paused') === -1, 'no config keys in the client guide');
  });
  /**
   * The guide is stored as pre-wrapped lines, so assertions run against a
   * whitespace-flattened copy: rewrapping prose must not break the test, and a
   * phrase that spans a line break must still be found.
   */
  function guideText_() {
    return GUIDE_LINES.map(function (r) { return String(r[0] || ''); }).join(' ').replace(/\s+/g, ' ');
  }

  t('guide: sharing the workbook is described as the client\'s own manual act', function () {
    const flat = guideText_();
    assert(/Share button/i.test(flat), 'the guide must name the Share button');
    assert(/optional/i.test(flat), 'and say it is optional');
    assert(/no Drive permission/i.test(flat), 'and why nothing shares it for them');
    assert(/manual/i.test(flat), 'and that it is manual');
  });

  t('guide: tells the operator how to ship a fix to an existing client', function () {
    const flat = guideText_();
    assert(/patch the engine/i.test(flat), 'the update path must be documented');
    assert(/engine_version|drift/i.test(flat), 'and the drift stamp');
  });

  // --- bound workbook + public surface ----------------------------------
  t('bound: the script always knows which workbook it belongs to', function () {
    const id = workspaceSheetId_();
    assert(!!id, 'a bound script must always resolve its container');
    assertEqual(ss_().getId(), id, 'and ss_() must return that container');
  });
  t('public page: an anonymous route names nobody', function () {
    const previous = cfgGet_('org_name');
    cfgSet_('org_name', 'IDENTITYMARKERCO', undefined, true);
    const html = page_('Nothing to see here', '<p>Nothing here.</p>');
    cfgSet_('org_name', previous, undefined, true);
    assert(html.indexOf('<!doctype html>') !== -1, 'a document is expected');
    assert(html.indexOf(APP_NAME) !== -1, 'branded shell expected');
    assert(html.indexOf('IDENTITYMARKERCO') === -1, 'a public page must not name the business');
  });
  t('public routes: only liveness and the version manifest answer', function () {
    // TextOutput exposes getContent(); HtmlOutput exposes getContent() too, but
    // the Node harness stubs hand back plain objects, so cover both shapes.
    const textOf = function (out) {
      if (!out) return '';
      if (typeof out.getContent === 'function') return String(out.getContent());
      return String(out.html || out.text || '');
    };
    const ping = JSON.parse(textOf(doGet({ parameter: { action: 'ping' } })));
    assert(ping.ok === true, 'ping must answer');
    assertEqual(ping.version, APP_VERSION);
    const manifest = JSON.parse(textOf(doGet({ parameter: { action: 'version' } })));
    assertEqual(manifest.version, ENGINE_VERSION, 'the version manifest drives the drift check');
    const gone = doGet({ parameter: { action: 'unsubscribe', l: 'LSELF01', e: 'self@example.com' } });
    assert(textOf(gone).indexOf('private outreach workspace') !== -1, 'there is no unsubscribe endpoint any more');
  });
  t('access: operator privileges need both the flag and the account', function () {
    const flag = key_(props_().getProperty(PROPS.role) || '') === 'operator';
    const operator = operatorEmail_();
    const me = currentUserEmail_();
    const expected = flag && (!operator || !me || key_(me) === key_(operator));
    assertEqual(isOperator_(), expected, 'operator check must consider the calling account');
  });
  t('access: a code is only trusted where it is recorded', function () {
    const bad = verifyAccessCodeAnywhere_('RZZZZZZ-NOPE11', '', 'nobody@example.com');
    assert(!bad.ok, 'an unknown code must never verify');
  });
  t('summary: the dashboard payload is complete and JSON-safe', function () {
    if (!isConnected_()) return 'no workspace connected';
    const summary = workspaceSummary_();
    const keys = ['sentToday', 'queuePending', 'recent', 'details', 'fixes', 'consentAttested', 'paused'];
    keys.forEach(function (k) { assert(summary[k] !== undefined, 'missing ' + k); });
    assert(JSON.stringify(summary).length > 20, 'summary should serialise');
    assert(summary.details && summary.details.org_name !== undefined, 'editable details expected');
    assert(!!summary.version, 'the engine version must be reported');
    assertEqual(summary.version.running, cfgGet_('engine_version') || ENGINE_VERSION);
  });

  cfgSet_('org_name', savedName, undefined, true);
  cfgSet_('org_address', savedAddress, undefined, true);

  const failed = results.filter(function (r) { return !r.ok; });
  const summary = {
    total: results.length,
    passed: results.length - failed.length,
    failed: failed.length,
    failures: failed
  };
  logLine_('self tests: ' + summary.passed + '/' + summary.total + ' passed');
  try {
    const ui = safeUi_();
    if (ui) {
      ui.alert('Self tests',
        summary.passed + ' of ' + summary.total + ' passed' +
        (failed.length ? '\n\nFAILURES:\n' + failed.map(function (f) { return '• ' + f.name + ': ' + f.detail; }).join('\n') : '\n\nAll good.'),
        ui.ButtonSet.OK);
    }
  } catch (e) { /* not in a UI context */ }
  return summary;
}
