/**
 * Bifro Outreach OS — Sequence.gs
 * The sequence engine: who is in a sequence, which step is next, when it is
 * due, and every reason a lead leaves the sequence.
 *
 * State machine (all on the Leads tab):
 *   New ──enroll──▶ In Sequence ──last step sent──▶ Sequence Complete
 *                        │
 *                        ├─ reply detected ──▶ Replied
 *                        ├─ unsubscribe ─────▶ Unsubscribed
 *                        ├─ bounce ──────────▶ Bounced
 *                        ├─ complaint ───────▶ Complained
 *                        └─ consent lapsed ──▶ Consent Expired
 *
 * One queue row exists per lead at a time, so a step's content is decided
 * the moment it becomes due — editing step 4 tomorrow still affects leads
 * that have not reached step 4 yet.
 */

function sequenceSteps_(sequence) {
  return getTab_(TABS.steps).rows
    .filter(function (r) { return key_(r.sequence) === key_(sequence) && (r.enabled === '' || r.enabled === undefined || bool_(r.enabled)); })
    .map(function (r) { return Object.assign({}, r, { step: num_(r.step, 0), gap_days: num_(r.gap_days, 1) }); })
    .sort(function (a, b) { return a.step - b.step; });
}

function stepFor_(sequence, stepNum) {
  return sequenceSteps_(sequence).find(function (s) { return s.step === num_(stepNum, 0); }) || null;
}

function sequenceNames_() {
  const seen = {};
  getTab_(TABS.steps).rows.forEach(function (r) {
    const name = String(r.sequence || '').trim();
    if (name) seen[name] = true;
  });
  return Object.keys(seen);
}

// ---------------------------------------------------------------------------
// Queue plumbing
// ---------------------------------------------------------------------------

function queueIdFor_(leadId, sourceName, step) {
  return 'Q' + sha256Hex_(leadId + '|' + sourceName + '|' + step).slice(0, 12);
}

function pendingQueueItem_(leadId, sourceName, step) {
  return getTab_(TABS.queue).rows.find(function (r) {
    return String(r.lead_id) === String(leadId) &&
      String(r.status) === 'Pending' &&
      key_(r.source_name) === key_(sourceName) &&
      num_(r.step, 0) === num_(step, 0);
  }) || null;
}

/** Idempotency guard: has this exact step already been sent to this lead? */
function alreadySentStep_(leadId, sourceName, step) {
  return getTab_(TABS.log).rows.some(function (r) {
    return String(r.lead_id) === String(leadId) &&
      String(r.status) === 'Sent' &&
      key_(r.source_name) === key_(sourceName) &&
      num_(r.step, 0) === num_(step, 0);
  });
}

/** Creates the pending queue row for an upcoming step. */
function enqueueStep_(lead, sequence, stepNum) {
  const step = stepFor_(sequence, stepNum);
  if (!step) return null;
  if (pendingQueueItem_(lead.lead_id, sequence, stepNum)) return null;
  if (alreadySentStep_(lead.lead_id, sequence, stepNum)) return null;

  const sendAt = nextSendTime_(lead, step.gap_days, stepNum);
  const item = {
    queue_id: queueIdFor_(lead.lead_id, sequence, stepNum),
    created_at: iso_(),
    send_at: iso_(sendAt),
    source_type: 'sequence',
    source_name: sequence,
    step: stepNum,
    lead_id: lead.lead_id,
    email: normalizeEmail_(lead.email),
    subject: step.subject,
    body: step.body,
    status: 'Pending',
    attempts: 0,
    error: '',
    updated_at: iso_()
  };
  addRow_(TABS.queue, item);
  markDirty_(TABS.queue);
  updateLead_(lead, {
    status: LEAD_STATUS.inSequence,
    enrolled_sequence: sequence,
    current_step: num_(stepNum, 1) - 1,
    next_action_at: item.send_at
  });
  logEvent_('queue_add', lead.lead_id, lead.email, sequence + ' #' + stepNum, 'due ' + item.send_at, '');
  return item;
}

/** After a sequence message is sent: advance state and queue the next step. */
function onSequenceStepSent_(lead, item) {
  if (key_(item.source_type) !== 'sequence') return;
  const sequence = String(item.source_name);
  const stepNum = num_(item.step, 1);
  const next = stepFor_(sequence, stepNum + 1);
  updateLead_(lead, { current_step: stepNum });

  if (!next) {
    updateLead_(lead, {
      status: LEAD_STATUS.complete,
      enrolled_sequence: '',
      next_action_at: ''
    });
    logEvent_('sequence_complete', lead.lead_id, lead.email, sequence, 'completed at step ' + stepNum, '');
    return;
  }
  enqueueStep_(lead, sequence, stepNum + 1);
}

/** Cancels every pending message for a lead. Returns how many were cancelled. */
function cancelPendingQueue_(leadId, reason) {
  const tab = getTab_(TABS.queue);
  let cancelled = 0;
  tab.rows.forEach(function (r) {
    if (String(r.status) !== 'Pending') return;
    if (String(r.lead_id) !== String(leadId)) return;
    r.status = 'Cancelled';
    r.error = truncate_(reason || 'Cancelled', 200);
    r.updated_at = iso_();
    cancelled++;
  });
  if (cancelled) {
    markDirty_(TABS.queue);
    logEvent_('queue_cancel', leadId, '', '', cancelled + ' pending message(s) cancelled: ' + (reason || ''), '');
  }
  return cancelled;
}

/**
 * Safety net: if a lead is in a sequence but has no pending queue row (queue
 * emptied by hand, crash mid-run, sequence edited), rebuild the next one.
 */
function refreshQueueFromSteps_() {
  const leads = getTab_(TABS.leads).rows.map(normalizeLead_);
  const rebuilt = [];
  leads.forEach(function (lead) {
    if (String(lead.status) !== LEAD_STATUS.inSequence) return;
    const sequence = String(lead.enrolled_sequence || '').trim();
    if (!sequence) return;
    const hasPending = getTab_(TABS.queue).rows.some(function (r) {
      return String(r.lead_id) === String(lead.lead_id) && String(r.status) === 'Pending';
    });
    if (hasPending) return;
    const nextStepNum = num_(lead.current_step, 0) + 1;
    const step = stepFor_(sequence, nextStepNum);
    if (!step) {
      updateLead_(lead, { status: LEAD_STATUS.complete, enrolled_sequence: '', next_action_at: '' });
      return;
    }
    if (enqueueStep_(lead, sequence, nextStepNum)) rebuilt.push(lead.email + ' #' + nextStepNum);
  });
  if (rebuilt.length) {
    logEvent_('queue_rebuilt', '', '', 'maintenance', rebuilt.length + ' item(s): ' + rebuilt.slice(0, 20).join(', '), '');
    flushTab_(TABS.leads);
    flushTab_(TABS.queue);
  }
  return rebuilt;
}

// ---------------------------------------------------------------------------
// Enrollment / exit
// ---------------------------------------------------------------------------

/**
 * Enrolls eligible leads into a sequence.
 * @param {Object} opts { sequence, limit, segment, dryRun, batch, includeReplied }
 * @returns {Object} report
 */
function enrollLeads_(opts) {
  opts = opts || {};
  const sequence = opts.sequence || sequenceNames_()[0];
  if (!sequence) throw new Error('No sequence found in the ' + TABS.steps + ' tab.');
  if (!stepFor_(sequence, 1)) throw new Error('Sequence "' + sequence + '" has no enabled step 1.');

  const leads = getTab_(TABS.leads).rows.map(normalizeLead_);
  const report = {
    sequence: sequence,
    considered: leads.length,
    enrolled: 0,
    skippedStatus: 0,
    skippedConsent: 0,
    skippedSuppressed: 0,
    skippedAlready: 0,
    skippedSegment: 0,
    parkedConsentExpired: 0,
    errors: []
  };

  const limit = opts.limit === undefined || opts.limit === null ? Infinity : num_(opts.limit, Infinity);

  leads.forEach(function (lead) {
    if (report.enrolled >= limit) return;
    if (opts.segment && !segmentMatch_(lead, opts.segment)) { report.skippedSegment++; return; }

    const status = String(lead.status);
    if (status === LEAD_STATUS.inSequence && key_(lead.enrolled_sequence) === key_(sequence)) {
      report.skippedAlready++;
      return;
    }
    const allowed = OPEN_STATUSES.indexOf(status) !== -1 ||
      (opts.includeReplied && status === LEAD_STATUS.replied) ||
      (opts.includeStatuses && opts.includeStatuses.indexOf(status) !== -1);
    if (!allowed) { report.skippedStatus++; return; }
    if (status === LEAD_STATUS.paused && key_(lead.enrolled_sequence) === key_(sequence)) {
      // resume an explicitly paused lead
      enqueueStep_(lead, sequence, num_(lead.current_step, 0) + 1);
      report.enrolled++;
      return;
    }

    if (sbIsSuppressed_(lead.email)) { report.skippedSuppressed++; return; }

    const consent = consentCheck_(lead);
    if (!consent.ok) {
      report.skippedConsent++;
      if (isConsentExpired_(lead)) {
        report.parkedConsentExpired++;
        if (!opts.dryRun) markConsentExpired_(lead);
      }
      return;
    }

    report.enrolled++;
    if (!opts.dryRun) {
      lead.current_step = 0;
      lead.enrolled_sequence = sequence;
      enqueueStep_(lead, sequence, 1);
      logEvent_('enroll', lead.lead_id, lead.email, sequence, 'basis ' + lead.consent_basis + ' via ' + (opts.batch || 'menu'), actorEmail_());
    }
  });

  if (!opts.dryRun) {
    flushTab_(TABS.leads);
    flushTab_(TABS.queue);
    logEvent_('enroll_batch', '', '', sequence, JSON.stringify(report), actorEmail_());
  }
  report.sequenceSteps = sequenceSteps_(sequence).length;
  return report;
}

/** Removes a lead from any sequence and records why. */
function exitSequence_(lead, reason, newStatus) {
  if (!lead) return;
  cancelPendingQueue_(lead.lead_id, reason || 'Exited sequence');
  updateLead_(lead, {
    enrolled_sequence: '',
    next_action_at: '',
    status: newStatus || LEAD_STATUS.notInterested
  });
  logEvent_('sequence_exit', lead.lead_id, lead.email, '', reason || '', actorEmail_());
}

/** Marks a lead as replied and stops everything pending for them. */
function markReplied_(lead, detail) {
  if (!lead) return;
  const first = isBlank_(lead.last_reply_at);
  cancelPendingQueue_(lead.lead_id, 'Reply received');
  updateLead_(lead, {
    status: LEAD_STATUS.replied,
    last_reply_at: iso_(),
    reply_count: num_(lead.reply_count, 0) + 1,
    enrolled_sequence: '',
    next_action_at: '',
    notes: first ? appendNote_(lead.notes, 'Replied ' + iso_()) : lead.notes
  });
  logEvent_('reply', lead.lead_id, lead.email, 'inbox', truncate_(detail, 300), '');
  if (first) notifyOperator_('reply', lead, detail || '');
}

// ---------------------------------------------------------------------------
// Segmentation
// ---------------------------------------------------------------------------

/**
 * Tiny, safe segment language for targeting.
 *   city=Toronto AND priority=A
 *   category~=hvac AND status!=Unsubscribed
 *   messages_sent>0
 * Operators: = != ~= (contains, case-insensitive) > < >= <= empty notempty
 */
function parseSegment_(expr) {
  const text = String(expr || '').trim();
  if (!text) return null;
  return text.split(/\s+AND\s+/i).map(function (clause) {
    const m = clause.match(/^\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*(>=|<=|!=|~=|=|>|<)\s*(.*?)\s*$/);
    if (!m) return { field: clause.trim(), op: 'notempty', value: '' };
    return { field: m[1], op: m[2], value: m[3].replace(/^["']|["']$/g, '') };
  });
}

function segmentMatch_(lead, expr) {
  const clauses = typeof expr === 'string' ? parseSegment_(expr) : expr;
  if (!clauses || !clauses.length) return true;
  return clauses.every(function (c) {
    const raw = lead[c.field];
    const actual = raw === undefined || raw === null ? '' : String(raw);
    const expected = String(c.value || '');
    switch (c.op) {
      case '=': return key_(actual) === key_(expected);
      case '!=': return key_(actual) !== key_(expected);
      case '~=': return actual.toLowerCase().indexOf(expected.toLowerCase()) !== -1;
      case '>': return num_(actual, 0) > num_(expected, 0);
      case '<': return num_(actual, 0) < num_(expected, 0);
      case '>=': return num_(actual, 0) >= num_(expected, 0);
      case '<=': return num_(actual, 0) <= num_(expected, 0);
      case 'empty': return isBlank_(actual);
      case 'notempty': return !isBlank_(actual);
      default: return true;
    }
  });
}

/** Preview of a sequence: how each step renders for a sample lead, plus lint. */
function previewSequence(sequence, sampleLead) {
  const steps = sequenceSteps_(sequence || sequenceNames_()[0]);
  const lead = sampleLead || getTab_(TABS.leads).rows.map(normalizeLead_)[0] || sampleLead_();
  const out = steps.map(function (s) {
    const built = buildMessage_(lead, s.subject, s.body, { logId: 'preview' });
    return {
      step: s.step,
      gap_days: s.gap_days,
      subject: built.subject,
      lint: built.lint,
      text: built.text
    };
  });
  return { sequence: sequence, steps: out };
}

function sampleLead_() {
  return {
    lead_id: 'LSAMPLE0001',
    email: 'sample@example.com',
    first_name: 'Alex',
    last_name: 'Nguyen',
    company: 'Sample Windows & Doors',
    city: 'Toronto',
    province: 'ON',
    category: 'Windows & Doors',
    website: 'https://example.com',
    status: LEAD_STATUS.new,
    consent_basis: 'Express',
    consent_date: iso_()
  };
}

function sequenceStats_(sequence) {
  const leads = getTab_(TABS.leads).rows.map(normalizeLead_);
  const inSeq = leads.filter(function (l) { return key_(l.enrolled_sequence) === key_(sequence) && String(l.status) === LEAD_STATUS.inSequence; });
  const completed = leads.filter(function (l) { return String(l.status) === LEAD_STATUS.complete; });
  const log = logRows_().filter(function (r) { return key_(r.source_name) === key_(sequence); });
  return {
    sequence: sequence,
    steps: sequenceSteps_(sequence).length,
    active: inSeq.length,
    completed: completed.length,
    sent: log.length,
    replies: leads.filter(function (l) { return String(l.status) === LEAD_STATUS.replied && !isBlank_(l.last_reply_at); }).length,
    replyRate: pct_(leads.filter(function (l) { return String(l.status) === LEAD_STATUS.replied; }).length, Math.max(1, log.length)),
    nextDue: inSeq.map(function (l) { return parseDate_(l.next_action_at); }).filter(Boolean).sort(function (a, b) { return a - b; })[0] || null
  };
}
