/**
 * Bifro Outreach OS — Compliance.gs
 * CASL (Canada's Anti-Spam Legislation) controls:
 *   - consent basis capture + implied-consent expiry windows (s.10(9)-(14))
 *   - sender identification + physical mailing address in every message (s.6)
 *   - a working unsubscribe mechanism valid for 60 days (s.11(2)(a))
 *   - unsubscribe honoured immediately, far inside the 10-business-day limit (s.11(3))
 *   - an immutable consent/audit trail
 *
 * This module enforces the constraints; it does not give legal advice. The
 * implied-consent windows are tunable per client so a client's counsel can set
 * the numbers they are willing to stand behind.
 */

/** Implied-consent expiry for a basis, or null when consent does not expire. */
function consentExpiryDate_(basis, fromDate) {
  const cfgKey = {
    'Implied-BRR-Purchase': 'consent_months_purchase',
    'Implied-BRR-Inquiry': 'consent_months_inquiry',
    'Implied-Conspicuous': 'consent_months_conspicuous',
    'Implied-Referral': 'consent_months_referral'
  }[basis];
  const def = CONSENT_BASES[basis] || {};
  const months = cfgKey ? cfgNum_(cfgKey, def.months) : def.months;
  if (!months) return null;
  return addMonths_(fromDate || now_(), months);
}

/**
 * Decides whether a lead may be emailed right now.
 * Returns { ok, reason, expiry }.
 */
function consentCheck_(lead) {
  const basis = String(lead.consent_basis || '').trim();
  if (!basis || !CONSENT_BASES[basis]) {
    return { ok: false, reason: 'No recorded consent basis', expiry: null };
  }
  if (cfgBool_('require_express_consent') && basis !== 'Express') {
    return { ok: false, reason: 'Express consent required by configuration', expiry: null };
  }
  const start = parseDate_(lead.consent_date) || parseDate_(lead.created_at) || now_();
  const expiry = consentExpiryDate_(basis, start);
  if (!expiry) return { ok: true, reason: '', expiry: null };
  if (now_().getTime() > expiry.getTime()) {
    return {
      ok: false,
      reason: 'Implied consent (' + basis + ') expired ' + fmt_(expiry, 'yyyy-MM-dd'),
      expiry: expiry
    };
  }
  return { ok: true, reason: '', expiry: expiry };
}

/**
 * The single gate every outbound message must pass.
 * Returns { ok, reason, retryable }.
 */
function assertSendable_(lead) {
  const email = normalizeEmail_(lead.email);
  if (!email || !isEmail_(email)) return { ok: false, reason: 'Invalid email address' };
  if (bool_(lead.do_not_contact)) return { ok: false, reason: 'Marked do-not-contact' };
  if (DEAD_STATUSES.indexOf(String(lead.status)) !== -1) {
    return { ok: false, reason: 'Lead status is ' + lead.status };
  }
  if (!isBlank_(lead.unsubscribed_at)) return { ok: false, reason: 'Unsubscribed ' + lead.unsubscribed_at };
  if (!isBlank_(lead.bounced_at)) return { ok: false, reason: 'Bounced ' + lead.bounced_at };
  if (!isBlank_(lead.complained_at)) return { ok: false, reason: 'Spam complaint ' + lead.complained_at };
  if (sbIsSuppressed_(email)) return { ok: false, reason: 'On suppression list' };

  const consent = consentCheck_(lead);
  if (!consent.ok) {
    if (cfgBool_('strict_casl')) return { ok: false, reason: consent.reason };
    logEvent_('consent_warning', lead.lead_id, email, 'gate', consent.reason);
  }
  return { ok: true, reason: '' };
}

/** True when a lead's consent has lapsed (used to park leads instead of emailing them). */
function isConsentExpired_(lead) {
  const c = consentCheck_(lead);
  return !c.ok && !!c.expiry && c.reason.indexOf('expired') !== -1;
}

/** CASL s.6 identification block: who is sending, on whose behalf, and where they are. */
function caslFooterBlock_(lead) {
  const orgName = cfgGet_('org_name') || cfgGet_('from_name') || '[YOUR BUSINESS NAME]';
  const orgAddress = cfgGet_('org_address') || '[YOUR PHYSICAL MAILING ADDRESS]';
  const onBehalf = String(cfgGet_('on_behalf_of') || '').trim();
  const website = String(cfgGet_('org_website') || '').trim();
  const fromEmail = normalizeEmail_(cfgGet_('from_email'));

  const reason = 'You are receiving this because you previously contacted or did business with ' +
    orgName + ', or submitted your details through one of its forms or ads.';

  const lines = [];
  lines.push(escapeHtml_(reason));
  lines.push(escapeHtml_(orgName) + (website ? ' · ' + escapeHtml_(website) : ''));
  lines.push(escapeHtml_(orgAddress));
  if (onBehalf) lines.push('Sent on behalf of ' + escapeHtml_(onBehalf) + '.');
  return {
    reason: reason,
    orgName: orgName,
    orgAddress: orgAddress,
    onBehalf: onBehalf,
    fromEmail: fromEmail,
    html: lines.join('<br>'),
    text: [reason, orgName + (website ? ' · ' + website : ''), orgAddress].concat(onBehalf ? ['Sent on behalf of ' + onBehalf + '.'] : []).join('\n')
  };
}

/** Appends the CASL identification block + unsubscribe mechanism to a message body. */
function applyComplianceFooter_(bodyHtml, bodyText, unsubUrl) {
  const block = caslFooterBlock_({});
  const html =
    bodyHtml +
    '<div style="margin-top:28px;padding-top:14px;border-top:1px solid #e3e6ec;font-size:12px;line-height:1.6;color:#6b7280;">' +
    block.html +
    '<br><br><a href="' + escapeHtml_(unsubUrl) + '" style="color:#6b7280;">Unsubscribe</a>' +
    ' &middot; or reply with the word "unsubscribe" and you will be removed immediately.</div>';

  const text = bodyText + '\n\n---\n' + block.text +
    '\nUnsubscribe: ' + unsubUrl +
    '\n(or reply with the word "unsubscribe")';

  return { html: html, text: text };
}

// ---------------------------------------------------------------------------
// Audit trail
// ---------------------------------------------------------------------------

function logConsent_(email, action, basis, evidence, actor, channel, detail) {
  const tab = getTab_(TABS.consent);
  addRow_(TABS.consent, {
    ts: iso_(),
    email: normalizeEmail_(email),
    action: action,
    basis: basis || '',
    evidence: evidence || '',
    actor: actor || '',
    channel: channel || '',
    detail: detail || ''
  });
  markDirty_(TABS.consent);
}

function logEvent_(type, leadId, email, source, detail, actor) {
  addRow_(TABS.events, {
    ts: iso_(),
    type: type,
    lead_id: leadId || '',
    email: normalizeEmail_(email || ''),
    source: source || '',
    detail: truncate_(detail, 500),
    actor: actor || ''
  });
  markDirty_(TABS.events);
}

/** Records the client's written attestation that they hold consent for the imported list. */
function attestConsent_(text) {
  const who = actorEmail_();
  cfgSet_('consent_attested', 'TRUE');
  cfgSet_('attested_by', who);
  cfgSet_('attested_at', iso_());
  cfgSet_('attestation_text', truncate_(text, 1200));
  logConsent_('(list-wide)', 'Attestation', 'Mixed', 'client attestation', who, 'setup wizard', truncate_(text, 400));
  logEvent_('attestation', '', '', 'setup', 'Consent attested by ' + who, who);
  return true;
}

/**
 * Full compliance report: consent mix, expiring consents, unsubscribe latency,
 * and anything that would fail a CASL review.
 */
function complianceAudit() {
  const leads = getTab_(TABS.leads).rows.map(normalizeLead_);
  const mix = {};
  let expiringSoon = 0;
  let expired = 0;
  let missingConsentDate = 0;
  const blockers = [];

  leads.forEach(function (lead) {
    const basis = lead.consent_basis || '(none)';
    mix[basis] = (mix[basis] || 0) + 1;
    const c = consentCheck_(lead);
    if (c.expiry) {
      const days = Math.round((c.expiry.getTime() - now_().getTime()) / 86400000);
      if (days < 0) expired++;
      else if (days <= 45) expiringSoon++;
    }
    if (isBlank_(lead.consent_date)) missingConsentDate++;
  });

  if (!cfgBool_('consent_attested')) blockers.push('The client has not attested that they hold consent for this list.');
  CONFIG_REQUIRED.forEach(function (k) {
    if (isBlank_(cfgGet_(k))) blockers.push('Config "' + k + '" is empty.');
  });
  if (cfgBool_('strict_casl') && expired > 0) {
    blockers.push(expired + ' lead(s) have lapsed implied consent and are excluded from sending.');
  }

  const latency = unsubscribeLatency_();

  return {
    totalLeads: leads.length,
    consentMix: mix,
    expiringSoon: expiringSoon,
    expired: expired,
    missingConsentDate: missingConsentDate,
    attested: cfgBool_('consent_attested'),
    attestedBy: cfgGet_('attested_by'),
    attestedAt: cfgGet_('attested_at'),
    maxUnsubscribeLatencyHours: latency.maxHours,
    medianUnsubscribeLatencyHours: latency.medianHours,
    inside10BusinessDays: latency.insideSla,
    blockers: blockers
  };
}

/** Time between a click/reply-based unsubscribe and the suppression being recorded. */
function unsubscribeLatency_() {
  const events = getTab_(TABS.events).rows;
  const requests = events.filter(function (e) { return String(e.type) === 'unsubscribe_request'; });
  const done = events.filter(function (e) { return String(e.type) === 'unsubscribe'; });
  const hours = [];
  requests.forEach(function (req) {
    const match = done.find(function (d) { return normalizeEmail_(d.email) === normalizeEmail_(req.email); });
    if (!match) return;
    const a = parseDate_(req.ts);
    const b = parseDate_(match.ts);
    if (a && b) hours.push(hoursBetween_(a, b));
  });
  if (!hours.length) return { maxHours: 0, medianHours: 0, insideSla: true };
  hours.sort(function (x, y) { return x - y; });
  return {
    maxHours: round_(hours[hours.length - 1], 2),
    medianHours: round_(hours[Math.floor(hours.length / 2)], 2),
    insideSla: hours[hours.length - 1] < 240 // 10 business days
  };
}
