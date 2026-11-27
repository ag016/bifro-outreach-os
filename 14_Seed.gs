/**
 * Bifro Outreach OS — Seed.gs
 * The content that ships with the workbook. Written to be edited in the sheet:
 * plain text, merge tags, reply-based calls to action, no hype.
 *
 * The seeded sequence is a 14-day reactivation sprint: seven
 * emails over fourteen days to leads who enquired and never closed. The offer
 * language (one-word reply first, the prospect does the math out loud, no
 * pressure, easy exit) comes from the outreach script set and is deliberately
 * kept out of the spam-filter vocabulary.
 */

const SEED_SEQUENCE_NAME = '14 Day Reactivation';

const SEED_SEQUENCE = [
  {
    step: 1,
    gap_days: 0,
    thread: false,
    subject: 'your project from a while back',
    body: [
      'Hi {{first_name}},',
      '',
      'You got in touch with us at {{org_name}} a while back about {{category}} work — a quote, an estimate, or just a question — and we never finished that conversation.',
      '',
      'That one is on us. Things get busy here and follow-ups slip.',
      '',
      'So, one quick question: is that project still on the table?',
      '',
      'If it is, reply with the word QUOTE and I will pick it up exactly where we left off — no new forms, no starting over.',
      '',
      'If it is finished or you have moved on, reply NO and I will close the file and stop emailing you.',
      '',
      'Either answer is genuinely useful to me.',
      '',
      '{{sender_name}}',
      '{{org_name}}'
    ].join('\n')
  },
  {
    step: 2,
    gap_days: 2,
    thread: true,
    subject: 'Re: your project from a while back',
    body: [
      '{{first_name}} — one line in case this got buried.',
      '',
      'Still want to finish that {{category}} project?',
      '',
      'Reply QUOTE and I will pull your old details up. If it is a no, reply NO and you will not hear from me again.',
      '',
      '{{sender_name}}'
    ].join('\n')
  },
  {
    step: 3,
    gap_days: 2,
    thread: true,
    subject: 'Re: your project from a while back',
    body: [
      '{{first_name}},',
      '',
      'You might be wondering why I am reaching out after all this time.',
      '',
      'Two reasons. We have room in the schedule, and I would rather fill it with someone who already knows how we work than chase strangers.',
      '',
      'The second reason is that quotes go stale. Materials and labour do not get cheaper, so the number you were given back then is not the number you would get today, and it is worth knowing both.',
      '',
      'So a straight question: when you first looked at this, what made you pause — the price, the timing, or something we got wrong?',
      '',
      'Reply with a word or a sentence and I will answer it honestly.',
      '',
      '{{sender_name}}'
    ].join('\n')
  },
  {
    step: 4,
    gap_days: 2,
    thread: true,
    subject: 'Re: your project from a while back',
    body: [
      '{{first_name}},',
      '',
      'Here is exactly what happens if you reply QUOTE, so there is no mystery:',
      '',
      '1. I pull up your old details — what you asked about, and the quote we sent.',
      '2. I check what has changed since and whether there is a better option at the same budget.',
      '3. You get a fresh number in writing. No visit needed if you would rather not have one.',
      '4. You decide. If it is not for you, say so and I stop.',
      '',
      'That is the whole process. No repeated follow-ups after this, and no countdown clocks.',
      '',
      'Worth two minutes? Reply QUOTE.',
      '',
      '{{sender_name}}'
    ].join('\n')
  },
  {
    step: 5,
    gap_days: 3,
    thread: true,
    subject: 'Re: your project from a while back',
    body: [
      '{{first_name}},',
      '',
      'A thought, then I will get out of your inbox.',
      '',
      'Most people who went quiet on a quote did not say no. They got busy, the decision slid, and then it felt awkward to bring up again. If that is where you are, one reply is all it takes to get moving.',
      '',
      'Reply QUOTE and I will send the updated number. If you would rather talk it through, {{booking_url|reply with a time that works and I will call you}}.',
      '',
      '{{sender_name}}'
    ].join('\n')
  },
  {
    step: 6,
    gap_days: 3,
    thread: true,
    subject: 'Re: your project from a while back',
    body: [
      '{{first_name}},',
      '',
      'I am tidying up my follow-up list this week, so one last question: should your name stay on it?',
      '',
      'If the project is still live, reply QUOTE and I will give it priority this week.',
      '',
      'If not, reply NO and I will close it out properly and leave you alone.',
      '',
      'Either way, this is the last time I will ask.',
      '',
      '{{sender_name}}'
    ].join('\n')
  },
  {
    step: 7,
    gap_days: 2,
    thread: true,
    subject: 'Re: your project from a while back',
    body: [
      '{{first_name}},',
      '',
      'Closing the loop — I will stop here and will not email again.',
      '',
      'If the project comes back to life later, just reply to this thread. Your old details are one search away, and there is no awkwardness in picking it up again.',
      '',
      'Thanks for the original enquiry either way.',
      '',
      '{{sender_name}}',
      '{{org_name}}'
    ].join('\n')
  }
];

const SEED_NEWSLETTERS = [
  {
    name: 'Past Customers — Seasonal Check-in',
    mode: 'Bi-Monthly',
    subject: 'the one maintenance job people forget before winter',
    body: [
      'Hi {{first_name}},',
      '',
      'A short one from {{org_name}} — no pitch, just the thing we get called about most once the cold arrives.',
      '',
      'Before the first hard freeze, check the seams and seals you can reach from the inside. Water gets in through the smallest gap, freezes, expands, and turns a small fix into a bigger one.',
      '',
      'Two minutes with a flashlight saves most people a service call.',
      '',
      'If something does look off, reply to this email with a photo and we will tell you honestly whether it needs a visit or can wait until spring.',
      '',
      '{{sender_name}}',
      '{{org_name}}'
    ].join('\n'),
    segment: ''
  },
  {
    name: 'Referral Ask — Happy Customers',
    mode: 'Instant',
    subject: 'a quick favour (30 seconds)',
    body: [
      'Hi {{first_name}},',
      '',
      'Thanks again for choosing us — the project we did for you is still one we are proud of.',
      '',
      'If a neighbour or friend is thinking about the same work, we would be grateful for the introduction. A one-line reply with their name is all we need; we will not chase them if they are not interested.',
      '',
      'And if you would rather we kept this to email only, say the word and I will note it.',
      '',
      '{{sender_name}}',
      '{{org_name}}'
    ].join('\n'),
    segment: 'status=Closed - Won'
  }
];

// ---------------------------------------------------------------------------
// Seeding
// ---------------------------------------------------------------------------

function seedSequences_() {
  const tab = getTab_(TABS.steps);
  const existing = tab.rows.filter(function (r) { return key_(r.sequence) === key_(SEED_SEQUENCE_NAME); });
  if (existing.length) {
    // Repair step metadata but never overwrite wording the client has edited.
    SEED_SEQUENCE.forEach(function (s) {
      const row = existing.find(function (r) { return num_(r.step, 0) === s.step; });
      if (!row) return;
      if (isBlank_(row.gap_days)) row.gap_days = s.gap_days;
      if (isBlank_(row.enabled)) row.enabled = 'TRUE';
      if (isBlank_(row.thread_with_previous)) row.thread_with_previous = s.thread ? 'TRUE' : 'FALSE';
    });
    markDirty_(TABS.steps);
    return existing.length;
  }
  SEED_SEQUENCE.forEach(function (s) {
    addRow_(TABS.steps, {
      sequence: SEED_SEQUENCE_NAME,
      step: s.step,
      gap_days: s.gap_days,
      subject: s.subject,
      body: s.body,
      enabled: 'TRUE',
      thread_with_previous: s.thread ? 'TRUE' : 'FALSE',
      notes: s.step === 1 ? 'First touch: ask for a one-word reply, nothing else. Day gaps are days after the previous email.' : ''
    });
  });
  markDirty_(TABS.steps);
  return SEED_SEQUENCE.length;
}

function seedNewsletters_() {
  const tab = getTab_(TABS.newsletter);
  let added = 0;
  SEED_NEWSLETTERS.forEach(function (c) {
    const exists = tab.rows.some(function (r) { return key_(r.name) === key_(c.name); });
    if (exists) return;
    addRow_(TABS.newsletter, {
      campaign_id: 'C' + randomToken_(10),
      name: c.name,
      mode: c.mode,
      subject: c.subject,
      body: c.body,
      segment: c.segment,
      cadence_days: cadenceDays_(c.mode),
      next_run_at: '',
      last_run_at: '',
      status: 'Draft',
      enabled: 'FALSE',
      runs: 0,
      sent_count: 0,
      notes: c.mode === 'Instant' ? 'Send manually when you have happy customers to ask.' : 'Enable to run automatically on its cadence.'
    });
    added++;
  });
  markDirty_(TABS.newsletter);
  return added;
}

// ---------------------------------------------------------------------------
// Guide tab
// ---------------------------------------------------------------------------

const GUIDE_LINES = [
  ['BIFRO OUTREACH — HOW THIS WORKS'],
  [''],
  ['This workbook sends email as YOU, from your own Google Workspace address, to your own'],
  ['leads. Nothing is sent through a third-party mail server, so your domain reputation is'],
  ['what carries the message, and your daily sending limits are the only ceiling.'],
  [''],
  ['WHO RUNS WHAT'],
  ['This workbook is your own copy of the engine, and it is yours: the jobs that send your'],
  ['email were created by you, run as you, and send from your own address on your own quota.'],
  [''],
  ['The whole interface is the Bifro Outreach menu and the panel it opens: Connect, Run now,'],
  ['Pause / Resume, My details, Mark someone unsubscribed, Disconnect. You never have to'],
  ['type into a cell for the system to work — every tab is a record you can audit.'],
  [''],
  ['IF YOU WANT BIFRO TO HELP DIRECTLY'],
  ['Sharing this workbook with Bifro is a manual, optional step you do yourself, from the'],
  ['Share button at the top right: add the address we gave you and choose Editor. Nothing'],
  ['in this system can share the file for you, because the engine asks for no Drive'],
  ['permission at all. Their address is on your panel until you either add them or say'],
  ['no thanks, and removing them later is one click in the same dialog.'],
  [''],
  ['Opt-out is by reply to your own mailbox, and the footer link is a mailto. There is no'],
  ['public web endpoint at all, because only your workbook can write to your workbook.'],
  [''],
  ['Sending is deliberately paced and capped, and the volume ramp protects a new domain.'],
  [''],
  [''],
  [''],
  [''],
  ['THE TABS'],
  ['Leads              One row per contact. Paste your list into the Import tab instead of here.'],
  ['Sequence_Steps     Every email in the reactivation sequence. One row per step.'],
  ['Newsletter         Broadcast campaigns. Row per campaign, with a cadence.'],
  ['Queue              What is about to be sent. You never need to edit this.'],
  ['Send_Log           Everything already sent, with replies, bounces and complaints.'],
  ['Suppression        Addresses that must never be emailed again. Checked before every send.'],
  ['Consent_Log        The CASL audit trail: what consent basis, from where, when.'],
  ['Events             Low-level activity, useful when something looks wrong.'],
  ['Access_Requests    (Agency console only) Who has been invited and who has connected.'],
  ['Dashboard          Health, volume, replies, deliverability and compliance at a glance.'],
  ['Config             Settings. Anything you change here takes effect on the next run.'],
  [''],
  ['DAILY USE'],
  ['1. Paste new leads into the Import tab, then run  Leads ▸ Import.'],
  ['2. Update the Sequence_Steps wording if you want a different message.'],
  ['3. Once a week: run  Sending ▸ Process the queue now  and  Scan inbox now.'],
  ['4. Read the Dashboard. If it says PAUSED, the reason is written next to it.'],
  ['Everything else (queue processing, reply detection, bounces, campaigns) runs automatically'],
  ['on a five-minute trigger and a daily job.'],
  [''],
  ['HOW LEADS ENTER AND LEAVE A SEQUENCE'],
  ['Enters:  you run  Leads ▸ Enroll eligible leads.'],
  ['Leaves:  they reply  |  they unsubscribe  |  they bounce  |  they mark us as spam  |'],
  ['         they finish the last step  |  you set their status  |  implied consent lapses.'],
  ['Replies are detected from the mailbox itself. A reply always cancels the rest of the'],
  ['sequence — the whole point is to start a conversation, not to finish a schedule.'],
  [''],
  ['TIMING'],
  ['Steps are sent at the gap you set in Sequence_Steps (days after the previous email),'],
  ['inside your send window, on your chosen weekdays. Each lead gets a slightly different'],
  ['send time on purpose — identical intervals are a machine signature.'],
  [''],
  ['DELIVERABILITY RULES BUILT IN'],
  ['• Volume ramp: 25, 50, 75 ... up to your daily cap, then steady.'],
  ['• Daily, hourly and per-domain caps so one company never gets a burst.'],
  ['• Randomised gaps between sends and randomised minutes inside the window.'],
  ['• Plain-text alternative on every message, real MIME, no web fonts, no image walls.'],
  ['• List-Unsubscribe header (mailto) plus a visible footer link; a reply saying'],
  ['  "unsubscribe" is honoured within minutes. A content check blocks spam phrasing, URL'],
  ['  shorteners, unresolved placeholders and anything missing the unsubscribe footer.'],
  ['• Automatic safety pause if the 7-day bounce rate or complaint rate breaches your limits.'],
  [''],
  ['CASL — WHAT THIS SYSTEM ENFORCES'],
  ['• Every message identifies your business, carries your physical mailing address, and has a'],
  ['  working unsubscribe route: a footer link, the List-Unsubscribe header, or the word'],
  ['• Consent basis and the evidence for it are recorded per contact, and implied-consent'],
  ['  windows are tracked. When an implied window lapses the contact is parked, not emailed.'],
  ['• Unsubscribes take effect immediately — far inside the 10 business day requirement —'],
  ['  and the delay is measured and shown on the Dashboard.'],
  ['• The unsubscribe route keeps working indefinitely, so the 60-day rule is covered.'],
  ['• The mailing address in Config.org_address is mandatory: sending is blocked without it.'],
  ['This is a compliance *system*, not legal advice. Have your client confirm their consent'],
  ['basis and the implied-consent windows with their own counsel or privacy officer.'],
  [''],
  ['KNOWN LIMITATIONS, STATED HONESTLY'],
  ['• There is no open or click tracking, by design. Remote images and redirects are two of'],
  ['  the strongest bulk-mail signals there are, so replies are the metric to trust.'],
  ['• Unsubscribe is a mailto plus reply detection rather than an https one-click endpoint,'],
  ['  so a recipient clicks once more than they would elsewhere (RFC 8058 tradeoff).'],
  ['• A newsletter to a large list does not belong in any mailbox. Above'],
  ['  Config.newsletter_provider_threshold, campaigns route to a provider API instead.'],
  ['• Gmail consumer accounts cap at ~100 recipients/day; Workspace accounts at ~1,500.'],
  ['  The caps in Config are deliberately lower than both.'],
  [''],
  ['IF SOMETHING LOOKS WRONG'],
  ['1. Run  Run health check  — it names the fix for each failing item.'],
  ['2. Nothing sending?  Check the send window, the daily cap, and whether Config says PAUSED.'],
  ['3. Message blocked?  The reason is written in the Queue row and the Events tab.'],
  ['4. Bad bounce or complaint rate?  Automation pauses itself and emails you.'],
  ['5. Something structural broken?  Run  Repair workbook  — it rebuilds tabs and headers.'],
  [''],
  ['SETUP — AGENCY SIDE (once, in your own console workbook)'],
  ['1. Keep a master template with no client data in it. That is the workbook clients copy.'],
  ['2. Make a copy of the template as the console, open Extensions ▸ Apps Script, select'],
  ['   markAsOperatorConsole and press Run once. It is deliberately not on any menu, and the'],
  ['   flag lives in script properties, so it can never travel into a client copy.'],
  ['3. In the console: Deploy ▸ New deployment ▸ Web app — Execute as Me, access Anyone.'],
  ['   That one URL answers access-code checks and publishes the engine version.'],
  ['4. Agency console ▸ Set the template + console URL, and paste the template id and URL.'],
  ['5. Agency console ▸ Send an access request. It shares the template with that one address'],
  ['   and emails the copy link. Issuing it also turns on codes-are-required-to-connect.'],
  [''],
  ['SETUP — CLIENT SIDE (four clicks, about three minutes)'],
  ['1. They click Make my copy in the email. Google asks them to confirm a copy, and the'],
  ['   workbook lands in their own Drive. Nothing appears there that they did not create.'],
  ['2. They open the copy. A Start here tab tells them where to go.'],
  ['3. Menu ▸ Bifro Outreach ▸ 1. Connect my account. They fill in business name, mailing'],
  ['   address, from name and timezone, paste the access code, tick the consent'],
  ['   confirmation, and tick (or untick) the offer of support access for Bifro.'],
  ['4. They approve Google\'s permission screen. The script asks only for: send email as'],
  ['   them, read their mailbox (replies and bounces), and edit the one spreadsheet it'],
  ['   already belongs to them. Nothing else.'],
  ['5. Two automatic jobs are installed under their account and they land on the panel.'],
  ['   Connect stops with a clear message if the copy was made while signed in as an'],
  ['   address other than the one the code was issued to, because email can only leave the'],
  ['   account that owns the workbook.'],
  ['6. The permissions screen is for THEIR OWN script project, since they own the copy.'],
  [''],
  ['PAUSING, RESUMING AND DISCONNECTING'],
  ['Pause   stops every send immediately, from either side (their menu or yours).'],
  ['Resume  re-opens the queue where it left off.'],
  ['Disconnect (from their menu) removes their triggers and stops everything, leaving'],
  ['their spreadsheet and data untouched. They can also revoke access at'],
  ['myaccount.google.com/permissions, which stops sends just as effectively.'],
  [''],
  ['OPERATOR TASKS ONCE CLIENTS ARE LIVE'],
  ['• Support access is a manual share the client makes from their own Share button —'],
  ['  never something the code does. Ask for it, and their panel nags them until they'],
  ['  either confirm it or decline. Their triggers keep running as them either way.'],
  ['• Once they have shared it you can fix data, re-enroll, run the audit and patch the'],
  ['  engine, then have them run Connect again so engine_version is stamped. Nothing at'],
  ['  runtime depends on support access, so a client who declines is still fine.'],
  ['• Fixing an old copy: open it, Extensions ▸ Apps Script, paste the updated files, then'],
  ['  run Connect again so engine_version is stamped. The dashboard shows who is behind.'],
  ['• Before every campaign: run the CASL audit and check the Consent_Log.'],
];

function seedGuide_() {
  const sheet = ensureTab_(TABS.guide);
  sheet.clear();
  const width = 1;
  const values = GUIDE_LINES.map(function (r) {
    const out = r.slice(0, width);
    while (out.length < width) out.push('');
    return out;
  });
  sheet.getRange(1, 1, values.length, width).setValues(values);
  sheet.setColumnWidth(1, 900);
  sheet.getRange(1, 1).setFontWeight('bold');
  return values.length;
}
