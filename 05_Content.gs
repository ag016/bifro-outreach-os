/**
 * Bifro Outreach OS — Content.gs
 * Template rendering ({{merge_tags}}), HTML + plain-text message building,
 * link/open tracking injection, and the deliverability lint that runs before
 * anything is allowed to leave the outbox.
 */

/** Fallbacks so an empty merge tag never produces "Hi ,". */
const TAG_FALLBACKS = {
  first_name: 'there',
  last_name: '',
  company: 'your team',
  city: 'your area',
  category: 'your industry',
  website: '',
  phone: '',
  priority: '',
  source: '',
  sender_name: '',
  booking_url: ''
};

/** Builds the merge-tag context for a lead. */
function leadContext_(lead, extra) {
  const l = lead || {};
  const first = String(l.first_name || '').trim();
  const ctx = {
    first_name: first || TAG_FALLBACKS.first_name,
    last_name: String(l.last_name || '').trim(),
    full_name: (first + ' ' + String(l.last_name || '')).trim() || TAG_FALLBACKS.first_name,
    company: String(l.company || '').trim() || TAG_FALLBACKS.company,
    city: String(l.city || '').trim() || TAG_FALLBACKS.city,
    province: String(l.province || '').trim(),
    category: String(l.category || '').trim() || TAG_FALLBACKS.category,
    website: String(l.website || '').trim(),
    phone: String(l.phone || '').trim(),
    email: normalizeEmail_(l.email),
    priority: String(l.priority || '').trim(),
    source: String(l.source || '').trim(),

    sender_name: cfgGet_('from_name') || cfgGet_('org_name') || '',
    org_name: cfgGet_('org_name') || '',
    org_address: cfgGet_('org_address') || '',
    org_website: cfgGet_('org_website') || '',
    on_behalf_of: cfgGet_('on_behalf_of') || '',
    reply_to: normalizeEmail_(cfgGet_('reply_to') || cfgGet_('from_email')),
    from_email: normalizeEmail_(cfgGet_('from_email')),
    booking_url: cfgGet_('booking_url'),
    signature: cfgGet_('signature'),
    today: fmt_(now_(), 'MMMM d, yyyy'),
    unsubscribe_url: l.email ? unsubUrlFor_(l) : ''
  };
  return Object.assign(ctx, extra || {});
}

/**
 * Replaces {{tag}} / {{tag|fallback}} placeholders.
 * Unknown tags are replaced with their fallback or left as an empty string.
 */
function renderTemplate_(template, ctx) {
  if (template === null || template === undefined) return '';
  return String(template).replace(/\{\{\s*([a-zA-Z0-9_]+)\s*(?:\|\s*([^}]*))?\}\}/g, function (m, tag, fallback) {
    const key = String(tag).toLowerCase();
    let value = ctx && Object.prototype.hasOwnProperty.call(ctx, key) ? ctx[key] : undefined;
    if (value === undefined || value === null || value === '') {
      value = fallback !== undefined ? fallback : (Object.prototype.hasOwnProperty.call(TAG_FALLBACKS, key) ? TAG_FALLBACKS[key] : '');
    }
    return String(value);
  });
}

/**
 * The unsubscribe route for one lead: a mailto to the sending mailbox.
 *
 * WHY MAILTO AND NOT A WEB LINK
 * A web link needs a public endpoint, and only this client's own project can
 * write to this client's own workbook — so a shared endpoint could never record
 * an unsubscribe. Rather than run a deployment per client, opt-out is handled
 * the way CASL actually allows: a functioning, honoured unsubscribe route that
 * the operator can act on. A reply to this mailbox lands in the inbox, and the
 * mailbox scan marks "unsubscribe", "remove me", "stop" and friends
 * immediately (see Config.unsubscribe_keyword_scan and looksLikeUnsubscribe_).
 *
 * The tradeoff, stated plainly: Gmail only shows its own native Unsubscribe
 * button for an https one-click endpoint, so a mailto here means one extra
 * click for the recipient. In exchange there is no public attack surface, no
 * per-client deployment, and no tracking redirects in the message at all —
 * which is a deliverability gain.
 */
function unsubUrlFor_(lead) {
  const address = normalizeEmail_(cfgGet_('from_email') || sendingAddress_() || '');
  const leadId = String((lead && (lead.lead_id || leadId_(lead.email))) || '');
  const subject = leadId ? 'unsubscribe ' + leadId : 'unsubscribe';
  return 'mailto:' + address + '?subject=' + encodeURIComponent(subject);
}

/** The List-Unsubscribe header value (mailto only — no one-click POST claim). */
function listUnsubMailto_() {
  return unsubUrlFor_({});
}

// ---------------------------------------------------------------------------
// HTML <-> text
// ---------------------------------------------------------------------------

function looksLikeHtml_(s) {
  return /<\/?(p|br|div|span|a|ul|ol|li|strong|em|b|i|h[1-6]|table|img)\b/i.test(String(s || ''));
}

function textToHtml_(text) {
  const blocks = String(text || '').replace(/\r\n/g, '\n').split(/\n{2,}/);
  return blocks.map(function (block) {
    return '<p style="margin:0 0 14px;">' + escapeHtml_(block.trim()).replace(/\n/g, '<br>') + '</p>';
  }).join('');
}

function htmlToText_(html) {
  let s = String(html || '');
  s = s.replace(/<!--[\s\S]*?-->/g, '');
  s = s.replace(/<(script|style)[\s\S]*?<\/\1>/gi, '');
  s = s.replace(/<br\s*\/?>/gi, '\n');
  s = s.replace(/<\/(p|div|h[1-6]|li|tr|blockquote)>/gi, '\n\n');
  s = s.replace(/<li[^>]*>/gi, '- ');
  s = s.replace(/<[^>]+>/g, '');
  s = s.replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>').replace(/&quot;/gi, '"').replace(/&#39;/g, "'")
    .replace(/&middot;/gi, '·').replace(/&mdash;/gi, '—').replace(/&ndash;/gi, '–');
  s = s.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n');
  return s.trim();
}

/** Strips anything that could trigger a spam filter or break in a mail client. */
function sanitizeHtml_(html) {
  let s = String(html || '');
  const removed = [];
  s = s.replace(/<script[\s\S]*?<\/script>/gi, function () { removed.push('script'); return ''; });
  s = s.replace(/<iframe[\s\S]*?<\/iframe>/gi, function () { removed.push('iframe'); return ''; });
  s = s.replace(/<(form|input|button|embed|object|video|audio)[^>]*>/gi, function (m) { removed.push(m.replace(/[<>]/g, '').split(' ')[0]); return ''; });
  s = s.replace(/<link[^>]*>/gi, function () { removed.push('link'); return ''; });
  s = s.replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, function () { removed.push('event handler'); return ''; });
  s = s.replace(/(href|src)\s*=\s*("|')\s*(javascript|data|vbscript):[^"']*\2/gi, function () { removed.push('unsafe URL'); return ''; });
  return { html: s, removed: removed };
}

/**
 * Wraps body HTML in the email shell.
 * Deliberately plain: no web fonts, no background images, no footer graphics.
 */
function wrapEmailHtml_(bodyHtml, opts) {
  opts = opts || {};
  const preheader = opts.preheader ? '<div style="display:none;max-height:0;overflow:hidden;opacity:0;">' + escapeHtml_(opts.preheader) + '</div>' : '';
  return '<div style="font-family:-apple-system,\'Segoe UI\',Roboto,Helvetica,Arial,sans-serif;font-size:15px;line-height:1.62;color:#1b2538;max-width:600px;">' +
    preheader +
    bodyHtml +
    '</div>';
}

/**
 * Renders one message for one lead: merge tags, sanitising, compliance footer,
 * optional tracking. Returns { subject, html, text, lint, errors }.
 */
function buildMessage_(lead, templateSubject, templateBody, opts) {
  opts = opts || {};
  const ctx = leadContext_(lead);
  const subject = String(renderTemplate_(templateSubject, ctx) || '').replace(/\s+/g, ' ').trim();
  const rendered = renderTemplate_(templateBody, ctx);

  const asHtml = looksLikeHtml_(rendered);
  let bodyHtml = asHtml ? rendered : textToHtml_(rendered);
  let bodyText = asHtml ? htmlToText_(rendered) : String(rendered);

  const clean = sanitizeHtml_(bodyHtml);
  bodyHtml = clean.html;

  const unsubUrl = unsubUrlFor_(lead);
  const footered = applyComplianceFooter_(bodyHtml, bodyText, unsubUrl);
  bodyHtml = footered.html;
  bodyText = footered.text;

  // No open pixel, no click redirect. Both are removed deliberately: remote
  // images and redirects are two of the strongest bulk-mail signals there are,
  // and Apps Script cannot return image bytes anyway (see unsubUrlFor_).
  const applied = [];
  if (clean.removed.length) applied.push('sanitised:' + clean.removed.join('/'));

  const html = wrapEmailHtml_(bodyHtml, { preheader: opts.preheader || firstSentence_(bodyText) });
  const lint = lintContent_({ subject: subject, html: html, text: bodyText, isNewsletter: !!opts.isNewsletter });

  return {
    subject: subject,
    html: html,
    text: bodyText,
    lint: lint,
    applied: applied,
    errors: []
  };
}

function firstSentence_(text) {
  const flat = String(text || '').replace(/\s+/g, ' ').trim();
  const match = flat.match(/^.{20,140}?[.!?](\s|$)/);
  return match ? match[0].trim() : truncate_(flat, 140);
}

// ---------------------------------------------------------------------------
// Deliverability lint
// ---------------------------------------------------------------------------

/**
 * Does this text contain that hostname as an actual host?
 * Requires a boundary before it and a path/port/quote/space/end after it, so
 * `t.co` matches a real t.co link but never the `t.com` inside `client.com`.
 */
function hasDomain_(text, domain) {
  const pattern = '(^|[^a-z0-9.-])' + escapeRegex_(domain) + '($|[/:?#"\'\\s])';
  return new RegExp(pattern, 'i').test(String(text || ''));
}

/**
 * Scores a rendered message against cold-outreach deliverability practice.
 * Returns { score, blockers[], warnings[], notes[], metrics{} }.
 * Blockers stop the send when Config.strict_lint is TRUE.
 */
function lintContent_(msg) {
  const subject = String(msg.subject || '');
  const html = String(msg.html || '');
  const text = String(msg.text || '');
  const isNewsletter = !!msg.isNewsletter;
  const blockers = [];
  const warnings = [];
  const notes = [];
  const haystack = (subject + '\n' + text).toLowerCase();

  // --- CASL / legal blockers ------------------------------------------------
  if (!/unsubscribe/i.test(text)) blockers.push('No unsubscribe line in the message body (CASL s.11).');
  if (!/unsubscribe/i.test(html)) blockers.push('No unsubscribe link in the HTML part (CASL s.11).');
  if (isBlank_(cfgGet_('org_address'))) blockers.push('Config "org_address" is empty — CASL requires a physical mailing address.');
  if (isBlank_(cfgGet_('org_name'))) blockers.push('Config "org_name" is empty — CASL requires identifying the sender.');

  // --- Content blockers ----------------------------------------------------
  // Domain-boundary aware on purpose: a plain substring test flags "t.co"
  // inside "client.com" and "bit.ly" inside a longer hostname, which would
  // block perfectly ordinary mail (and did, until this test caught it).
  const shorteners = URL_SHORTENERS.filter(function (s) { return hasDomain_(haystack, s); });
  if (shorteners.length) blockers.push('URL shortener detected (' + shorteners.join(', ') + ') — use the real destination link.');
  if (/<img[^>]*src\s*=\s*["']?data:/i.test(html)) blockers.push('Inline (data:) image found — mail clients block these.');

  // --- Subject -------------------------------------------------------------
  const subjLen = subject.length;
  if (!subjLen) blockers.push('Empty subject line.');
  else {
    if (subjLen > 70) warnings.push('Subject is ' + subjLen + ' characters; Gmail truncates around 70.');
    if (subjLen < 3) warnings.push('Subject is very short.');
    if (subject === subject.toUpperCase() && /[A-Z]{4,}/.test(subject)) warnings.push('Subject is all caps.');
    if ((subject.match(/!/g) || []).length > 1) warnings.push('More than one exclamation mark in the subject.');
  }

  // --- Spam trigger phrases ------------------------------------------------
  const hits = SPAM_PHRASES.filter(function (p) { return haystack.indexOf(p) !== -1; });
  if (hits.length >= 3) blockers.push('Spam-filter phrases in this message: ' + hits.join(', '));
  else if (hits.length) warnings.push('Possible spam-filter phrasing: ' + hits.join(', '));

  if (/[A-Z]{6,}/.test(subject + ' ' + text)) warnings.push('A word in all caps — a common spam signal.');
  if (/\$\$\$|!!!|\?\?\?/.test(haystack)) blockers.push('Repeated punctuation ($$$, !!!, ???) is a strong spam signal.');

  // --- Links ---------------------------------------------------------------
  const linkMatches = html.match(/<a\s[^>]*href=["']https?:/gi) || [];
  const linkCount = linkMatches.length - (/(<a\s[^>]*href=["'][^"']*unsubscribe)/i.test(html) ? 1 : 0);
  if (linkCount > 5) warnings.push(linkCount + ' links in one message — keep it to 1-3.');
  if (linkCount === 0) notes.push('No links: ideal for a cold first touch.');
  if (!isNewsletter && /tracking|redirect|\?u=/.test(html)) notes.push('Click tracking is enabled on a cold sequence message; Gmail treats wrapped links with suspicion.');

  const imgCount = (html.match(/<img\b/gi) || []).length;
  const words = text.split(/\s+/).filter(Boolean).length;
  if (imgCount > 2 && words < 200) warnings.push('Image-heavy, text-light message (' + imgCount + ' images, ' + words + ' words).');
  if (/<img\b(?![^>]*\balt=)/i.test(html)) warnings.push('An image is missing alt text.');

  // --- Plain-text quality --------------------------------------------------
  if (text.length < 120) warnings.push('Plain-text part is very short (' + text.length + ' chars).');
  if (!isBlank_(text) && /\bTBD\b|\[\[|\{\{/.test(text)) blockers.push('Unresolved placeholder left in the message ({{tag}} or [[...]]).');
  if (text.split('\n').length < 3 && !isNewsletter) notes.push('Short, plain message: good for replies.');

  // --- Size ---------------------------------------------------------------
  const sizeKb = Math.round((html.length / 1024) * 10) / 10;
  if (sizeKb > 102) blockers.push('HTML is ' + sizeKb + 'KB — Gmail clips messages over 102KB.');
  else if (sizeKb > 60) warnings.push('HTML is ' + sizeKb + 'KB; keep it small.');

  if (/(\bfree\b)/i.test(subject) && /(\$\d|price|cost)/i.test(text) === false) notes.push('"free" in the subject of a cold email is a common filter trigger.');
  if (/(unsubscribe)/i.test(text) && !/because|previously|reason/i.test(text)) {
    warnings.push('Add a line explaining why they are receiving this (CASL + inbox-placement friendly).');
  }

  // --- Score --------------------------------------------------------------
  let score = 100;
  score -= blockers.length * 18;
  score -= warnings.length * 6;
  score -= notes.length * 1;
  score = Math.max(0, Math.min(100, score));

  return {
    score: score,
    grade: score >= 90 ? 'A' : score >= 80 ? 'B' : score >= 65 ? 'C' : score >= 50 ? 'D' : 'F',
    blockers: blockers,
    warnings: warnings,
    notes: notes,
    metrics: { subjectChars: subjLen, links: linkCount, images: imgCount, words: words, htmlKb: sizeKb, textChars: text.length }
  };
}

/** Convenience: lint a stored sequence step or newsletter as it would be rendered. */
function lintCampaignForLead_(lead, subject, body, opts) {
  return buildMessage_(lead, subject, body, Object.assign({ logId: 'lint' }, opts || {})).lint;
}

function lintSummaryText_(lint) {
  const parts = [];
  parts.push('score ' + lint.score + ' (' + lint.grade + ')');
  if (lint.blockers.length) parts.push('BLOCKERS: ' + lint.blockers.join(' | '));
  if (lint.warnings.length) parts.push('WARNINGS: ' + lint.warnings.join(' | '));
  return parts.join('\n');
}
