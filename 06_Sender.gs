/**
 * Bifro Outreach OS — Sender.gs
 * The only place that talks to Gmail.
 *
 * Deliverability rules enforced here:
 *   - one send gate for every message (paused, config complete, attestation,
 *     send window, daily/hourly caps, Gmail quota)
 *   - warmup ramp so a new sending pattern does not jump straight to full volume
 *   - per-recipient-domain cap so one company never receives a burst
 *   - randomised gap between sends and randomised send times inside the window
 *   - real MIME with a plain-text alternative and List-Unsubscribe headers
 *   - source-level reputation checks that can pause automation automatically
 */

/** Advanced Gmail service (needed for raw MIME + one-click unsubscribe headers). */
const GMAIL_STATE = { checked: false, advanced: false, profile: '' };

function advancedGmailAvailable_() {
  if (GMAIL_STATE.checked) return GMAIL_STATE.advanced;
  GMAIL_STATE.checked = true;
  try {
    if (typeof Gmail === 'undefined' || !Gmail.Users || !Gmail.Users.Messages) {
      GMAIL_STATE.advanced = false;
      return false;
    }
    const profile = Gmail.Users.getProfile('me');
    GMAIL_STATE.profile = profile ? profile.emailAddress : '';
    GMAIL_STATE.advanced = true;
  } catch (e) {
    GMAIL_STATE.advanced = false;
  }
  return GMAIL_STATE.advanced;
}

function sendingAddress_() {
  if (GMAIL_STATE.profile) return GMAIL_STATE.profile;
  const configured = normalizeEmail_(cfgGet_('from_email'));
  if (configured) return configured;
  try { return actorEmail_(); } catch (e) { return ''; }
}

// ---------------------------------------------------------------------------
// Caps, windows, quotas
// ---------------------------------------------------------------------------

function windowOpenNow_(d) {
  const when = d || now_();
  const days = String(cfgGet_('send_days') || 'Mon,Tue,Wed,Thu,Fri').split(',').map(function (s) { return key_(s).slice(0, 3); });
  const weekday = key_(Utilities.formatDate(when, tz_(), 'EEE'));
  if (days.indexOf(weekday) === -1) return false;
  const hour = Number(Utilities.formatDate(when, tz_(), 'H'));
  const start = cfgNum_('send_window_start', 8);
  const end = cfgNum_('send_window_end', 17);
  return hour >= start && hour < end;
}

function quotaRemaining_() {
  try {
    return Number(MailApp.getRemainingDailyQuota());
  } catch (e) {
    return 0;
  }
}

/** Warmup ramp: a gentle volume curve over the first days of use. */
const WARMUP_RAMP = [25, 50, 75, 100, 125, 150, 200, 250, 300, 400];

function warmupCap_() {
  if (key_(cfgGet_('warmup_mode')) !== 'on') return Infinity;
  const start = parseDate_(cfgGet_('warmup_start_date'));
  if (!start) return Infinity;
  const dayIndex = Math.floor((now_().getTime() - start.getTime()) / 86400000);
  if (dayIndex < 0) return 0;
  if (dayIndex >= WARMUP_RAMP.length) return Infinity;
  return WARMUP_RAMP[dayIndex];
}

function logRows_() { return getTab_(TABS.log).rows; }

function sendsToday_(sourceType) {
  const today = dateOnly_();
  return logRows_().filter(function (r) {
    if (String(r.status) !== 'Sent') return false;
    const d = parseDate_(r.sent_at);
    if (!d || dateOnly_(d) !== today) return false;
    if (sourceType && key_(r.source_type) !== key_(sourceType)) return false;
    return true;
  }).length;
}

function sendsSince_(ms) {
  const cutoff = now_().getTime() - ms;
  return logRows_().filter(function (r) {
    if (String(r.status) !== 'Sent') return false;
    const d = parseDate_(r.sent_at);
    return d && d.getTime() >= cutoff;
  }).length;
}

function sendsToDomainToday_(domain) {
  if (!domain) return 0;
  const today = dateOnly_();
  return logRows_().filter(function (r) {
    if (String(r.status) !== 'Sent') return false;
    if (emailDomain_(r.email) !== domain) return false;
    const d = parseDate_(r.sent_at);
    return d && dateOnly_(d) === today;
  }).length;
}

/** Total messages (any source) already sent to one lead in the last 7 days. */
function messagesToLeadThisWeek_(leadId) {
  const cutoff = now_().getTime() - 7 * 86400000;
  return logRows_().filter(function (r) {
    if (String(r.status) !== 'Sent' || String(r.lead_id) !== String(leadId)) return false;
    const d = parseDate_(r.sent_at);
    return d && d.getTime() >= cutoff;
  }).length;
}

function dailyCapFor_(sourceType) {
  if (key_(sourceType) === 'newsletter') {
    return Math.min(cfgNum_('newsletter_daily_cap', 600), cfgNum_('daily_cap', 150) * 4);
  }
  return Math.min(cfgNum_('daily_cap', 150), warmupCap_());
}

/** The single gate. Every message passes through it, including per-lead checks. */
function sendGate_(item) {
  if (cfgBool_('automation_paused')) {
    return { ok: false, reason: 'Automation paused: ' + (cfgGet_('pause_reason') || 'no reason recorded') };
  }
  const missing = cfgMissing_();
  if (missing.length) return { ok: false, reason: 'Config incomplete: ' + missing.join(', ') };
  if (!cfgBool_('consent_attested')) return { ok: false, reason: 'Consent attestation not recorded — open the dashboard and confirm it' };
  if (!windowOpenNow_()) return { ok: false, reason: 'Outside the send window' };

  const quota = quotaRemaining_();
  if (quota <= 0) return { ok: false, reason: 'Gmail daily sending quota exhausted' };

  const sourceType = item ? key_(item.source_type) : '';
  if (item) {
    if (sendsToday_(sourceType) >= dailyCapFor_(sourceType)) {
      return { ok: false, reason: 'Daily cap reached for ' + sourceType };
    }
    if (sendsSince_(3600000) >= cfgNum_('hourly_cap', 60)) return { ok: false, reason: 'Hourly cap reached' };
    const domain = emailDomain_(item.email);
    if (sendsToDomainToday_(domain) >= cfgNum_('per_domain_daily_cap', 3)) {
      return { ok: false, reason: 'Per-domain daily cap reached for ' + domain };
    }
    if (item.lead_id && messagesToLeadThisWeek_(item.lead_id) >= cfgNum_('max_messages_per_lead_per_week', 2)) {
      return { ok: false, reason: 'Weekly per-lead message limit reached' };
    }
  }
  return { ok: true, reason: '' };
}

/**
 * Next moment we are allowed to send, used to defer instead of failing.
 * Jumps a whole day at a time rather than stepping in 15-minute increments so
 * it stays cheap even when rescheduling thousands of queue rows.
 */
function nextWindowOpen_(from) {
  const start = cfgNum_('send_window_start', 8);
  const input = from === undefined || from === null ? now_()
    : (typeof from === 'number' || typeof from === 'string' ? new Date(from) : from);
  let t = new Date(input.getTime());
  for (let i = 0; i < 400; i++) {
    if (windowOpenNow_(t)) return t;
    const hour = Number(fmt_(t, 'H'));
    t = hour < start ? dateAtHour_(t, start, 0) : dateAtHour_(addDays_(t, 1), start, 0);
  }
  return t;
}

// ---------------------------------------------------------------------------
// Scheduling helpers
// ---------------------------------------------------------------------------

/**
 * When should the next step land? gap days + deterministic jitter, nudged into
 * the send window. Deterministic per (lead, step) so a crashed run reschedules
 * to the same slot instead of drifting.
 */
/**
 * When the next step should land: `gapDays` after now, placed at a minute slot
 * inside the send window that is derived from (lead, step) — so it is stable
 * across retries, and different for every lead, which keeps the send pattern
 * from looking like a machine.
 */
function nextSendTime_(lead, gapDays, step) {
  const base = now_();
  const gap = Math.max(0, num_(gapDays, 1));
  const start = cfgNum_('send_window_start', 8);
  const end = cfgNum_('send_window_end', 17);
  // Slots are per SECOND, not per minute: with a minute-wide slot two leads
  // collide roughly once per few hundred, and two identical timestamps are
  // exactly the machine signature the jitter exists to avoid.
  const windowSeconds = Math.max(1, Math.round((end - start) * 3600));
  const slot = stableHash_(String(lead.lead_id) + '|' + step, windowSeconds);

  // gap 0 means "start now" — the queue's throttle and gap pacing do the
  // staggering, so a freshly enrolled lead does not wait for tomorrow.
  if (gap <= 0) return new Date(base.getTime() - 1000);

  let when = new Date(dateAtHour_(addDays_(base, gap), start, 0).getTime() + slot * 1000);
  if (when.getTime() <= base.getTime()) {
    when = new Date(dateAtHour_(addDays_(base, 1), start, 0).getTime() + slot * 1000);
  }

  // Roll-over for weekends and out-of-window days. The lead's OWN second is
  // re-applied to the new day: snapping to the window start instead would put
  // every lead whose step lands on a Saturday at exactly 08:00 on Monday, which
  // is precisely the pattern the jitter exists to avoid.
  if (!windowOpenNow_(when)) {
    const openAt = nextWindowOpen_(when);
    when = new Date(dateAtHour_(openAt, start, 0).getTime() + slot * 1000);
    if (!windowOpenNow_(when)) {
      when = new Date(dateAtHour_(addDays_(openAt, 7), start, 0).getTime() + slot * 1000);
    }
  }
  return when;
}

// ---------------------------------------------------------------------------
// MIME construction
// ---------------------------------------------------------------------------

function rfc2047_(value) {
  const s = String(value || '');
  if (/^[\x20-\x7E]*$/.test(s)) return s;
  const bytes = Utilities.newBlob(s).getBytes();
  return '=?UTF-8?B?' + Utilities.base64Encode(bytes) + '?=';
}

function base64Wrapped_(bytes, width) {
  const b64 = Utilities.base64Encode(bytes);
  const line = width || 76;
  const out = [];
  for (let i = 0; i < b64.length; i += line) out.push(b64.slice(i, i + line));
  return out.join('\r\n');
}

function b64Part_(text) {
  return base64Wrapped_(Utilities.newBlob(String(text === null || text === undefined ? '' : text)).getBytes());
}

/**
 * Builds a standards-compliant multipart/alternative message.
 * Date and Message-ID are intentionally omitted so Gmail stamps them itself
 * (correct local-timezone offset and a valid, domain-aligned Message-ID).
 */
function buildRawMessage_(o) {
  const boundary = 'bifro-alt-' + randomToken_(20);
  const fromEmail = o.fromEmail;
  const headers = [];
  headers.push('From: ' + (o.fromName ? rfc2047_(o.fromName) + ' <' + fromEmail + '>' : fromEmail));
  headers.push('To: ' + (o.toName ? rfc2047_(o.toName) + ' <' + o.to + '>' : o.to));
  if (o.replyTo) headers.push('Reply-To: ' + o.replyTo);
  headers.push('Subject: ' + rfc2047_(o.subject));
  headers.push('MIME-Version: 1.0');
  // List-Unsubscribe carries a mailto only. Declaring
  // `List-Unsubscribe-Post: List-Unsubscribe=One-Click` would promise an https
  // one-click endpoint, and we deliberately do not run one (see unsubUrlFor_).
  if (o.listUnsub) headers.push('List-Unsubscribe: <' + o.listUnsub + '>');
  if (o.precedence) headers.push('Precedence: ' + o.precedence);
  if (o.inReplyTo) headers.push('In-Reply-To: ' + o.inReplyTo);
  if (o.references) headers.push('References: ' + o.references);
  if (o.autoSubmitted) headers.push('Auto-Submitted: ' + o.autoSubmitted);
  headers.push('Content-Type: multipart/alternative; boundary="' + boundary + '"');

  const body = [
    '',
    '--' + boundary,
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    b64Part_(o.text),
    '',
    '--' + boundary,
    'Content-Type: text/html; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    b64Part_(o.html),
    '',
    '--' + boundary + '--',
    ''
  ].join('\r\n');

  return headers.join('\r\n') + '\r\n' + body;
}

// ---------------------------------------------------------------------------
// Sending
// ---------------------------------------------------------------------------

/**
 * Sends one already-rendered message.
 * @param {Object} item queue row-ish: { email, lead, subject, html, text }
 * @returns {Object} { ok, messageId, threadId, error, transport }
 */
function sendMessage_(item) {
  const lead = item.lead || {};
  const to = normalizeEmail_(item.email);
  const fromEmail = sendingAddress_();
  const fromName = cfgGet_('from_name') || cfgGet_('org_name') || '';
  const replyTo = normalizeEmail_(cfgGet_('reply_to')) || fromEmail;
  const unsubUrl = unsubUrlFor_(lead);

  if (advancedGmailAvailable_()) {
    const raw = buildRawMessage_({
      to: to,
      toName: [lead.first_name, lead.last_name].filter(Boolean).join(' '),
      fromEmail: fromEmail,
      fromName: fromName,
      replyTo: replyTo,
      subject: item.subject,
      html: item.html,
      text: item.text,
      listUnsub: unsubUrl,
      precedence: key_(item.source_type) === 'newsletter' ? 'bulk' : '',
      inReplyTo: item.inReplyTo,
      references: item.references
    });
    const payload = { raw: Utilities.base64EncodeWebSafe(Utilities.newBlob(raw).getBytes()).replace(/=+$/, '') };
    if (item.threadId) payload.threadId = item.threadId;
    try {
      const res = Gmail.Users.Messages.send(payload, 'me');
      return { ok: true, messageId: res.id, threadId: res.threadId, transport: 'gmail-api' };
    } catch (e) {
      return { ok: false, error: 'Gmail API send failed: ' + (e && e.message ? e.message : e), transport: 'gmail-api' };
    }
  }

  // Fallback: no custom headers, so the plain-text unsubscribe reply still works.
  try {
    GmailApp.sendEmail(to, item.subject, item.text, {
      htmlBody: item.html,
      name: fromName,
      replyTo: replyTo
    });
    return { ok: true, messageId: '', threadId: item.threadId || '', transport: 'gmailapp' };
  } catch (e) {
    return { ok: false, error: 'GmailApp send failed: ' + (e && e.message ? e.message : e), transport: 'gmailapp' };
  }
}

/** Renders, lints, sends and records one queue item. */
function deliverQueueItem_(item, lead) {
  const build = buildMessage_(lead, item.subject, item.body, {
    logId: item.queue_id,
    isNewsletter: key_(item.source_type) === 'newsletter'
  });

  if (cfgBool_('strict_lint') && build.lint.blockers.length) {
    return { ok: false, blocked: true, error: 'Lint blocked: ' + build.lint.blockers.join(' | '), lint: build.lint };
  }

  // Follow-ups can land in the same thread as the previous email. The flag lives
  // on the step row (not the queue row) so editing a step changes future sends.
  let threadId = '';
  if (key_(item.source_type) === 'sequence') {
    const stepDef = stepFor_(item.source_name, item.step);
    if (stepDef && bool_(stepDef.thread_with_previous) && lead.last_thread_id) threadId = lead.last_thread_id;
  }

  // A large recurring broadcast belongs on a provider, not in a mailbox.
  const route = deliveryRouteFor_(item);
  const res = route === 'provider'
    ? deliverViaProvider_(item, lead, build)
    : sendMessage_({
      email: item.email,
      lead: lead,
      subject: build.subject,
      html: build.html,
      text: build.text,
      source_type: item.source_type,
      threadId: threadId
    });

  if (!res.ok) return { ok: false, error: res.error, lint: build.lint, transport: res.transport };

  recordSend_(item, lead, build, res);
  return { ok: true, messageId: res.messageId, threadId: res.threadId, lint: build.lint, transport: res.transport };
}

/** Appends the Send_Log row and stamps the lead. */
function recordSend_(item, lead, build, res) {
  // log_id is the queue_id so that tracking pixels/redirects (which carry the
  // queue_id) can be attributed back to this exact message.
  const log = {
    log_id: item.queue_id || ('M' + randomToken_(12)),
    sent_at: iso_(),
    source_type: item.source_type,
    source_name: item.source_name,
    step: item.step,
    lead_id: lead.lead_id,
    email: normalizeEmail_(item.email),
    name: [lead.first_name, lead.last_name].filter(Boolean).join(' '),
    subject: build.subject,
    gmail_message_id: res.messageId || '',
    thread_id: res.threadId || '',
    status: 'Sent',
    open_count: 0,
    click_count: 0,
    transport: res.transport || '',
    error: ''
  };
  addRow_(TABS.log, log);
  markDirty_(TABS.log);

  updateLead_(lead, {
    messages_sent: num_(lead.messages_sent, 0) + 1,
    last_sent_at: log.sent_at,
    last_thread_id: res.threadId || lead.last_thread_id || ''
  });
}

// ---------------------------------------------------------------------------
// The run loop
// ---------------------------------------------------------------------------

/**
 * Processes due queue items once. Safe to call from a trigger or the menu.
 * @param {Object} opts { maxRunSeconds, maxItems, ignoreWindow, dryRun }
 */
function processQueueNow(opts) {
  opts = opts || {};
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) return { skipped: 'Another run is in progress' };
  const started = now_().getTime();
  const result = { considered: 0, sent: 0, blocked: 0, skipped: 0, failed: 0, stopped: '', errors: [] };

  try {
    refreshQueueFromSteps_();

    const queueTab = getTab_(TABS.queue);
    const due = queueTab.rows.filter(function (r) {
      if (String(r.status) !== 'Pending') return false;
      const when = parseDate_(r.send_at);
      return when && when.getTime() <= now_().getTime();
    }).sort(function (a, b) {
      const av = parseDate_(a.send_at);
      const bv = parseDate_(b.send_at);
      return av - bv;
    });
    result.considered = due.length;

    const maxRunMs = (opts.maxRunSeconds || cfgNum_('max_run_seconds', 240)) * 1000;
    const maxItems = opts.maxItems || Infinity;
    let deferredFrom = -1;

    for (let i = 0; i < due.length; i++) {
      const item = due[i];
      if (result.sent + result.failed >= maxItems) { result.stopped = 'Item limit reached'; break; }
      if (now_().getTime() - started > maxRunMs) { result.stopped = 'Run time limit reached'; break; }

      const lead = findLeadById_(item.lead_id) || findLeadByEmail_(item.email);
      if (!lead) {
        item.status = 'Skipped';
        item.error = 'Lead not found';
        item.updated_at = iso_();
        result.skipped++;
        continue;
      }
      const leadObj = normalizeLead_(lead);
      const sendable = assertSendable_(leadObj);
      if (!sendable.ok) {
        item.status = 'Skipped';
        item.error = sendable.reason;
        item.updated_at = iso_();
        result.skipped++;
        logEvent_('queue_skip', lead.lead_id, lead.email, item.source_name, sendable.reason, '');
        continue;
      }

      const gate = sendGate_(item);
      if (!gate.ok) {
        result.stopped = gate.reason;
        if (handleGateStop_(gate, item, result) === 'defer') deferredFrom = i;
        break;
      }

      const outcome = deliverQueueItem_(item, leadObj);
      if (outcome.blocked) {
        item.status = 'Skipped';
        item.error = truncate_(outcome.error, 400);
        item.updated_at = iso_();
        result.blocked++;
        logEvent_('lint_block', lead.lead_id, lead.email, item.source_name, outcome.error, '');
        notifyOperator_('lint_block', leadObj, outcome.error);
        continue;
      }
      if (!outcome.ok) {
        item.attempts = num_(item.attempts, 0) + 1;
        item.error = truncate_(outcome.error, 400);
        item.updated_at = iso_();
        if (item.attempts >= 3) {
          item.status = 'Failed';
          logEvent_('send_failed', lead.lead_id, lead.email, item.source_name, outcome.error, '');
        }
        result.failed++;
        result.errors.push(lead.email + ': ' + outcome.error);
        continue;
      }

      item.status = 'Sent';
      item.sent_at = iso_();
      item.gmail_message_id = outcome.messageId || '';
      item.thread_id = outcome.threadId || '';
      item.updated_at = iso_();
      result.sent++;
      logEvent_('send', lead.lead_id, lead.email, item.source_name + ' #' + item.step, item.subject, '');

      onSequenceStepSent_(lead, item); // advances sequence state (no-op for newsletters)

      const gapMs = (key_(item.source_type) === 'newsletter'
        ? cfgNum_('newsletter_min_gap_seconds', 4)
        : cfgNum_('min_gap_seconds', 35)) * 1000;
      // Randomised gap: identical intervals are a machine signature.
      sleepMs_(gapMs + randomBetween_(0, gapMs * 0.6));
    }

    // When a cap stops the run, spread everything still due across upcoming
    // windows instead of leaving a pile of rows all stamped with the same time.
    if (deferredFrom !== -1) result.redistributed = redistributeDue_(due.slice(deferredFrom));

    flushTab_(TABS.queue);
    flushTab_(TABS.leads);
    flushTab_(TABS.log);

    if (result.sent > 0) checkReputation_('run');
    Object.keys(CACHE.tabs).forEach(function (n) { flushTab_(n); });
  } finally {
    try { lock.releaseLock(); } catch (e) { /* ignore */ }
  }
  return result;
}

/**
 * Places deferred items on separate minute slots across the send windows, a
 * whole window per day, so tomorrow's backlog is paced instead of bursting.
 */
function redistributeDue_(items) {
  const start = cfgNum_('send_window_start', 8);
  const end = cfgNum_('send_window_end', 17);
  const windowMinutes = Math.max(1, Math.round((end - start) * 60));
  const firstOpen = nextWindowOpen_(now_());
  const firstDay = dateAtHour_(firstOpen, start, 0);
  const nowMs = now_().getTime();
  let placed = 0;
  items.forEach(function (item) {
    if (String(item.status) !== 'Pending') return;
    const day = Math.floor(placed / windowMinutes);
    const minute = placed % windowMinutes;
    let when = new Date(dateAtHour_(addDays_(firstDay, day), start, 0).getTime() + minute * 60000);
    // Never schedule into the past: a short window can leave fewer slots than
    // there are items, so fall back to one-minute spacing from now.
    if (when.getTime() <= nowMs) when = new Date(nowMs + (placed + 1) * 60000);
    if (!windowOpenNow_(when)) when = nextWindowOpen_(when);
    item.send_at = iso_(when);
    item.updated_at = iso_();
    placed++;
  });
  if (placed) markDirty_(TABS.queue);
  return placed;
}

/** Decides what to do when the gate stops us: defer the item or leave it alone. */
function handleGateStop_(gate, item, result) {
  const deferrable = ['Outside the send window', 'Hourly cap reached', 'Gmail daily sending quota exhausted'];
  const isCap = /cap reached/i.test(gate.reason) || gate.reason.indexOf('quota') !== -1;
  if (deferrable.indexOf(gate.reason) !== -1 || /Daily cap reached/.test(gate.reason)) {
    item.error = 'Deferred: ' + gate.reason;
    return 'defer';
  }
  if (isCap) return 'defer';
  return 'stop';
}

// ---------------------------------------------------------------------------
// Newsletter delivery route: this mailbox, or a provider
// ---------------------------------------------------------------------------
//
// Reactivating 150 leads from a warm mailbox is the correct, standard use of a
// mailbox. Sending a recurring newsletter to hundreds or thousands of
// recipients from that same mailbox is the single fastest way to get a domain
// flagged — different job, different infrastructure. So the newsletter has two
// routes: below the threshold it stays on the mailbox (nothing to configure,
// which is right for a small list), and above it the message is handed to a
// provider's API on a sending domain set up for bulk.
//
// Either way the message itself is identical: same CASL footer, same mailto
// unsubscribe, same reply-to, so replies and opt-outs keep landing in the
// client's inbox and the normal mailbox scan keeps working.

function newsletterProvider_() { return key_(cfgGet_('newsletter_provider')); }

function providerConfigured_() {
  const p = newsletterProvider_();
  if (p !== 'brevo' && p !== 'listmonk') return false;
  return !isBlank_(cfgGet_('newsletter_provider_key'));
}

/** How many recipients this campaign's run was materialised for. */
function newsletterAudienceSize_(sourceName) {
  return getTab_(TABS.queue).rows.filter(function (r) {
    return key_(r.source_type) === 'newsletter' && key_(r.source_name) === key_(sourceName);
  }).length;
}

/**
 * 'provider' or 'mailbox'. Only newsletters are ever routed away, and only when
 * a provider is configured AND the audience is over the threshold. A threshold
 * of 0 means "always use the provider".
 */
function deliveryRouteFor_(item) {
  if (key_(item.source_type) !== 'newsletter') return 'mailbox';
  if (!providerConfigured_()) return 'mailbox';
  const threshold = num_(cfgGet_('newsletter_provider_threshold'), 300);
  if (threshold <= 0) return 'provider';
  return newsletterAudienceSize_(item.source_name) > threshold ? 'provider' : 'mailbox';
}

/**
 * Builds the provider request. Adding another provider is one case here.
 * @returns {Object} { url, headers, payload, idPath }
 */
function providerRequest_(provider, item, lead, build) {
  const key = String(cfgGet_('newsletter_provider_key') || '').trim();
  const fromEmail = normalizeEmail_(cfgGet_('newsletter_from_email') || cfgGet_('from_email') || sendingAddress_());
  const fromName = cfgGet_('from_name') || cfgGet_('org_name') || '';
  const replyTo = normalizeEmail_(cfgGet_('reply_to')) || fromEmail;
  const unsub = unsubUrlFor_(lead);
  const name = [lead.first_name, lead.last_name].filter(Boolean).join(' ');

  if (provider === 'brevo') {
    return {
      url: String(cfgGet_('newsletter_provider_url') || 'https://api.brevo.com/v3/smtp/email').trim(),
      headers: { 'api-key': key, accept: 'application/json' },
      payload: {
        sender: { email: fromEmail, name: fromName },
        to: [{ email: normalizeEmail_(item.email), name: name }],
        replyTo: { email: replyTo },
        subject: build.subject,
        htmlContent: build.html,
        textContent: build.text,
        // mailto only, same as the mailbox route. `List-Unsubscribe-Post`
        // (one-click) requires an https target, and there is no public endpoint
        // to POST to here, so declaring it would be a false promise.
        headers: { 'List-Unsubscribe': '<' + unsub + '>' }
      },
      idPath: 'messageId'
    };
  }

  if (provider === 'listmonk') {
    // Listmonk transactional endpoint. The key is "user:token" (basic auth).
    const base = String(cfgGet_('newsletter_provider_url') || '').trim().replace(/\/+$/, '');
    const auth = key.indexOf(':') === -1 ? '' : 'Basic ' + Utilities.base64Encode(key);
    return {
      url: base + '/api/tx',
      headers: auth ? { Authorization: auth } : {},
      payload: {
        subscriber_email: normalizeEmail_(item.email),
        subscriber_name: name,
        content_type: 'html',
        template: { subject: build.subject, body: build.html, content_type: 'html' }
      },
      idPath: ''
    };
  }

  return null;
}

/** Hands one rendered newsletter to the provider. Returns the usual send shape. */
function deliverViaProvider_(item, lead, build) {
  const provider = newsletterProvider_();
  const request = providerRequest_(provider, item, lead, build);
  if (!request || !request.url) {
    return { ok: false, error: 'Newsletter provider is misconfigured (' + provider + ') — falling back would send a broadcast from the mailbox, so this was stopped instead.' };
  }
  const headers = Object.assign({ 'Content-Type': 'application/json' }, request.headers || {});
  try {
    const res = UrlFetchApp.fetch(request.url, {
      method: 'post',
      contentType: 'application/json',
      headers: headers,
      payload: JSON.stringify(request.payload),
      muteHttpExceptions: true
    });
    const code = res.getResponseCode();
    const text = res.getContentText() || '';
    if (code < 200 || code > 299) {
      return { ok: false, error: 'Provider refused the message (HTTP ' + code + '): ' + truncate_(text, 300) };
    }
    let messageId = '';
    try { messageId = String((JSON.parse(text) || {})[request.idPath] || ''); } catch (e) { messageId = ''; }
    return { ok: true, messageId: messageId, transport: 'provider:' + provider };
  } catch (e) {
    return { ok: false, error: 'Provider request failed: ' + ((e && e.message) || e) };
  }
}

/** Menu action: prove the provider route works before a real campaign needs it. */
function menuTestNewsletterProvider() {
  const ui = safeUi_();
  if (!providerConfigured_()) {
    ui.alert('No provider configured',
      'Set Config.newsletter_provider to "brevo" or "listmonk", plus newsletter_provider_key. Leave it empty to send every campaign from this mailbox instead.',
      ui.ButtonSet.OK);
    return;
  }
  const to = normalizeEmail_(ui.prompt('Test the provider', 'Send one test message through ' + newsletterProvider_() + ' to which address?\n\nDo NOT use a real lead.', ui.ButtonSet.OK_CANCEL).getResponseText());
  if (!to) return;
  const lead = { lead_id: 'test', email: to, first_name: 'Test', last_name: '' };
  const build = buildMessage_(lead, 'Provider test — ' + cfgGet_('org_name'), 'This is a test of the newsletter provider route. If you are reading it, ' + newsletterProvider_() + ' is wired up correctly and campaigns above ' + cfgGet_('newsletter_provider_threshold') + ' recipients will go this way.', { isNewsletter: true });
  const res = deliverViaProvider_({ email: to, source_type: 'newsletter', source_name: 'provider-test', step: 0 }, lead, build);
  ui.alert('Provider test',
    (res.ok ? 'Accepted by ' + newsletterProvider_() + (res.messageId ? ' (id ' + res.messageId + ')' : '') : 'Failed: ' + res.error) +
    '\n\nCheck the address it was sent to, and check the unsubscribe route in it works.',
    ui.ButtonSet.OK);
}

// ---------------------------------------------------------------------------
// Reputation guardrails
// ---------------------------------------------------------------------------

/** Rolling 7-day rates; can auto-pause automation before the domain is harmed. */
function reputationStats_() {
  const cutoff = now_().getTime() - 7 * 86400000;
  const rows = logRows_().filter(function (r) {
    const d = parseDate_(r.sent_at);
    return d && d.getTime() >= cutoff;
  });
  const sent = rows.length;
  const hardBounces = rows.filter(function (r) { return key_(r.bounce_type) === 'hard'; }).length;
  const unsubs = rows.filter(function (r) { return !isBlank_(r.unsubscribed_at); }).length;
  const leads = getTab_(TABS.leads).rows.map(normalizeLead_);
  const complaints = leads.filter(function (l) {
    const d = parseDate_(l.complained_at);
    return d && d.getTime() >= cutoff;
  }).length;
  const replies = leads.filter(function (l) {
    const d = parseDate_(l.last_reply_at);
    return d && d.getTime() >= cutoff;
  }).length;
  return {
    windowDays: 7,
    sent: sent,
    hardBounces: hardBounces,
    complaints: complaints,
    unsubscribes: unsubs,
    replies: replies,
    bounceRate: pct_(hardBounces, sent),
    complaintRate: pct_(complaints, sent),
    unsubscribeRate: pct_(unsubs, sent),
    replyRate: pct_(replies, sent)
  };
}

/**
 * Pauses automation when the sending domain's reputation metrics breach the
 * configured limits. Google's own guidance treats a 0.1% complaint rate as the
 * ceiling; the default here is 0.3% to allow a little room.
 */
function checkReputation_(trigger) {
  const stats = reputationStats_();
  const reasons = [];
  const minSends = cfgNum_('auto_pause_min_sends', 20);
  if (stats.sent >= minSends && stats.bounceRate > cfgNum_('auto_pause_bounce_rate', 5)) {
    reasons.push('hard bounce rate ' + stats.bounceRate + '% (limit ' + cfgNum_('auto_pause_bounce_rate', 5) + '%)');
  }
  if (stats.sent >= minSends && stats.complaintRate > cfgNum_('auto_pause_complaint_rate', 0.3)) {
    reasons.push('spam complaint rate ' + stats.complaintRate + '% (limit ' + cfgNum_('auto_pause_complaint_rate', 0.3) + '%)');
  }
  if (!reasons.length) return { paused: false, stats: stats };

  if (!cfgBool_('automation_paused')) {
    cfgSet_('automation_paused', 'TRUE', 'Auto-paused ' + iso_());
    cfgSet_('pause_reason', 'Automatic safety pause: ' + reasons.join('; ') + ' (trigger: ' + trigger + ')');
    logEvent_('auto_pause', '', '', 'reputation', reasons.join('; '), '');
    sendOperatorEmail_(
      'Outreach paused automatically — ' + reasons.join('; '),
      'Automation on "' + cfgGet_('org_name') + '" has been paused automatically.\n\n' +
      'Last 7 days: ' + stats.sent + ' sent, ' + stats.hardBounces + ' hard bounces, ' +
      stats.complaints + ' complaints, ' + stats.unsubscribes + ' unsubscribes, ' + stats.replies + ' replies.\n' +
      'Reasons: ' + reasons.join('; ') + '\n\n' +
      'Review the Send_Log and Suppression tabs, then resume from the Bifro Outreach menu.'
    );
  }
  return { paused: true, stats: stats, reasons: reasons };
}

function pauseAutomation_(reason) {
  cfgSet_('automation_paused', 'TRUE');
  cfgSet_('pause_reason', reason || 'Paused manually by ' + actorEmail_());
  logEvent_('pause', '', '', 'manual', reason || '', actorEmail_());
}

function resumeAutomation_() {
  cfgSet_('automation_paused', 'FALSE');
  cfgSet_('pause_reason', '');
  logEvent_('resume', '', '', 'manual', 'Resumed by ' + actorEmail_(), actorEmail_());
}
