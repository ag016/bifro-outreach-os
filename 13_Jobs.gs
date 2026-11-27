/**
 * Bifro Outreach OS — Jobs.gs
 * Trigger plumbing (heartbeat + daily), the in-sheet menu, and the manual
 * actions an operator runs by hand.
 */

const HEARTBEAT_MINUTES = 5;

// ---------------------------------------------------------------------------
// Triggers
// ---------------------------------------------------------------------------

/** Menu wrapper around the account layer's installer (see Account.gs). */
function installTriggers_() {
  const result = installWorkspaceTriggers_();
  logEvent_('triggers_installed', '', '', 'automation', result.labels.join(' | '), actorEmail_());
  return result.labels.concat(result.problems);
}

function uninstallTriggers_() {
  const names = { heartbeat: true, dailyJob: true };
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (names[t.getHandlerFunction()]) ScriptApp.deleteTrigger(t);
  });
  logEvent_('triggers_removed', '', '', 'automation', '', actorEmail_());
}

/**
 * Runs every few minutes as the client: keep the queue moving, keep the mailbox
 * scanned, and put the automation back if it was ever lost (re-deployment,
 * revoked consent, a new device). getProjectTriggers() only ever returns the
 * caller's own triggers, so one client can never disturb another's.
 */
function heartbeat() {
  const out = { at: iso_() };
  try {
    if (ensureWorkspaceTriggers_()) out.reinstalled = true;
    const pendingDue = getTab_(TABS.queue).rows.filter(function (r) {
      if (String(r.status) !== 'Pending') return false;
      const when = parseDate_(r.send_at);
      return when && when.getTime() <= now_().getTime();
    }).length;
    out.pendingDue = pendingDue;
    if (pendingDue > 0 && windowOpenNow_() && !cfgBool_('automation_paused')) {
      out.send = processQueueNow({ maxRunSeconds: Math.max(60, HEARTBEAT_MINUTES * 60 - 70) });
    }
    if (scanIsDue_() && !cfgBool_('automation_paused')) {
      out.scan = scanMailbox_({ days: 2 });
    }
    out.failures = reportRunFailures_(out);
  } catch (e) {
    out.error = e.message || String(e);
    recordLastError_('heartbeat', e);
    logEvent_('heartbeat_error', '', '', 'automation', out.error, '');
  }
  return out;
}

/**
 * A scheduled job is invisible to a client, so anything that went wrong during
 * the run is written where the dashboard can show it.
 */
function reportRunFailures_(out) {
  const messages = [];
  const send = out.send || {};
  if (send.failed) messages.push(send.failed + ' message(s) failed to send');
  if (send.errors && send.errors.length) messages.push(send.errors.slice(0, 3).join(' | '));
  if (send.stopped) messages.push('sending stopped: ' + send.stopped);
  if (out.scan && out.scan.errors && out.scan.errors.length) messages.push(out.scan.errors.slice(0, 2).join(' | '));
  if (!messages.length) { clearLastError_(); return 0; }
  const message = truncate_(messages.join(' · '), 400);
  try {
    cfgSet_('last_error', message, undefined, true);
    cfgSet_('last_error_at', iso_(), undefined, true);
    flushTab_(TABS.config);
  } catch (e) { /* reporting must never break the run */ }
  logLine_('[heartbeat] ' + message);
  return messages.length;
}

/** Runs once a day: campaigns, scans, maintenance, digest. */
function dailyJob() {
  const out = { at: iso_() };
  try {
    out.scan = scanMailbox_({ days: 3 });
  } catch (e) { out.scanError = e.message || String(e); }

  try {
    out.campaigns = runDueCampaigns_().map(function (r) { return r.campaign + ': ' + r.queued + ' queued'; });
    closeFinishedCampaigns_();
  } catch (e) { out.campaignError = e.message || String(e); }

  try {
    out.reputation = checkReputation_('daily');
  } catch (e) { out.reputationError = e.message || String(e); }

  // Weekly maintenance: Monday only.
  const weekday = key_(Utilities.formatDate(now_(), tz_(), 'EEE'));
  if (weekday === 'mon') {
    try { out.reconcile = reconcileSuppression().repaired.length; } catch (e) { out.reconcileError = e.message || String(e); }
  }

  try { out.pruned = pruneHistory_(90, 400); } catch (e) { out.pruneError = e.message || String(e); }
  try { refreshDashboard(); } catch (e) { out.dashboardError = e.message || String(e); }
  if (cfgBool_('daily_digest')) { try { sendDailyDigest_(); } catch (e) { out.digestError = e.message || String(e); } }

  cfgSet_('last_daily_at', iso_(), undefined, true);
  flushAll_();
  logEvent_('daily_job', '', '', 'automation', JSON.stringify(out), '');
  return out;
}

/** Keeps the audit-heavy tabs from growing forever (Send_Log stats only need ~13 months). */
function pruneHistory_(eventDays, logDays) {
  const removed = { events: 0, log: 0 };
  const eventCut = now_().getTime() - eventDays * 86400000;
  const logCut = now_().getTime() - logDays * 86400000;

  const events = getTab_(TABS.events);
  const keepEvents = events.rows.filter(function (r) {
    const d = parseDate_(r.ts);
    return !d || d.getTime() >= eventCut;
  });
  removed.events = events.rows.length - keepEvents.length;
  if (removed.events) { events.rows = keepEvents; markDirty_(TABS.events); flushTab_(TABS.events); }

  const log = getTab_(TABS.log);
  const keepLog = log.rows.filter(function (r) {
    const d = parseDate_(r.sent_at);
    return !d || d.getTime() >= logCut;
  });
  removed.log = log.rows.length - keepLog.length;
  if (removed.log) { log.rows = keepLog; markDirty_(TABS.log); flushTab_(TABS.log); }

  return removed;
}

// ---------------------------------------------------------------------------
// Menu
// ---------------------------------------------------------------------------

/**
 * The only two things a client ever needs are the first two items.
 * Everything else is deliberately tucked into submenus so the menu reads as a
 * control panel rather than a developer console.
 */
function onOpen() {
  try {
    const ui = SpreadsheetApp.getUi();
    const connected = isConnected_();
    const menu = ui.createMenu('Bifro Outreach');

    menu.addItem(connected ? 'Open my dashboard' : '1. Connect my account', 'openWorkspaceDialog');
    menu.addItem('Run now (send anything due)', 'menuRunNow');
    menu.addItem(cfgBool_('automation_paused') ? 'Resume sending' : 'Pause sending',
      cfgBool_('automation_paused') ? 'menuResumeAutomation' : 'menuPauseAutomation');
    menu.addItem('Mark someone unsubscribed', 'menuMarkUnsubscribed');
    menu.addItem('Disconnect', 'menuDisconnect');
    menu.addSeparator();

    menu.addSubMenu(ui.createMenu('Leads')
      .addItem('Import from the ' + TABS.importTab + ' tab', 'menuImportLeads')
      .addItem('Validate leads', 'menuValidateLeads')
      .addItem('Enroll eligible leads in a sequence', 'menuEnroll')
      .addItem('Exit a lead from all sequences', 'menuExitLead')
      .addItem('Mark a lead replied / closed', 'menuMarkStatus'));
    menu.addSubMenu(ui.createMenu('Sending')
      .addItem('Process the queue now', 'menuProcessQueue')
      .addItem('Scan inbox now (replies, bounces, unsubscribes)', 'menuScanNow')
      .addItem('Send a test email to myself', 'menuTestSend')
      .addItem('Preview a sequence', 'menuPreviewSequence'));
    menu.addSubMenu(ui.createMenu('Newsletters')
      .addItem('Send a campaign now', 'menuSendCampaign')
      .addItem('Schedule a campaign', 'menuScheduleCampaign')
      .addItem('Pause a campaign', 'menuPauseCampaign')
      .addItem('Test the newsletter provider', 'menuTestNewsletterProvider'));
    menu.addSubMenu(ui.createMenu('Compliance')
      .addItem('Run the CASL audit', 'menuComplianceAudit')
      .addItem('View the suppression list', 'menuSuppressionList')
      .addItem('Remove an address from suppression', 'menuResubscribe')
      .addItem('Reconcile suppression against leads', 'menuReconcile'));
    menu.addSubMenu(ui.createMenu('Maintenance')
      .addItem('Refresh the Dashboard tab', 'showDashboard')
      .addItem('Run health check', 'runHealthCheck')
      .addItem('Install / repair automation', 'menuInstallTriggers')
      .addItem('Repair workbook (tabs, headers)', 'menuRepair'));
    menu.addItem('How this works (read me first)', 'menuStartHere');

    if (isOperator_()) {
      menu.addSeparator();
      menu.addSubMenu(ui.createMenu('Agency console')
        .addItem('Send an access request to a client', 'promptSendAccessRequest')
        .addItem('View access requests', 'menuAccessRequests')
        .addItem('Set the template + console URL (do this first)', 'menuSetTemplate')
        .addItem('Turn the client access code on / off', 'menuToggleAccessCode'));
    }
    menu.addToUi();

    // Point a brand-new copy at the instructions rather than at empty tabs.
    if (!connected) {
      try {
        ensureTab_(TABS.guide).activate();
        try { ss_().toast('Start here: Bifro Outreach menu ▸ Connect my account', APP_NAME, 10); } catch (ignored) { /* toast is best-effort */ }
      } catch (ignored) { /* activating a tab is cosmetic */ }
    }
  } catch (e) {
    logLine_('onOpen failed: ' + (e.message || e));
  }
}

function menuStartHere() {
  const ui = safeUi_();
  const sheet = ensureTab_(TABS.guide);
  seedGuide_();
  sheet.activate();
  ui.alert('How this works',
    'The ' + TABS.guide + ' tab has the full walkthrough.\n\n' +
    'You never have to type in this spreadsheet: everything you need is in the Bifro Outreach menu, and the dialog it opens is the only interface.',
    ui.ButtonSet.OK);
  return true;
}

function menuRunNow() {
  const ui = safeUi_();
  if (!isConnected_()) { openWorkspaceDialog(); return; }
  const out = heartbeat();
  const send = out.send || {};
  ui.alert('Run finished',
    'Sent: ' + (send.sent || 0) +
    '\nSkipped: ' + (send.skipped || 0) +
    '\nBlocked by the content check: ' + (send.blocked || 0) +
    '\nFailed: ' + (send.failed || 0) +
    (send.stopped ? '\nStopped: ' + send.stopped : '') +
    (out.scan ? '\n\nInbox scan: ' + out.scan.replies + ' replies, ' + out.scan.unsubscribes + ' unsubscribe replies, ' +
      (out.scan.bouncesHard + out.scan.bouncesSoft) + ' bounces, ' + out.scan.complaints + ' complaints' : '') +
    (out.error ? '\n\nProblem: ' + out.error : '') +
    '\n\nNothing was due? That is normal — messages wait for their scheduled day and the send window.',
    ui.ButtonSet.OK);
  refreshDashboard();
  return out;
}

function menuMarkUnsubscribed() {
  const ui = safeUi_();
  const answer = ui.prompt('Remove someone from all email',
    'Their email address. Use this when somebody asks by phone or in person.\n\nIt takes effect immediately and permanently: they leave every sequence and no further email is ever sent to them.',
    ui.ButtonSet.OK_CANCEL);
  if (answer.getSelectedButton() !== ui.Button.OK) return;
  const res = uiMarkUnsubscribed(answer.getResponseText());
  ui.alert(res.ok ? 'Done' : 'Not done', res.ok ? res.message : (res.problems || []).join('\n'), ui.ButtonSet.OK);
}

function menuDisconnect() {
  const ui = safeUi_();
  const answer = ui.alert('Disconnect?',
    'Sending stops immediately and the automatic jobs are removed.\n\nThis workbook, every lead and the whole history stay exactly where they are — they are yours. You can reconnect at any time from this menu.',
    ui.ButtonSet.YES_NO);
  if (answer !== ui.Button.YES) return;
  const res = disconnectWorkspace_('Disconnected from the menu');
  refreshDashboard();
  ui.alert('Disconnected',
    'Sending is stopped and ' + res.triggersRemoved + ' scheduled job(s) were removed.\n\nYour data was left untouched. Use "1. Connect my account" to start again.',
    ui.ButtonSet.OK);
}

function menuImportLeads() {
  const ui = safeUi_();
  const basis = ui.prompt(
    'Import leads',
    'Default consent basis for this list. Must be one of:\n' + Object.keys(CONSENT_BASES).join('\n'),
    ui.ButtonSet.OK_CANCEL
  );
  if (basis.getSelectedButton() !== ui.Button.OK) return;
  const chosen = basis.getResponseText().trim() || 'Express';
  if (!CONSENT_BASES[chosen]) {
    ui.alert('Unknown basis', '"' + chosen + '" is not one of the recognised bases.', ui.ButtonSet.OK);
    return;
  }
  const evidence = ui.prompt('Import leads', 'Where did this list come from? (recorded as consent evidence)\nExample: "Website quote form, Jan–Jun 2026"', ui.ButtonSet.OK_CANCEL);
  const report = importLeads({
    defaultBasis: chosen,
    consentEvidence: evidence.getResponseText().trim(),
    batchName: 'import-' + dateOnly_()
  });
  refreshDashboard();
  ui.alert('Import finished',
    'Rows read: ' + report.read +
    '\nImported: ' + report.imported +
    '\nDuplicates skipped: ' + report.duplicates +
    '\nInvalid: ' + report.invalid +
    '\nSuppressed: ' + report.suppressed +
    '\nBlank rows: ' + report.skipped +
    (report.errors.length ? '\n\nFirst problems:\n' + report.errors.slice(0, 5).join('\n') : ''),
    ui.ButtonSet.OK);
}

function menuValidateLeads() {
  const ui = safeUi_();
  const report = validateLeads();
  const errors = report.issues.filter(function (i) { return i.level === 'ERROR'; });
  const warns = report.issues.filter(function (i) { return i.level === 'WARN'; });
  ui.alert('Lead validation',
    'Rows examined: ' + report.examined +
    '\nSendable now: ' + report.sendable +
    '\nErrors: ' + errors.length +
    '\nWarnings: ' + warns.length +
    '\n\n' + errors.concat(warns).slice(0, 12).map(function (i) { return 'Row ' + i.row + ' [' + i.level + '] ' + i.message; }).join('\n'),
    ui.ButtonSet.OK);
}

function menuEnroll() {
  const ui = safeUi_();
  const names = sequenceNames_();
  if (!names.length) { ui.alert('No sequences', 'Add rows to the ' + TABS.steps + ' tab first.', ui.ButtonSet.OK); return; }
  const pick = ui.prompt('Enroll leads', 'Which sequence?\n' + names.join('\n'), ui.ButtonSet.OK_CANCEL);
  if (pick.getSelectedButton() !== ui.Button.OK) return;
  const sequence = pick.getResponseText().trim() || names[0];
  const segment = ui.prompt('Enroll leads',
    'Optional filter, or leave blank for everyone eligible.\nExamples:  city=Toronto    priority=A    category~=hvac AND priority=A',
    ui.ButtonSet.OK_CANCEL);
  const dry = ui.alert('Enroll now?',
    'Sequence: ' + sequence + '\nFilter: ' + (segment.getResponseText().trim() || '(none)') +
    '\n\nLeads that already replied, unsubscribed, bounced, complained, or whose consent lapsed are skipped automatically.',
    ui.ButtonSet.YES_NO);
  if (dry !== ui.Button.YES) {
    const preview = enrollLeads_({ sequence: sequence, segment: segment.getResponseText().trim(), dryRun: true });
    ui.alert('Dry run (nothing changed)', JSON.stringify(preview, null, 2), ui.ButtonSet.OK);
    return;
  }
  const report = enrollLeads_({ sequence: sequence, segment: segment.getResponseText().trim() });
  processQueueNow({ maxItems: 3, ignoreWindow: false });
  refreshDashboard();
  ui.alert('Enrolled',
    'Enrolled: ' + report.enrolled +
    '\nSkipped (status): ' + report.skippedStatus +
    '\nSkipped (consent): ' + report.skippedConsent +
    '\nSkipped (suppressed): ' + report.skippedSuppressed +
    '\nAlready in sequence: ' + report.skippedAlready +
    '\nParked as consent-expired: ' + report.parkedConsentExpired,
    ui.ButtonSet.OK);
}

function menuExitLead() {
  const ui = safeUi_();
  const email = ui.prompt('Exit a lead', 'Email address to remove from all sequences:', ui.ButtonSet.OK_CANCEL);
  if (email.getSelectedButton() !== ui.Button.OK) return;
  const lead = findLeadByEmail_(email.getResponseText());
  if (!lead) { ui.alert('Not found', 'No lead with that address.', ui.ButtonSet.OK); return; }
  exitSequence_(lead, 'Exited manually by ' + actorEmail_());
  flushAll_();
  ui.alert('Done', lead.email + ' is out of every sequence. Pending messages were cancelled.', ui.ButtonSet.OK);
}

function menuMarkStatus() {
  const ui = safeUi_();
  const email = ui.prompt('Update lead status', 'Email address:', ui.ButtonSet.OK_CANCEL);
  if (email.getSelectedButton() !== ui.Button.OK) return;
  const lead = findLeadByEmail_(email.getResponseText());
  if (!lead) { ui.alert('Not found', 'No lead with that address.', ui.ButtonSet.OK); return; }
  const statuses = Object.keys(LEAD_STATUS).map(function (k) { return LEAD_STATUS[k]; }).join('\n');
  const status = ui.prompt('Update lead status', 'New status:\n' + statuses, ui.ButtonSet.OK_CANCEL);
  if (status.getSelectedButton() !== ui.Button.OK) return;
  const chosen = status.getResponseText().trim();
  const valid = Object.keys(LEAD_STATUS).map(function (k) { return LEAD_STATUS[k]; });
  if (valid.indexOf(chosen) === -1) { ui.alert('Unknown status', 'Use one of:\n' + statuses, ui.ButtonSet.OK); return; }
  if (chosen === LEAD_STATUS.unsubscribed) {
    recordUnsubscribeRequest_(lead, 'manual', 'marked by ' + actorEmail_());
  } else {
    updateLead_(lead, { status: chosen });
    if (DEAD_STATUSES.indexOf(chosen) !== -1) cancelPendingQueue_(lead.lead_id, 'Status set to ' + chosen);
    logEvent_('status_change', lead.lead_id, lead.email, 'manual', 'now ' + chosen, actorEmail_());
  }
  flushAll_();
  ui.alert('Updated', lead.email + ' is now ' + chosen + '.', ui.ButtonSet.OK);
}

function menuProcessQueue() {
  const ui = safeUi_();
  const res = processQueueNow({ maxItems: 25 });
  refreshDashboard();
  ui.alert('Queue run',
    'Due items: ' + res.considered +
    '\nSent: ' + res.sent +
    '\nSkipped: ' + res.skipped +
    '\nBlocked by content check: ' + res.blocked +
    '\nFailed: ' + res.failed +
    (res.stopped ? '\nStopped: ' + res.stopped : '') +
    (res.errors && res.errors.length ? '\n\nErrors:\n' + res.errors.slice(0, 5).join('\n') : ''),
    ui.ButtonSet.OK);
}

function menuScanNow() {
  const ui = safeUi_();
  const report = scanMailbox_({ days: 7, force: true });
  refreshDashboard();
  ui.alert('Inbox scan',
    'Replies: ' + report.replies +
    '\nUnsubscribes by reply: ' + report.unsubscribes +
    '\nHard bounces: ' + report.bouncesHard +
    '\nSoft bounces: ' + report.bouncesSoft +
    '\nComplaints: ' + report.complaints +
    (report.errors.length ? '\n\nErrors:\n' + report.errors.join('\n') : ''),
    ui.ButtonSet.OK);
}

function menuTestSend() {
  const ui = safeUi_();
  const to = normalizeEmail_(ui.prompt('Test send', 'Send a real test to which address?\n(defaults to your own)', ui.ButtonSet.OK_CANCEL).getResponseText()) || actorEmail_();
  const lead = findLeadByEmail_(to) || Object.assign(sampleLead_(), { email: to, first_name: 'Test' });
  const names = sequenceNames_();
  const sequence = names[0];
  const step = sequence ? stepFor_(sequence, 1) : null;
  const campaign = campaigns_()[0];
  const subject = step ? step.subject : (campaign ? campaign.subject : 'Test message from your outreach workspace');
  const body = step ? step.body : (campaign ? campaign.body : 'This is a test.');

  const built = buildMessage_(lead, subject, body, { logId: 'test' });
  const res = sendMessage_({ email: to, lead: lead, subject: '[TEST] ' + built.subject, html: built.html, text: built.text, source_type: 'test' });
  ui.alert('Test send',
    (res.ok ? 'Sent to ' + to : 'Failed: ' + res.error) +
    '\n\nTransport: ' + (res.transport || '—') +
    '\nContent score: ' + built.lint.score + ' (' + built.lint.grade + ')' +
    (built.lint.blockers.length ? '\nBlockers: ' + built.lint.blockers.join(' | ') : '') +
    (built.lint.warnings.length ? '\nWarnings: ' + built.lint.warnings.join(' | ') : '') +
    '\n\nOpen it and check: the unsubscribe link works, the footer has your mailing address, and it is not in spam.',
    ui.ButtonSet.OK);
}

function menuPreviewSequence() {
  const ui = safeUi_();
  const names = sequenceNames_();
  const pick = ui.prompt('Preview', 'Which sequence?\n' + names.join('\n'), ui.ButtonSet.OK_CANCEL);
  if (pick.getSelectedButton() !== ui.Button.OK) return;
  const preview = previewSequence(pick.getResponseText().trim() || names[0]);
  const lines = preview.steps.map(function (s) {
    return '— Step ' + s.step + ' (day ' + s.gap_days + ' gap) —\n' + s.subject + '\nscore ' + s.lint.score + ' (' + s.lint.grade + ')' +
      (s.lint.blockers.length ? '  BLOCKED: ' + s.lint.blockers.join(' | ') : '') + '\n\n' + truncate_(s.text, 700);
  });
  ui.alert('Sequence preview', lines.join('\n\n====================\n\n').slice(0, 1500), ui.ButtonSet.OK);
}

function menuSendCampaign() {
  const ui = safeUi_();
  const list = campaigns_();
  if (!list.length) { ui.alert('No campaigns', 'Add a row to the ' + TABS.newsletter + ' tab first.', ui.ButtonSet.OK); return; }
  const pick = ui.prompt('Send a campaign', 'Which campaign?\n' + list.map(function (c) { return c.name; }).join('\n'), ui.ButtonSet.OK_CANCEL);
  if (pick.getSelectedButton() !== ui.Button.OK) return;
  const campaign = findCampaign_(pick.getResponseText().trim());
  if (!campaign) { ui.alert('Not found', 'No campaign by that name.', ui.ButtonSet.OK); return; }
  const confirm = ui.alert('Send now?',
    'Campaign: ' + campaign.name +
    '\nSubject: ' + campaign.subject +
    '\nSegment: ' + (campaign.segment || '(everyone eligible)') +
    '\n\nRecipients are queued and throttled — this does not send as one blast.',
    ui.ButtonSet.YES_NO);
  if (confirm !== ui.Button.YES) return;
  const report = sendCampaignNow_(campaign);
  refreshDashboard();
  ui.alert('Campaign queued',
    'Audience: ' + report.audience +
    '\nQueued: ' + report.queued +
    '\nSkipped (status): ' + report.skippedStatus +
    '\nSkipped (suppressed): ' + report.skippedSuppressed +
    '\nSkipped (consent): ' + report.skippedConsent +
    '\nContent score: ' + report.lintScore +
    (report.lintBlockers.length ? '\n\nBLOCKED: ' + report.lintBlockers.join(' | ') : ''),
    ui.ButtonSet.OK);
}

function menuScheduleCampaign() {
  const ui = safeUi_();
  const list = campaigns_();
  const pick = ui.prompt('Schedule a campaign', 'Which campaign?\n' + list.map(function (c) { return c.name; }).join('\n'), ui.ButtonSet.OK_CANCEL);
  if (pick.getSelectedButton() !== ui.Button.OK) return;
  const campaign = findCampaign_(pick.getResponseText().trim());
  if (!campaign) { ui.alert('Not found', 'No campaign by that name.', ui.ButtonSet.OK); return; }
  const mode = ui.prompt('Schedule a campaign', 'Cadence: ' + NEWSLETTER_MODES.join(', '), ui.ButtonSet.OK_CANCEL);
  if (mode.getSelectedButton() !== ui.Button.OK) return;
  campaign.mode = mode.getResponseText().trim() || campaign.mode;
  const start = ui.prompt('Schedule a campaign', 'First send date (YYYY-MM-DD), or blank to start after one cadence:', ui.ButtonSet.OK_CANCEL);
  const startAt = parseDate_(start.getResponseText().trim());
  enableCampaign_(campaign, startAt);
  refreshDashboard();
  ui.alert('Scheduled', campaign.name + ' will run ' + campaign.mode + ', next at ' + campaign.next_run_at + '.', ui.ButtonSet.OK);
}

function menuPauseCampaign() {
  const ui = safeUi_();
  const list = campaigns_();
  const pick = ui.prompt('Pause a campaign', 'Which campaign?\n' + list.map(function (c) { return c.name; }).join('\n'), ui.ButtonSet.OK_CANCEL);
  if (pick.getSelectedButton() !== ui.Button.OK) return;
  const campaign = findCampaign_(pick.getResponseText().trim());
  if (!campaign) return;
  campaign.enabled = 'FALSE';
  campaign.status = 'Paused';
  campaign.next_run_at = '';
  markDirty_(TABS.newsletter);
  flushTab_(TABS.newsletter);
  ui.alert('Paused', campaign.name + ' is paused.', ui.ButtonSet.OK);
}

function menuPauseAutomation() {
  const ui = safeUi_();
  const reason = ui.prompt('Pause sending', 'Reason (recorded in the audit trail):', ui.ButtonSet.OK_CANCEL);
  pauseAutomation_(reason.getResponseText().trim());
  refreshDashboard();
  ui.alert('Paused', 'No further email will be sent until you resume.', ui.ButtonSet.OK);
}

function menuResumeAutomation() {
  const ui = safeUi_();
  const stats = reputationStats_();
  const go = ui.alert('Resume sending?',
    'Last 7 days: ' + stats.sent + ' sent, bounce rate ' + stats.bounceRate + '%, complaint rate ' + stats.complaintRate + '%.' +
    '\n\nMake sure the Suppression tab and Send_Log look right before resuming.',
    ui.ButtonSet.YES_NO);
  if (go !== ui.Button.YES) return;
  resumeAutomation_();
  refreshDashboard();
  ui.alert('Resumed', 'Sending is live again.', ui.ButtonSet.OK);
}

function menuInstallTriggers() {
  const ui = safeUi_();
  const installed = installTriggers_();
  refreshDashboard();
  ui.alert('Automation installed', installed.join('\n'), ui.ButtonSet.OK);
}

function menuComplianceAudit() {
  const ui = safeUi_();
  const audit = complianceAudit();
  const lines = [
    'Leads: ' + audit.totalLeads,
    'Consent attested: ' + (audit.attested ? 'yes (' + audit.attestedBy + ' at ' + audit.attestedAt + ')' : 'NO — sending blocked'),
    '',
    'Consent mix:'
  ];
  Object.keys(audit.consentMix).forEach(function (b) { lines.push('  ' + b + ': ' + audit.consentMix[b]); });
  lines.push('', 'Expiring within 45 days: ' + audit.expiringSoon, 'Already expired: ' + audit.expired, 'Missing consent date: ' + audit.missingConsentDate);
  lines.push('', 'Slowest unsubscribe honoured: ' + audit.maxUnsubscribeLatencyHours + 'h (allowed: 10 business days)');
  if (audit.blockers.length) lines.push('', 'BLOCKERS:', audit.blockers.map(function (b) { return '  • ' + b; }).join('\n'));
  ui.alert('CASL audit', lines.join('\n'), ui.ButtonSet.OK);
}

function menuSuppressionList() {
  const ui = safeUi_();
  const audit = suppressionAudit_();
  const lines = ['Total suppressed: ' + audit.total, ''];
  Object.keys(audit.byReason).forEach(function (r) { lines.push(r + ': ' + audit.byReason[r]); });
  lines.push('', 'The full list is in the ' + TABS.suppression + ' tab. Suppression is checked before every single send.');
  ui.alert('Suppression', lines.join('\n'), ui.ButtonSet.OK);
}

function menuResubscribe() {
  const ui = safeUi_();
  const email = ui.prompt('Remove from suppression', 'Email address:\n\nOnly do this if the person genuinely asked to be re-added.', ui.ButtonSet.OK_CANCEL);
  if (email.getSelectedButton() !== ui.Button.OK) return;
  const target = normalizeEmail_(email.getResponseText());
  const confirmed = ui.alert('Confirm', 'Re-enable ' + target + ' for email?', ui.ButtonSet.YES_NO);
  if (confirmed !== ui.Button.YES) return;
  const ok = sbRemove_(target, 'removed by ' + actorEmail_());
  flushAll_();
  ui.alert(ok ? 'Re-enabled' : 'Not found', ok ? target + ' can be emailed again.' : 'That address was not on the suppression list.', ui.ButtonSet.OK);
}

function menuReconcile() {
  const ui = safeUi_();
  const result = reconcileSuppression();
  refreshDashboard();
  ui.alert('Reconciled', (result.repaired.length ? result.repaired.slice(0, 20).join('\n') : 'Nothing to fix.'), ui.ButtonSet.OK);
}

function menuAccessRequests() {
  const ui = safeUi_();
  const rows = getTab_(TABS.requests).rows;
  const lines = rows.length
    ? rows.map(function (r) { return r.status + '  ' + r.request_id + '  ' + r.client_email + '  ' + (r.company || '') + '  ' + (r.approved_at || ''); })
    : ['No requests yet. Use "Send an access request to a client".'];
  ui.alert('Access requests', lines.join('\n').slice(0, 1500), ui.ButtonSet.OK);
}

function menuRepair() {
  const ui = safeUi_();
  setupWorkbook({ withContent: true });
  const validation = validateLeads();
  refreshDashboard();
  ui.alert('Repaired',
    'Tabs, headers and dashboard are in place.' +
    '\nLeads examined: ' + validation.examined +
    '\nErrors in the data: ' + validation.issues.filter(function (i) { return i.level === 'ERROR'; }).length,
    ui.ButtonSet.OK);
}
