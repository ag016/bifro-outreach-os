/**
 * Bifro Outreach OS — Newsletter.gs
 * Broadcast campaigns: send instantly, or on a repeating cadence (bi-monthly,
 * monthly, weekly). A campaign never sends in one blast — the audience is
 * materialised into the Queue and paced by the newsletter throttle profile.
 *
 * Two routes out, decided per message by deliveryRouteFor_ in Sender.gs:
 *   - small list   → this mailbox, throttled (nothing to configure)
 *   - large list   → a provider API, once Config.newsletter_provider is set
 * The message is identical either way: same CASL footer, same mailto
 * unsubscribe, same reply-to, so replies and opt-outs keep landing in the
 * client's inbox where the mailbox scan finds them.
 *
 * NOTE for the 14_Seed campaign rows: `max_recipients` on the campaign row is
 * how many people one run may queue; the provider threshold is separate and
 * lives in Config.newsletter_provider_threshold.
 */

const NEWSLETTER_MODES = ['Instant', 'Weekly', 'Bi-Monthly', 'Monthly'];

function campaigns_() {
  return getTab_(TABS.newsletter).rows.filter(function (r) { return !isBlank_(r.campaign_id) || !isBlank_(r.name); });
}

function findCampaign_(idOrName) {
  const target = key_(idOrName);
  return campaigns_().find(function (c) {
    return key_(c.campaign_id) === target || key_(c.name) === target;
  }) || null;
}

function cadenceDays_(mode) {
  return { 'Weekly': 7, 'Bi-Monthly': 15, 'Monthly': 30, 'Instant': 0 }[String(mode)] || 15;
}

/** Enables a campaign: sets scheduling fields and the first/last run timestamps. */
function enableCampaign_(campaign, startAt) {
  if (!campaign) throw new Error('Campaign not found');
  campaign.enabled = 'TRUE';
  campaign.mode = campaign.mode || 'Instant';
  if (key_(campaign.mode) === 'instant') {
    campaign.status = 'Scheduled';
    campaign.next_run_at = iso_(startAt || now_());
  } else {
    const cadence = cadenceDays_(campaign.mode);
    if (isBlank_(campaign.next_run_at) || startAt) {
      campaign.next_run_at = iso_(startAt || addDays_(now_(), cadence));
    } else {
      const last = parseDate_(campaign.last_run_at);
      const next = last ? addDays_(last, cadence) : parseDate_(campaign.next_run_at);
      campaign.next_run_at = iso_(next && next.getTime() > now_().getTime() ? next : addDays_(now_(), cadence));
    }
    campaign.status = 'Active';
  }
  markDirty_(TABS.newsletter);
  flushTab_(TABS.newsletter);
  logEvent_('campaign_enabled', '', '', campaign.name, 'mode ' + campaign.mode + ', next run ' + campaign.next_run_at, actorEmail_());
  return campaign;
}

/** Sends a campaign right now (used by the menu "Send now"). */
function sendCampaignNow_(campaign) {
  if (!campaign) throw new Error('Campaign not found');
  campaign.enabled = 'TRUE';
  campaign.next_run_at = iso_(now_());
  campaign.status = 'Scheduled';
  markDirty_(TABS.newsletter);
  flushTab_(TABS.newsletter);
  return materializeCampaign_(campaign);
}

/** Runs all campaigns whose scheduled time has arrived (called by the daily job). */
function runDueCampaigns_() {
  const results = [];
  campaigns_().forEach(function (c) {
    if (!bool_(c.enabled)) return;
    if (key_(c.mode) === 'instant' && key_(c.status) !== 'scheduled') return;
    const due = parseDate_(c.next_run_at);
    if (!due || due.getTime() > now_().getTime()) return;
    results.push(materializeCampaign_(c));
  });
  flushTab_(TABS.newsletter);
  return results;
}

/**
 * Expands one campaign into queue rows: audience selection, consent + suppression
 * filtering, per-recipient scheduling.
 */
function materializeCampaign_(campaign) {
  const leadTab = getTab_(TABS.leads);
  const leads = leadTab.rows.map(normalizeLead_);
  const maxRecipients = num_(campaign.max_recipients, cfgNum_('newsletter_max_recipients', 2000));
  const report = {
    campaign: campaign.name,
    audience: 0,
    queued: 0,
    skippedSuppressed: 0,
    skippedStatus: 0,
    skippedConsent: 0,
    alreadyQueued: 0,
    lintScore: null,
    lintBlockers: [],
    errors: []
  };

  // Lint once, against a representative lead, before queueing hundreds of rows.
  const sample = leads.find(function (l) { return true; }) || sampleLead_();
  const preview = buildMessage_(sample, campaign.subject, campaign.body, { logId: 'newsletter-lint', isNewsletter: true });
  report.lintScore = preview.lint.score;
  report.lintBlockers = preview.lint.blockers;
  if (cfgBool_('strict_lint') && preview.lint.blockers.length) {
    campaign.status = 'Blocked';
    campaign.next_run_at = '';
    markDirty_(TABS.newsletter);
    logEvent_('campaign_blocked', '', '', campaign.name, preview.lint.blockers.join(' | '), '');
    notifyOperator_('lint_block', sample, 'Newsletter "' + campaign.name + '" blocked: ' + preview.lint.blockers.join(' | '));
    return report;
  }

  // "Send now" means now: the queue paces the send, the campaign does not wait.
  const base = nextWindowOpen_(now_()).getTime();
  const gapMs = Math.max(0, cfgNum_('newsletter_min_gap_seconds', 4)) * 1000;
  // Each materialisation is a distinct "run", so queue ids and the
  // already-sent guard stay unique across repeated bi-monthly sends.
  const runOrdinal = num_(campaign.runs, 0) + 1;

  leads.forEach(function (lead) {
    if (report.queued >= maxRecipients) return;
    if (campaign.segment && !segmentMatch_(lead, campaign.segment)) return;
    report.audience++;
    if (DEAD_STATUSES.indexOf(String(lead.status)) !== -1) { report.skippedStatus++; return; }
    if (sbIsSuppressed_(lead.email)) { report.skippedSuppressed++; return; }
    const sendable = assertSendable_(lead);
    if (!sendable.ok) {
      if (/consent/i.test(sendable.reason)) report.skippedConsent++; else report.skippedStatus++;
      return;
    }
    if (pendingQueueItem_(lead.lead_id, campaign.name, runOrdinal)) { report.alreadyQueued++; return; }
    if (alreadySentStep_(lead.lead_id, campaign.name, runOrdinal)) { report.alreadyQueued++; return; }

    const sendAt = new Date(base + report.queued * gapMs);
    addRow_(TABS.queue, {
      queue_id: queueIdFor_(lead.lead_id, campaign.name, runOrdinal),
      created_at: iso_(),
      send_at: iso_(nextWindowOpen_(sendAt)),
      source_type: 'newsletter',
      source_name: campaign.name,
      step: runOrdinal,
      lead_id: lead.lead_id,
      email: normalizeEmail_(lead.email),
      subject: campaign.subject,
      body: campaign.body,
      status: 'Pending',
      attempts: 0,
      error: '',
      updated_at: iso_()
    });
    report.queued++;
  });

  report.run = runOrdinal;
  campaign.runs = runOrdinal;
  campaign.sent_count = num_(campaign.sent_count, 0) + report.queued;
  campaign.last_run_at = iso_();
  if (key_(campaign.mode) === 'instant') {
    campaign.status = report.queued ? 'Queued' : 'Draft';
    campaign.next_run_at = '';
    campaign.enabled = 'FALSE';
  } else {
    campaign.status = 'Queued';
    const cadence = cadenceDays_(campaign.mode);
    campaign.next_run_at = iso_(addDays_(now_(), cadence));
  }
  markDirty_(TABS.newsletter);
  flushTab_(TABS.queue);
  flushTab_(TABS.newsletter);
  logEvent_('campaign_queued', '', '', campaign.name, JSON.stringify(report), actorEmail_());
  return report;
}

/** Flips campaigns to "Sent" once all of their queue rows have been processed. */
function closeFinishedCampaigns_() {
  const queue = getTab_(TABS.queue).rows;
  campaigns_().forEach(function (c) {
    if (key_(c.status) !== 'queued') return;
    const stillPending = queue.some(function (r) {
      return key_(r.source_type) === 'newsletter' && key_(r.source_name) === key_(c.name) && String(r.status) === 'Pending';
    });
    if (stillPending) return;
    c.status = key_(c.mode) === 'instant' ? 'Sent' : 'Active';
    markDirty_(TABS.newsletter);
    logEvent_('campaign_finished', '', '', c.name, 'status ' + c.status, '');
  });
  flushTab_(TABS.newsletter);
}

function campaignStats_(campaign) {
  const name = key_(campaign.name);
  const queue = getTab_(TABS.queue).rows.filter(function (r) { return key_(r.source_name) === name; });
  const log = logRows_().filter(function (r) { return key_(r.source_name) === name; });
  return {
    name: campaign.name,
    mode: campaign.mode,
    status: campaign.status,
    nextRun: campaign.next_run_at,
    lastRun: campaign.last_run_at,
    pending: queue.filter(function (r) { return String(r.status) === 'Pending'; }).length,
    sent: log.length,
    opens: sumBy_(log, function (r) { return r.open_count; }),
    clicks: sumBy_(log, function (r) { return r.click_count; }),
    unsubscribes: log.filter(function (r) { return !isBlank_(r.unsubscribed_at); }).length,
    bounceRate: pct_(log.filter(function (r) { return key_(r.bounce_type) === 'hard'; }).length, Math.max(1, log.length))
  };
}

/** Menu helper: adds a new campaign row with a sane template. */
function createCampaign_(name, mode, subject, body, segment) {
  const campaign = {
    campaign_id: 'C' + randomToken_(10),
    name: name,
    mode: mode || 'Bi-Monthly',
    subject: subject || '',
    body: body || '',
    segment: segment || '',
    cadence_days: cadenceDays_(mode || 'Bi-Monthly'),
    next_run_at: '',
    last_run_at: '',
    status: 'Draft',
    enabled: 'FALSE',
    sent_count: 0,
    notes: ''
  };
  addRow_(TABS.newsletter, campaign);
  markDirty_(TABS.newsletter);
  flushTab_(TABS.newsletter);
  return campaign;
}
