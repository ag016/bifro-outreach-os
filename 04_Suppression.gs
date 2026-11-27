/**
 * Bifro Outreach OS — Suppression.gs
 * One place that decides "never email this address again", and every path that
 * can put an address there: one-click unsubscribe, reply-to-unsubscribe,
 * hard/soft bounces, spam complaints, manual blocks.
 */

const SB_INDEX = { map: null };

function sbIndex_() {
  if (SB_INDEX.map) return SB_INDEX.map;
  const map = {};
  getTab_(TABS.suppression).rows.forEach(function (r) {
    const email = normalizeEmail_(r.email);
    if (email) map[email] = r;
  });
  SB_INDEX.map = map;
  return map;
}

function sbInvalidate_() { SB_INDEX.map = null; }

/** True when an address is actively suppressed. Domain rules use "@domain.com". */
function sbIsSuppressed_(email) {
  const target = normalizeEmail_(email);
  if (!target) return false;
  const map = sbIndex_();
  const row = map[target];
  if (row && isRowActive_(row)) return true;
  const domain = emailDomain_(target);
  if (domain) {
    const domainRow = map['@' + domain];
    if (domainRow && isRowActive_(domainRow)) return true;
  }
  return false;
}

function isRowActive_(row) {
  if (row.active === undefined || row.active === null || row.active === '') return true;
  return bool_(row.active);
}

function sbReasonFor_(email) {
  const row = sbIndex_()[normalizeEmail_(email)];
  return row ? String(row.reason || '') : '';
}

function sbAdd_(email, reason, source, note) {
  const target = normalizeEmail_(email);
  if (!target || !isEmail_(target)) return null;
  const map = sbIndex_();
  const existing = map[target];
  if (existing) {
    existing.reason = reason || existing.reason;
    existing.added_at = iso_();
    existing.source = source || existing.source;
    existing.note = note || existing.note;
    existing.active = 'TRUE';
    markDirty_(TABS.suppression);
    return existing;
  }
  const row = {
    email: target,
    reason: reason || 'Manual',
    added_at: iso_(),
    source: source || '',
    note: note || '',
    active: 'TRUE'
  };
  addRow_(TABS.suppression, row);
  SB_INDEX.map = null;
  markDirty_(TABS.suppression);
  return row;
}

/** Re-enables an address (only for human-driven corrections, never automated). */
function sbRemove_(email, note) {
  const target = normalizeEmail_(email);
  const row = sbIndex_()[target];
  if (!row) return false;
  const hard = HARD_SUPPRESSION.indexOf(String(row.reason)) !== -1;
  row.active = 'FALSE';
  row.note = (row.note ? row.note + ' | ' : '') + 'Re-enabled ' + iso_() + ' by ' + actorEmail_() + (note ? ': ' + note : '');
  SB_INDEX.map = null;
  markDirty_(TABS.suppression);
  logEvent_('suppression_removed', '', target, 'manual', (hard ? 'HARD reason was ' : 'reason was ') + row.reason, actorEmail_());
  return true;
}

// ---------------------------------------------------------------------------
// Mutation paths
// ---------------------------------------------------------------------------

/**
 * The one function that marks a lead unsubscribed. Idempotent.
 * @returns {Object} { lead, already }
 */
function unsubscribeLead_(lead, source, detail) {
  if (!lead) return { lead: null, already: true };
  const email = normalizeEmail_(lead.email);
  const already = !isBlank_(lead.unsubscribed_at) || String(lead.status) === LEAD_STATUS.unsubscribed;

  sbAdd_(email, 'Unsubscribe', source || 'link', detail || '');
  if (!already) {
    updateLead_(lead, {
      status: LEAD_STATUS.unsubscribed,
      unsubscribed_at: iso_(),
      do_not_contact: 'TRUE',
      enrolled_sequence: '',
      next_action_at: ''
    });
    cancelPendingQueue_(lead.lead_id, 'Unsubscribed');
    stampLog_(lead.lead_id, { unsubscribed_at: iso_() });
    logEvent_('unsubscribe', lead.lead_id, email, source || 'link', detail || '', actorEmail_());
    logConsent_(email, 'Unsubscribe', lead.consent_basis, detail || '', email, source || 'link', 'CASL s.11 — suppressed immediately');
    notifyOperator_('unsubscribe', lead, detail || '');
  }
  return { lead: lead, already: already };
}

/** Records a bounce. Hard bounces suppress permanently; soft bounces escalate after 3 strikes. */
function markBounced_(lead, type, diagnostic, source) {
  if (!lead) return;
  const email = normalizeEmail_(lead.email);
  const isHard = key_(type) === 'hard';
  const softStrikes = num_(lead.soft_bounces, 0) + (isHard ? 0 : 1);

  if (isHard || softStrikes >= 3) {
    sbAdd_(email, isHard ? 'Bounce-Hard' : 'Bounce-Soft', source || 'dsn', truncate_(diagnostic, 200));
    updateLead_(lead, {
      status: LEAD_STATUS.bounced,
      bounced_at: iso_(),
      bounce_type: isHard ? 'Hard' : 'Soft x' + softStrikes,
      enrolled_sequence: '',
      next_action_at: ''
    });
    cancelPendingQueue_(lead.lead_id, 'Bounced');
    logEvent_('bounce', lead.lead_id, email, source || 'dsn', (isHard ? 'HARD ' : 'SOFT x' + softStrikes + ' ') + truncate_(diagnostic, 200), '');
  } else {
    updateLead_(lead, { soft_bounces: softStrikes, notes: appendNote_(lead.notes, 'Soft bounce ' + iso_() + ': ' + truncate_(diagnostic, 120)) });
    logEvent_('soft_bounce', lead.lead_id, email, source || 'dsn', truncate_(diagnostic, 200), '');
  }
  stampLog_(lead.lead_id, { bounce_type: isHard ? 'Hard' : 'Soft' });
}

/** Records a spam complaint (feedback loop). Never contact again. */
function markComplaint_(lead, source, detail) {
  if (!lead) return;
  const email = normalizeEmail_(lead.email);
  sbAdd_(email, 'Complaint', source || 'fbl', truncate_(detail, 200));
  updateLead_(lead, {
    status: LEAD_STATUS.complained,
    complained_at: iso_(),
    enrolled_sequence: '',
    next_action_at: ''
  });
  cancelPendingQueue_(lead.lead_id, 'Complaint');
  logEvent_('complaint', lead.lead_id, email, source || 'fbl', truncate_(detail, 200), '');
  notifyOperator_('complaint', lead, detail || '');
  checkReputation_('complaint');
}

function markConsentExpired_(lead) {
  if (!lead) return;
  updateLead_(lead, { status: LEAD_STATUS.consentExpired, enrolled_sequence: '', next_action_at: '' });
  cancelPendingQueue_(lead.lead_id, 'Consent expired');
  logEvent_('consent_expired', lead.lead_id, lead.email, 'audit', consentCheck_(lead).reason, '');
}

function appendNote_(existing, addition) {
  const base = String(existing || '').trim();
  return base ? truncate_(base + ' | ' + addition, 900) : addition;
}

/** Stamps a field on the most recent Send_Log row(s) for a lead (e.g. unsubscribe attribution). */
function stampLog_(leadId, patch) {
  const tab = getTab_(TABS.log);
  let touched = 0;
  for (let i = tab.rows.length - 1; i >= 0; i--) {
    const r = tab.rows[i];
    if (String(r.lead_id) !== String(leadId)) continue;
    Object.keys(patch).forEach(function (k) {
      if (isBlank_(r[k])) r[k] = patch[k];
    });
    touched++;
  }
  if (touched) markDirty_(TABS.log);
  return touched;
}

// ---------------------------------------------------------------------------
// Audits
// ---------------------------------------------------------------------------

function suppressionAudit_() {
  const rows = getTab_(TABS.suppression).rows.filter(function (r) { return bool_(r.active); });
  const byReason = {};
  rows.forEach(function (r) {
    const reason = String(r.reason || 'Unknown');
    byReason[reason] = (byReason[reason] || 0) + 1;
  });
  return { total: rows.length, byReason: byReason };
}

/** Cross-checks suppression against lead status and repairs drift in both directions. */
function reconcileSuppression() {
  const leads = getTab_(TABS.leads).rows.map(normalizeLead_);
  const repaired = [];
  leads.forEach(function (lead) {
    const suppressed = sbIsSuppressed_(lead.email);
    const dead = DEAD_STATUSES.indexOf(String(lead.status)) !== -1;
    if (suppressed && String(lead.status) !== LEAD_STATUS.unsubscribed && String(lead.status) !== LEAD_STATUS.bounced && String(lead.status) !== LEAD_STATUS.complained) {
      const reason = sbReasonFor_(lead.email);
      const status = reason === 'Complaint' ? LEAD_STATUS.complained
        : reason.indexOf('Bounce') === 0 ? LEAD_STATUS.bounced
          : reason === 'Unsubscribe' ? LEAD_STATUS.unsubscribed : LEAD_STATUS.suppressed;
      updateLead_(lead, { status: status, enrolled_sequence: '', next_action_at: '' });
      cancelPendingQueue_(lead.lead_id, 'Suppressed: ' + reason);
      repaired.push(lead.email + ' → ' + status);
    } else if (dead && !suppressed && lead.status !== LEAD_STATUS.consentExpired && lead.status !== LEAD_STATUS.closedWon && lead.status !== LEAD_STATUS.closedLost && lead.status !== LEAD_STATUS.notInterested) {
      sbAdd_(lead.email, 'Manual', 'reconcile', 'Lead status was ' + lead.status);
      repaired.push(lead.email + ' → added to suppression (' + lead.status + ')');
    }
  });
  flushAll_();
  return { repaired: repaired };
}
