/**
 * Bifro Outreach OS — Config.gs
 * Constants, tab names, column headers and tunable defaults.
 *
 * Nothing in this file executes at load time; all values are plain declarations
 * so every other file can share them.
 */

const APP_NAME = 'Bifro Outreach OS';

/**
 * The engine version stamped into every workspace at connect time.
 *
 * WHY THIS EXISTS: a client owns their copy of the workbook, so a fix shipped
 * today reaches new clients only. The dashboard compares this constant against
 * the version the agency console publishes, which is how we see at a glance
 * which client copies are stale and need patching (Extensions ▸ Apps Script ▸
 * paste the updated files, or clasp push).
 *
 * Bump this on any change to sending, compliance or scheduling behaviour.
 */
const ENGINE_VERSION = '1.1.0';
const APP_VERSION = ENGINE_VERSION;

/** Tab names. Keep in sync with HEADERS below. */
const TABS = {
  guide: 'Guide',
  dashboard: 'Dashboard',
  leads: 'Leads',
  steps: 'Sequence_Steps',
  newsletter: 'Newsletter',
  queue: 'Queue',
  log: 'Send_Log',
  events: 'Events',
  suppression: 'Suppression',
  consent: 'Consent_Log',
  requests: 'Access_Requests',
  config: 'Config',
  importTab: 'Import'
};

/**
 * Ordered column headers, keyed by TAB NAME (not by a logical name) so that
 * HEADERS[TABS.leads] always resolves. Changing an order is a breaking change —
 * run "Repair workbook" afterwards.
 */
const HEADERS = {
  'Leads': [
    'lead_id', 'email', 'first_name', 'last_name', 'company', 'phone', 'city', 'province',
    'category', 'website', 'priority', 'source',
    'consent_basis', 'consent_date', 'consent_evidence', 'consent_expires_at',
    'status', 'do_not_contact', 'enrolled_sequence', 'current_step', 'next_action_at',
    'messages_sent', 'soft_bounces', 'last_sent_at', 'last_reply_at', 'last_thread_id',
    'open_count', 'click_count', 'reply_count',
    'unsubscribed_at', 'bounced_at', 'bounce_type', 'complained_at',
    'owner', 'import_batch', 'created_at', 'updated_at', 'notes'
  ],
  'Sequence_Steps': [
    'sequence', 'step', 'gap_days', 'subject', 'body', 'enabled', 'thread_with_previous', 'notes'
  ],
  'Newsletter': [
    'campaign_id', 'name', 'mode', 'subject', 'body', 'segment', 'cadence_days',
    'next_run_at', 'last_run_at', 'status', 'enabled', 'tracking_opens', 'tracking_clicks',
    'runs', 'sent_count', 'notes'
  ],
  'Queue': [
    'queue_id', 'created_at', 'send_at', 'source_type', 'source_name', 'step',
    'lead_id', 'email', 'subject', 'body',
    'status', 'attempts', 'sent_at', 'gmail_message_id', 'thread_id', 'error', 'updated_at'
  ],
  'Send_Log': [
    'log_id', 'sent_at', 'source_type', 'source_name', 'step', 'lead_id', 'email', 'name',
    'subject', 'gmail_message_id', 'thread_id', 'status',
    // open_count / click_* are historical: tracking was removed deliberately
    // (remote images and redirects are bulk-mail signals). New sends leave them 0.
    'open_count', 'first_open_at', 'click_count', 'last_click_at',
    'unsubscribed_at', 'bounce_type', 'error', 'transport'
  ],
  'Events': ['ts', 'type', 'lead_id', 'email', 'source', 'detail', 'actor'],
  'Suppression': ['email', 'reason', 'added_at', 'source', 'note', 'active'],
  'Consent_Log': ['ts', 'email', 'action', 'basis', 'evidence', 'actor', 'channel', 'detail'],
  'Access_Requests': [
    'request_id', 'created_at', 'client_email', 'company', 'contact_name', 'status',
    'code_hash', 'approved_at', 'sheet_id', 'webapp_url',    'sender_email', 'attests', 'notes'
  ],
  'Config': ['key', 'value', 'notes']
};

/** Lead lifecycle. Only "open" statuses are eligible to enter a sequence. */
const LEAD_STATUS = {
  new: 'New',
  inSequence: 'In Sequence',
  replied: 'Replied',
  complete: 'Sequence Complete',
  notInterested: 'Not Interested',
  closedWon: 'Closed - Won',
  closedLost: 'Closed - Lost',
  unsubscribed: 'Unsubscribed',
  bounced: 'Bounced',
  complained: 'Complained',
  suppressed: 'Suppressed',
  consentExpired: 'Consent Expired',
  paused: 'Paused'
};

/** Statuses that may be enrolled into (or continue) a sequence. */
const OPEN_STATUSES = [LEAD_STATUS.new, LEAD_STATUS.inSequence, LEAD_STATUS.paused];

/** Statuses never emailed again. */
const DEAD_STATUSES = [
  LEAD_STATUS.unsubscribed, LEAD_STATUS.bounced, LEAD_STATUS.complained,
  LEAD_STATUS.suppressed, LEAD_STATUS.consentExpired, LEAD_STATUS.notInterested,
  LEAD_STATUS.closedWon, LEAD_STATUS.closedLost
];

/**
 * CASL consent bases and the implied-consent window (months) applied before a
 * send is blocked. `null` = does not expire (express consent runs until withdrawn).
 * Windows are conventions drawn from CASL s.10(9)-(14): 24 months after a
 * purchase/business relationship, 6 months after an inquiry. Conspicuous
 * publication has no statutory expiry, so 24 months is used as a deliberately
 * conservative default. All of these are overridable per client in Config.
 */
const CONSENT_BASES = {
  'Express': { months: null, label: 'Express (form/opt-in)' },
  'Implied-BRR-Purchase': { months: 24, label: 'Implied — purchase in last 24 months' },
  'Implied-BRR-Inquiry': { months: 6, label: 'Implied — inquiry in last 6 months' },
  'Implied-Conspicuous': { months: 24, label: 'Implied — business address published' },
  'Implied-Referral': { months: 6, label: 'Implied — referral' }
};

/**
 * The exact words a client agrees to before any email may be sent. Kept as one
 * constant so the UI, the email and the audit record can never drift apart.
 */
const STANDARD_ATTESTATION = 'I confirm that every contact in this workspace was acquired through our own website, ads, phone, or in-person enquiries, and that we have the consent required under CASL to email them.';

/** Suppression reasons that are permanent and require an explicit human override to clear. */
const HARD_SUPPRESSION = ['Unsubscribe', 'Complaint', 'Bounce-Hard', 'Consent-Withdrawn', 'Manual'];

/** Default configuration. Anything here can be edited in the Config tab. */
const CONFIG_DEFAULTS = {
  // Identity
  role: 'client',                        // 'operator' (Bifro template) or 'client'
  from_name: '',                         // display name on outgoing mail
  from_email: '',                        // must be the authorised Workspace address
  reply_to: '',                          // usually == from_email
  org_name: '',                          // the client's business name (CASL identification)
  org_address: '',                       // REQUIRED by CASL: physical mailing address
  org_website: '',
  on_behalf_of: '',                      // e.g. "Bifro" when sending as an agency

  // People
  operator_email: '',                    // Bifro — the address the client may add as an editor
  notify_email: '',                      // reply/unsubscribe/bounce alerts

  // Timing
  timezone: 'America/Toronto',
  send_window_start: 8,
  send_window_end: 17,
  send_days: 'Mon,Tue,Wed,Thu,Fri',

  // Sequence pacing
  daily_cap: 150,
  hourly_cap: 60,
  per_run_cap: 20,
  max_run_seconds: 240,
  min_gap_seconds: 35,
  per_domain_daily_cap: 3,
  max_messages_per_lead_per_week: 2,

  // Newsletter pacing (engaged audience, so a faster profile is safe)
  newsletter_min_gap_seconds: 4,
  newsletter_per_run_cap: 60,
  newsletter_daily_cap: 600,
  newsletter_max_recipients: 2000,

  // Warmup
  warmup_mode: 'ON',
  warmup_start_date: '',

  // Compliance
  require_express_consent: 'FALSE',
  strict_casl: 'TRUE',
  consent_months_purchase: 24,
  consent_months_inquiry: 6,
  consent_months_conspicuous: 24,
  consent_months_referral: 6,
  scan_interval_minutes: 10,
  daily_digest: 'TRUE',
  consent_attested: 'FALSE',
  attested_by: '',
  attested_at: '',
  attestation_text: '',

  // Content
  booking_url: '',
  signature: '',

  // Content safety
  strict_lint: 'TRUE',
  // Open pixels and click redirects are deliberately NOT used: they are the
  // two most reliable ways to look like bulk mail, and Apps Script cannot even
  // return image bytes. Opt-out is by reply (see Config.unsubscribe_keyword_scan).
  unsubscribe_keyword_scan: 'TRUE',

  // Automation
  automation_paused: 'FALSE',
  pause_reason: '',
  auto_pause_bounce_rate: 5,
  auto_pause_complaint_rate: 0.3,
  auto_pause_min_sends: 20,   // rates below this sample size are noise, but one complaint in 20 is not

  // Access
  require_access_code: 'FALSE',  // TRUE = a client must hold a valid code before a workspace is created (see PROPS.requireCode)

  // Connection
  sheet_id: '',            // this workbook's own id (bound mode)
  operator_endpoint: '',   // the agency console's web app URL: access-code check + version manifest
  operator_email: '',      // the address the client adds as an editor by hand, for support
  // 'FALSE' | 'Requested' (client agreed, must add us from Share themselves) |
  // 'Granted' (client confirmed they have). Never set by script: sharing is a
  // Drive permission and this project asks for no Drive scope.
  support_access: 'FALSE',
  template_file_id: '',    // agency console only: the master workbook clients copy
  engine_version: '',      // stamped at connect, compared against the console
  request_id: '',
  connected_email: '',
  connected_at: '',
  disconnect_reason: '', // set on disconnect, cleared on the next connect
  last_scan_at: '',
  last_daily_at: '',
  last_error: '',
  last_error_at: '',

  // Newsletter delivery route
  // Empty provider = everything sends from this mailbox. Setting a provider
  // routes campaigns whose audience exceeds the threshold through that
  // provider's API instead, because a large recurring broadcast out of a
  // single mailbox is exactly what gets a domain flagged.
  newsletter_provider: '',            // '' | 'brevo' | 'listmonk'
  newsletter_provider_url: '',        // e.g. https://api.brevo.com/v3/smtp/email
  newsletter_provider_key: '',        // API key / token
  newsletter_provider_list_id: '',    // listmonk list id (optional)
  newsletter_provider_threshold: 300, // above this many recipients, use the provider
  newsletter_from_email: ''           // optional override for provider sends
};

/**
 * Script Properties: project-level state that does NOT travel with a copy of a
 * spreadsheet. That property is load-bearing — it is why a client's copy of
 * this code can never inherit the agency console's role.
 */
const PROPS = {
  singleSheet: 'sheet_id',     // the container this bound script belongs to
  operatorEmail: 'operator_email',   // which account may use the operator-only functions
  operatorEndpoint: 'operator_endpoint',
  timezone: 'timezone',
  requireCode: 'require_access_code',  // set by the agency as soon as it issues access codes
  role: 'role',                // 'operator' only in the agency's own deployment
  consolePingAt: 'console_ping_at',  // health check: when the console was last reachable
  consolePingOk: 'console_ping_ok',
  latestVersion: 'latest_engine_version',
  versionCheckedAt: 'latest_version_checked_at'
};

/** Keys the health check requires before automation may run. */
const CONFIG_REQUIRED = ['from_name', 'from_email', 'org_name', 'org_address'];

/** Email addresses that behave differently in deliverability terms (flagged, never auto-suppressed). */
const GENERIC_INBOX = ['info@', 'sales@', 'admin@', 'office@', 'hello@', 'contact@', 'service@', 'support@', 'noreply@', 'no-reply@', 'donotreply@'];

const SPAM_PHRASES = [
  'act now', 'apply now', 'buy now', 'call now', 'click below', 'click here', 'click now',
  'limited time', 'order now', 'risk free', 'risk-free', 'special promotion', 'this is not spam',
  'urgent', 'while supplies last', 'winner', 'you have been selected', 'congratulations you won',
  'make money', 'extra income', 'work from home', 'no cost', 'pure profit', 'double your',
  'cheap', 'discount', 'promise you', 'satisfaction guaranteed', 'no obligation', 'opt in',
  'cash bonus', 'credit card', 'pre-approved', 'lowest price', 'unsecured', 'amazing offer',
  'exclusive deal', 'instant quote', 'free access', 'free consultation', 'guarantee',
  'limited offer', 'best price', 'save big', 'why pay more', 'as seen on'
];

const URL_SHORTENERS = [
  'bit.ly', 'tinyurl.com', 't.co', 'goo.gl', 'ow.ly', 'is.gd', 'buff.ly', 'rebrand.ly',
  'cutt.ly', 'shorte.st', 'adf.ly', 'tiny.cc', 'rb.gy'
];
