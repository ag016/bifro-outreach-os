/**
 * Bifro Outreach OS — Engagement.gs
 * Everything that reads the mailbox back:
 *   - replies (a reply always stops the sequence — the whole point of the pilot)
 *   - bounces / delivery status notifications (hard vs soft, with escalation)
 *   - spam complaints / feedback reports
 *   - people who reply with the word "unsubscribe"
 *
 * This is the opt-out mechanism in the mailbox model: there are no tracking
 * pixels and no click redirects, and no public unsubscribe endpoint, so a reply
 * to the sending mailbox (footer link, List-Unsubscribe header, or just typing
 * "stop") is the route that has to work. It is checked every heartbeat.
 */

const UNSUB_KEYWORDS = ['unsubscribe', 'remove me', 'remove us', 'take me off', 'opt out', 'opt-out', 'stop emailing', 'do not email', 'no more emails', 'delete me from'];

/**
 * Runs every scanner. Called by the heartbeat trigger; safe to run by hand.
 * @param {Object} opts { days, maxThreads, force }
 */
function scanMailbox_(opts) {
  opts = opts || {};
  const days = num_(opts.days, 2);
  const maxThreads = num_(opts.maxThreads, 200);
  const report = {
    at: iso_(),
    days: days,
    replies: 0,
    unsubscribes: 0,
    bouncesHard: 0,
    bouncesSoft: 0,
    complaints: 0,
    ignored: 0,
    errors: []
  };

  try {
    scanIncomingReplies_(days, maxThreads, report);
  } catch (e) {
    report.errors.push('replies: ' + (e.message || e));
  }
  try {
    scanBounces_(days, maxThreads, report);
  } catch (e) {
    report.errors.push('bounces: ' + (e.message || e));
  }
  try {
    scanComplaints_(days, report);
  } catch (e) {
    report.errors.push('complaints: ' + (e.message || e));
  }

  cfgSet_('last_scan_at', report.at, undefined, true);
  flushAll_();
  logEvent_('scan', '', '', 'mailbox', JSON.stringify(report), '');
  return report;
}

/** Cheap gate so the heartbeat does not hammer Gmail on every single run. */
function scanIsDue_() {
  const last = parseDate_(cfgGet_('last_scan_at'));
  if (!last) return true;
  return minutesSince_(last) >= cfgNum_('scan_interval_minutes', 10);
}

// ---------------------------------------------------------------------------
// Replies + unsubscribe-by-reply
// ---------------------------------------------------------------------------

function scanIncomingReplies_(days, maxThreads, report) {
  const own = sendingAddress_();
  const threads = GmailApp.search('in:inbox newer_than:' + days + 'd', 0, maxThreads);
  const seen = {};

  threads.forEach(function (thread) {
    const threadId = thread.getId();
    if (seen[threadId]) return;
    seen[threadId] = true;
    const messages = thread.getMessages();
    for (let i = 0; i < messages.length; i++) {
      const msg = messages[i];
      const from = normalizeEmail_(msg.getFrom());
      if (!from) continue;
      if (own && from === own) continue;
      if (from.indexOf('mailer-daemon') !== -1 || from.indexOf('postmaster') !== -1 || from.indexOf('no-reply') !== -1) continue;

      const lead = findLeadByEmail_(from);
      if (!lead) { report.ignored++; continue; }
      if (key_(msg.getSubject()).indexOf('undeliverable') !== -1) continue;

      const leadObj = normalizeLead_(lead);
      const body = safePlainBody_(msg);
      const already = parseDate_(leadObj.last_reply_at);
      const msgDate = msg.getDate();

      if (cfgBool_('unsubscribe_keyword_scan') && looksLikeUnsubscribe_(body, msg.getSubject())) {
        recordUnsubscribeRequest_(leadObj, 'reply', truncate_(body, 200));
        report.unsubscribes++;
        continue;
      }

      if (already && msgDate && msgDate.getTime() <= already.getTime()) continue;
      markReplied_(leadObj, firstLine_(body));
      report.replies++;
      break; // one reply per thread is enough
    }
  });

  return report;
}

function looksLikeUnsubscribe_(body, subject) {
  const text = (String(body || '') + ' ' + String(subject || '')).toLowerCase();
  if (text.length > 600) {
    // long bodies: only trust an unsubscribe keyword near the top
    return UNSUB_KEYWORDS.some(function (k) { return text.slice(0, 600).indexOf(k) !== -1; });
  }
  return UNSUB_KEYWORDS.some(function (k) { return text.indexOf(k) !== -1; });
}

function safePlainBody_(msg) {
  try {
    return msg.getPlainBody() || '';
  } catch (e) {
    try { return msg.getBody() || ''; } catch (e2) { return ''; }
  }
}

function firstLine_(text) {
  const line = String(text || '').split('\n').map(function (s) { return s.trim(); }).filter(Boolean)[0] || '';
  return truncate_(line, 200);
}

/**
 * Logs the moment an unsubscribe was requested, then honours it immediately.
 * The gap between these two events is the CASL s.11(3) latency metric.
 */
function recordUnsubscribeRequest_(lead, channel, detail) {
  logEvent_('unsubscribe_request', lead.lead_id, lead.email, channel || 'link', detail || '', actorEmail_());
  return unsubscribeLead_(lead, channel || 'link', detail || '');
}

// ---------------------------------------------------------------------------
// Bounces (delivery status notifications)
// ---------------------------------------------------------------------------

function scanBounces_(days, maxThreads, report) {
  const queries = [
    'from:mailer-daemon newer_than:' + days + 'd',
    'from:postmaster newer_than:' + days + 'd',
    'subject:("Undeliverable" OR "Delivery Status Notification" OR "Returned mail" OR "failure notice" OR "Delivery incomplete") newer_than:' + days + 'd'
  ];
  const threads = [];
  const seen = {};
  queries.forEach(function (q) {
    try {
      GmailApp.search(q, 0, maxThreads).forEach(function (t) {
        if (!seen[t.getId()]) { seen[t.getId()] = true; threads.push(t); }
      });
    } catch (e) {
      report.errors.push('query "' + q + '": ' + (e.message || e));
    }
  });

  threads.forEach(function (thread) {
    thread.getMessages().forEach(function (msg) {
      const parsed = parseDsn_(msg);
      if (!parsed || !parsed.email) return;
      const lead = findLeadByEmail_(parsed.email);
      if (!lead) { report.ignored++; return; }
      const leadObj = normalizeLead_(lead);
      if (!isBlank_(leadObj.bounced_at)) return;
      markBounced_(leadObj, parsed.type, parsed.diagnostic, 'dsn');
      if (parsed.type === 'Hard') report.bouncesHard++; else report.bouncesSoft++;
    });
  });
  return report;
}

/**
 * Pulls the failed recipient, enhanced status code and diagnostic out of a DSN.
 * Enhanced codes: 5.x.x = permanent (hard), 4.x.x = transient (soft).
 */
function parseDsn_(msg) {
  let raw = '';
  try { raw = msg.getRawContent() || ''; } catch (e) { raw = ''; }
  const body = raw || safePlainBody_(msg);

  const recipient = (body.match(/Final-Recipient:\s*rfc822;\s*([^\s<>;]+)/i) || [])[1] ||
    (body.match(/X-Failed-Recipients:\s*([^\s,<>]+)/i) || [])[1] ||
    (body.match(/(?:To|Recipient)[^\n]*?<([^>@\s]+@[^>\s]+)>/i) || [])[1] ||
    '';
  if (!recipient) return null;

  const status = (body.match(/\bStatus:\s*([245]\.\d+\.\d+)/i) || [])[1] ||
    (body.match(/\(generated by[^)]*\)[^)]*\)?/) ? '' : '') ||
    (body.match(/\b([45]\d\d)[\s-]/) || [])[1] || '';
  const diagnostic = ((body.match(/Diagnostic-Code:\s*([^\n\r]+)/i) || [])[1] ||
    (body.match(/(?:said|reason):\s*([^\n\r]{0,200})/i) || [])[1] || '').trim();

  let type = 'Soft';
  const enhanced = String(status).match(/([245])\.(\d+)\.(\d+)/);
  if (enhanced) {
    type = enhanced[1] === '5' ? 'Hard' : 'Soft';
  } else {
    const basic = String(status).match(/^([45])\d\d$/);
    if (basic) type = basic[1] === '5' ? 'Hard' : 'Soft';
    else type = /does not exist|no such user|user unknown|address rejected|mailbox unavailable|unrouteable/i.test(diagnostic) ? 'Hard' : 'Soft';
  }
  return { email: normalizeEmail_(recipient), type: type, status: status, diagnostic: truncate_(diagnostic || status, 200) };
}

// ---------------------------------------------------------------------------
// Complaint / feedback reports
// ---------------------------------------------------------------------------

function scanComplaints_(days, report) {
  let threads = [];
  try {
    threads = GmailApp.search('newer_than:' + days + 'd (from:feedback-loop OR from:abuse OR from:complaints OR subject:"Spam complaint" OR subject:"feedback report")', 0, 50);
  } catch (e) {
    report.errors.push('complaints: ' + (e.message || e));
    return report;
  }
  threads.forEach(function (thread) {
    thread.getMessages().forEach(function (msg) {
      let raw = '';
      try { raw = msg.getRawContent() || ''; } catch (e) { raw = ''; }
      const isArf = /message\/feedback-report/i.test(raw) || /Feedback-Type:\s*abuse/i.test(raw);
      if (!isArf) return;
      const victim = (raw.match(/Original-Rcpt-To:\s*([^\s<>;]+)/i) || [])[1] ||
        (raw.match(/Final-Recipient:\s*rfc822;\s*([^\s<>;]+)/i) || [])[1] || '';
      if (!victim) return;
      const lead = findLeadByEmail_(victim);
      if (!lead) return;
      markComplaint_(lead, 'fbl', 'ARF feedback report received');
      report.complaints++;
    });
  });
  return report;
}

// ---------------------------------------------------------------------------
// Notifications
// ---------------------------------------------------------------------------

/**
 * Alerts the operator. Replies and complaints go out immediately and
 * individually (they are the signal the pilot is judged on); everything else is
 * batched to avoid inbox noise.
 */
function notifyOperator_(kind, lead, detail) {
  const to = normalizeEmail_(cfgGet_('notify_email') || cfgGet_('operator_email'));
  if (!to) return false;
  const urgent = ['reply', 'complaint', 'lint_block'].indexOf(kind) !== -1;
  if (!urgent) {
    const pending = allRows_(TABS.events).filter(function (r) { return String(r.type) === 'notify_deferred'; });
    if (pending.length < 25) {
      addRow_(TABS.events, {
        ts: iso_(), type: 'notify_deferred', lead_id: lead ? lead.lead_id : '',
        email: lead ? lead.email : '', source: kind,
        detail: truncate_((lead ? lead.email + ' — ' : '') + (detail || kind), 300), actor: ''
      });
      markDirty_(TABS.events);
      return true;
    }
    return false;
  }
  const subject = kind === 'reply' ? 'Reply received: ' + (lead.company || lead.email)
    : kind === 'complaint' ? 'Spam complaint — address suppressed'
      : 'Sequence blocked by content check';
  const body = [
    subject,
    '',
    'Lead: ' + (lead ? lead.email : '') + (lead && lead.company ? ' (' + lead.company + ')' : ''),
    'Detail: ' + (detail || ''),
    'At: ' + iso_(),
    '',
    'Open the workbook: ' + sheetUrl_()
  ].join('\n');
  return sendOperatorEmail_(subject, body);
}

/** Sends from the operator's own account (the client's mailbox is only for outreach). */
function sendOperatorEmail_(subject, body) {
  try {
    const to = normalizeEmail_(cfgGet_('notify_email') || cfgGet_('operator_email'));
    if (!to) return false;
    GmailApp.sendEmail(to, '[Bifro Outreach] ' + subject, body);
    return true;
  } catch (e) {
    logLine_('notify failed: ' + (e.message || e));
    return false;
  }
}

/** Digest of replies/opens/unsubscribes, sent by the daily job. */
function sendDailyDigest_() {
  const stats = reputationStats_();
  const seq = sequenceNames_().map(function (n) { return sequenceStats_(n); });
  const lines = [
    'Daily outreach digest — ' + fmt_(now_(), 'EEE d MMM yyyy'),
    '',
    'Leads: ' + getTab_(TABS.leads).rows.length,
    'Last 7 days: ' + stats.sent + ' sent · ' + stats.replies + ' replies (' + stats.replyRate + '%) · ' +
      stats.hardBounces + ' hard bounces (' + stats.bounceRate + '%) · ' +
      stats.unsubscribes + ' unsubscribes (' + stats.unsubscribeRate + '%) · ' +
      stats.complaints + ' complaints (' + stats.complaintRate + '%)',
    '',
    'Pipeline now:'
  ];
  seq.forEach(function (s) {
    lines.push('  • ' + s.sequence + ': ' + s.active + ' in sequence, ' + s.completed + ' completed, ' +
      s.sent + ' messages sent, next due ' + (s.nextDue ? fmt_(s.nextDue) : '—'));
  });
  lines.push('', 'Queue pending: ' + getTab_(TABS.queue).rows.filter(function (r) { return String(r.status) === 'Pending'; }).length);
  if (cfgBool_('automation_paused')) lines.push('', 'AUTOMATION IS PAUSED: ' + cfgGet_('pause_reason'));
  return sendOperatorEmail_('Daily digest', lines.join('\n'));
}
