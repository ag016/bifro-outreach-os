/**
 * Bifro Outreach OS — Dashboard.gs
 * The one screen a non-technical operator reads: readiness checklist, today's
 * activity, rolling deliverability health, and what the automation is doing
 * right now.
 */

function buildDashboard_() {
  const sheet = ensureTab_(TABS.dashboard);
  if (sheet.getLastRow() === 0 || String(sheet.getRange(1, 1).getValue() || '') === '') {
    sheet.clear();
  }
  return sheet;
}

/** Recomputes the dashboard. Safe to call from the menu or a trigger. */
function refreshDashboard() {
  const sheet = buildDashboard_();
  const rows = [];
  const title = function (t) { rows.push([t]); };
  const blank = function () { rows.push(['']); };
  const kv = function (k, v) { rows.push([k, v]); };
  const kv3 = function (a, b, c) { rows.push([a, b, c]); };

  const stats = reputationStats_();
  const leads = getTab_(TABS.leads).rows.map(normalizeLead_);
  const queue = getTab_(TABS.queue).rows;
  const health = healthCheck_();

  title('BIFRO OUTREACH — ' + (cfgGet_('org_name') || 'workspace not configured'));
  kv('Generated', fmt_(now_(), 'EEE d MMM yyyy HH:mm') + ' (' + tz_() + ')');
  kv('Automation', cfgBool_('automation_paused') ? 'PAUSED — ' + cfgGet_('pause_reason') : 'RUNNING');
  kv('Sending address', cfgGet_('from_email') || '(not set)');
  kv('Engine', 'v' + cfgGet_('engine_version') + (cfgGet_('engine_version') === ENGINE_VERSION ? ' (current)' : ' — file updated to v' + ENGINE_VERSION + ', re-run Connect)'));
  blank();

  title('READINESS');
  health.checks.forEach(function (c) { rows.push(['', (c.ok ? 'PASS' : 'FIX ') + '  ' + c.label, c.detail]); });
  blank();

  title('TODAY');
  kv('Messages sent', sendsToday_(''));
  kv('Daily cap', dailyCapFor_('sequence') + ' (sequence) · ' + dailyCapFor_('newsletter') + ' (newsletter)');
  kv('Gmail quota remaining', quotaRemaining_());
  kv('Pending in queue', queue.filter(function (r) { return String(r.status) === 'Pending'; }).length);
  kv('Waiting for the window', windowOpenNow_() ? 'window is open' : 'next opens ' + fmt_(nextWindowOpen_(now_()), 'EEE HH:mm'));
  blank();

  title('PIPELINE');
  kv('Leads in workbook', leads.length);
  kv('In a sequence', leads.filter(function (l) { return String(l.status) === LEAD_STATUS.inSequence; }).length);
  kv('Replied', leads.filter(function (l) { return String(l.status) === LEAD_STATUS.replied; }).length);
  kv('Sequence complete', leads.filter(function (l) { return String(l.status) === LEAD_STATUS.complete; }).length);
  kv('Unsubscribed', leads.filter(function (l) { return String(l.status) === LEAD_STATUS.unsubscribed; }).length);
  kv('Bounced', leads.filter(function (l) { return String(l.status) === LEAD_STATUS.bounced; }).length);
  kv('Complained', leads.filter(function (l) { return String(l.status) === LEAD_STATUS.complained; }).length);
  blank();

  title('LAST 7 DAYS');
  kv3('Sent', String(stats.sent), '');
  kv3('Replies', String(stats.replies), stats.replyRate + '%');
  kv3('Hard bounces', String(stats.hardBounces), stats.bounceRate + '%  (pause at ' + cfgNum_('auto_pause_bounce_rate', 5) + '%)');
  kv3('Unsubscribes', String(stats.unsubscribes), stats.unsubscribeRate + '%');
  kv3('Spam complaints', String(stats.complaints), stats.complaintRate + '%  (pause at ' + cfgNum_('auto_pause_complaint_rate', 0.3) + '%)');
  blank();

  title('CAMPAIGNS');
  rows.push(['Name', 'Mode', 'Status', 'Sent', 'Opens', 'Unsubs', 'Next run']);
  campaigns_().forEach(function (c) {
    const s = campaignStats_(c);
    rows.push([s.name, s.mode, s.status, s.sent, s.opens, s.unsubscribes, s.lastRun ? fmt_(parseDate_(s.nextRun), 'yyyy-MM-dd HH:mm') : '—']);
  });
  sequenceNames_().forEach(function (n) {
    const s = sequenceStats_(n);
    rows.push([n, s.steps + ' steps', s.active + ' active', s.sent, '', '', s.nextDue ? fmt_(s.nextDue, 'yyyy-MM-dd HH:mm') : '—']);
  });
  blank();

  title('CONTENT HEALTH (lint)');
  sequenceNames_().forEach(function (n) {
    const preview = previewSequence(n, sampleLead_());
    const worst = preview.steps.reduce(function (acc, s) { return Math.min(acc, s.lint.score); }, 100);
    const blockers = preview.steps.reduce(function (acc, s) { return acc.concat(s.lint.blockers); }, []);
    rows.push([n, 'worst score ' + worst, blockers.length ? blockers.slice(0, 2).join(' | ') : 'no blockers']);
  });
  campaigns_().forEach(function (c) {
    if (isBlank_(c.subject) && isBlank_(c.body)) return;
    const lint = buildMessage_(sampleLead_(), c.subject, c.body, { logId: 'lint', isNewsletter: true }).lint;
    rows.push([c.name, 'score ' + lint.score + ' (' + lint.grade + ')', lint.blockers.concat(lint.warnings).slice(0, 2).join(' | ') || 'clean']);
  });
  blank();

  title('COMPLIANCE');
  const audit = complianceAudit();
  kv('Consent attested', audit.attested ? 'yes — ' + audit.attestedBy + ' at ' + audit.attestedAt : 'NO — sending is blocked');
  Object.keys(audit.consentMix).forEach(function (b) { kv('  ' + b, audit.consentMix[b]); });
  kv('Consent expiring in 45 days', audit.expiringSoon);
  kv('Consent already expired', audit.expired);
  kv('Missing consent date', audit.missingConsentDate);
  kv('Slowest unsubscribe honoured', audit.maxUnsubscribeLatencyHours + ' hours (CASL allows 10 business days)');
  audit.blockers.forEach(function (b) { rows.push(['', 'BLOCKER: ' + b]); });
  blank();

  title('LAST SCAN');
  kv('Mailbox scanned', cfgGet_('last_scan_at') || 'never');
  kv('Suppression list size', suppressionAudit_().total);
  Object.keys(suppressionAudit_().byReason).forEach(function (r) { kv('  ' + r, suppressionAudit_().byReason[r]); });

  const width = 3;
  const padded = rows.map(function (r) {
    const out = r.slice(0, width);
    while (out.length < width) out.push('');
    return out;
  });
  sheet.getRange(1, 1, padded.length, width).setValues(padded);
  sheet.setColumnWidth(1, 300);
  sheet.setColumnWidth(2, 300);
  sheet.setColumnWidth(3, 300);
  logLine_('dashboard refreshed');
  return true;
}

/** Menu wrapper. */
function showDashboard() {
  refreshDashboard();
  const sheet = ensureTab_(TABS.dashboard);
  sheet.activate();
  toast_('Dashboard refreshed');
}

// ---------------------------------------------------------------------------
// Health / readiness
// ---------------------------------------------------------------------------

/**
 * Every precondition the system needs, checked in one pass with a fix hint.
 *
 * `clientActionable` marks the handful of things the client can fix themselves
 * on the dashboard. Everything else is operator/agency plumbing and is only
 * shown in the menu.
 *
 * @param {Object} [opts] { skipNetwork } — set true when rendering the client
 *        dashboard, so a page load never waits on an outbound HTTP call.
 * @returns {Object} { ok, checks[], failed }
 */
function healthCheck_(opts) {
  opts = opts || {};
  const checks = [];
  const add = function (ok, label, detail, clientActionable) {
    checks.push({ ok: !!ok, label: label, detail: detail || '', clientActionable: !!clientActionable });
  };

  const missing = cfgMissing_();
  add(missing.length === 0, 'Business identity configured',
    missing.length ? 'Missing: ' + missing.join(', ') + ' (Config tab)' : cfgGet_('org_name'), true);
  add(cfgBool_('consent_attested'), 'Consent attestation recorded',
    cfgBool_('consent_attested') ? 'by ' + cfgGet_('attested_by') : 'Run setup and accept the attestation (blocks all sending)', true);

  const advanced = advancedGmailAvailable_();
  add(advanced, 'Gmail advanced service enabled',
    advanced ? 'raw MIME + List-Unsubscribe headers available'
      : 'Enable in the editor: Services ▸ + ▸ Gmail API, or keep appsscript.json in the manifest');

  // Opt-out is by reply, so there is no endpoint to deploy and no URL that can
  // go stale. This check exists to make that deliberate choice visible.
  add(true, 'Opt-out route available',
    'footer link + List-Unsubscribe mailto to ' + (cfgGet_('from_email') || '(no sending address yet)') +
    ' — replies saying "unsubscribe" are picked up by the mailbox scan');

  const version = engineVersionInfo_({ skipNetwork: opts.skipNetwork });
  if (version.checked) {
    add(version.upToDate, 'Engine up to date',
      version.upToDate ? 'v' + version.running : 'running v' + version.running + ', current v' + version.latest + ' — ask Bifro to refresh the files');
  }

  const console_ = operatorEndpoint_();
  if (console_ && !opts.skipNetwork) {
    // Cached: the client dashboard must not block on an HTTP call, and the URL
    // rarely changes, so re-probe at most every 15 minutes.
    let reachable = bool_(props_().getProperty(PROPS.consolePingOk));
    let detail = reachable ? 'ping ok (cached)' : 'could not reach the console';
    const lastPing = parseDate_(props_().getProperty(PROPS.consolePingAt));
    const stale = !lastPing || (now_().getTime() - lastPing.getTime()) > 15 * 60000;
    if (stale) {
      try {
        const res = UrlFetchApp.fetch(console_ + (console_.indexOf('?') === -1 ? '?' : '&') + 'action=ping', { muteHttpExceptions: true });
        const parsed = JSON.parse(res.getContentText());
        reachable = !!parsed.ok;
        detail = reachable ? 'ping ok' : truncate_(res.getContentText(), 120);
      } catch (e) { reachable = false; detail = 'error: ' + (e.message || e); }
      props_().setProperty(PROPS.consolePingOk, reachable ? 'TRUE' : 'FALSE');
      props_().setProperty(PROPS.consolePingAt, iso_());
    }
    // Not client-actionable: this one is ours to fix.
    add(reachable, 'Agency console reachable', detail);
  }

  const triggers = ScriptApp.getProjectTriggers().map(function (t) { return t.getHandlerFunction(); });
  add(triggers.indexOf('heartbeat') !== -1, 'Heartbeat trigger installed',
    triggers.indexOf('heartbeat') !== -1 ? 'every ' + HEARTBEAT_MINUTES + ' minutes' : 'Run menu ▸ Install / repair automation');
  add(triggers.indexOf('dailyJob') !== -1, 'Daily job installed (newsletters, scans, digest)',
    triggers.indexOf('dailyJob') !== -1 ? 'daily' : 'Run menu ▸ Install / repair automation');

  const stepCount = sequenceNames_().length ? previewSequence(sequenceNames_()[0], sampleLead_()).steps.length : 0;
  add(stepCount > 0, 'Sequence content present',
    stepCount ? stepCount + ' enabled steps in "' + sequenceNames_()[0] + '"' : 'Add rows to ' + TABS.steps);

  const lintBlockers = sequenceNames_().reduce(function (acc, n) {
    return acc.concat(previewSequence(n, sampleLead_()).steps.reduce(function (a, s) { return a.concat(s.lint.blockers); }, []));
  }, []);
  add(lintBlockers.length === 0, 'Sequence passes the content check',
    lintBlockers.length ? lintBlockers.slice(0, 3).join(' | ') : 'no blockers');

  add(num_(cfgGet_('daily_cap'), 150) <= quotaRemaining_() + sendsToday_(''),
    'Daily cap fits inside the Gmail quota',
    'cap ' + cfgGet_('daily_cap') + ' · quota remaining ' + quotaRemaining_());

  const leads = getTab_(TABS.leads).rows.length;
  add(leads > 0, 'Leads loaded', leads ? leads + ' rows in ' + TABS.leads : 'Paste your list into the ' + TABS.importTab + ' tab, then run Import');

  add(!cfgBool_('automation_paused'), 'Automation not paused', cfgBool_('automation_paused') ? cfgGet_('pause_reason') : 'ok', true);

  const failed = checks.filter(function (c) { return !c.ok; });
  return { ok: failed.length === 0, checks: checks, failed: failed.length };
}

/** Menu action: run every check and report. */
function runHealthCheck() {
  const health = healthCheck_();
  refreshDashboard();
  const lines = health.checks.map(function (c) { return (c.ok ? 'PASS  ' : 'FIX   ') + c.label + (c.detail ? ' — ' + c.detail : ''); });
  safeUi_().alert(
    health.ok ? 'Everything is ready' : (health.failed + ' item(s) need attention'),
    lines.join('\n'),
    safeUi_().ButtonSet.OK
  );
  return health;
}
