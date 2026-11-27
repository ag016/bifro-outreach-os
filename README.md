# Bifro Outreach OS

An outreach engine that runs entirely inside a spreadsheet the **client** owns.

The client duplicates a template once, clicks one button, approves a permissions screen, and
from then on everything they touch is a dialog inside their own file. The sequences, the
newsletter, the suppression list, the CASL audit trail and the daily send loop all run on
*their* Apps Script project, sending from *their* mailbox.

```
Agency                          Client
──────                          ──────
builds the template    ──►      File ▸ Make a copy
                                Extensions ▸ Bifro Outreach ▸ 1. Connect my account
                                approves Google's permission screen
                                (optional) Share ▸ add Bifro ▸ Editor
       ◄──────────────────────  dashboard opens, sends start with "Run now"
```

No third-party app, no hosted page of ours, no password to invent, no script to paste, and no
file appearing in their Drive that they didn't create themselves.

---

## Why the client owns the copy

Three documented Google behaviours decide this architecture. All three are verified on
Google's own docs, not inferred:

| Behaviour | Consequence |
|---|---|
| Installable triggers always run as the account that created them | A client-installed trigger fires unattended, forever, as the client. No shared secret, no scheduling service, no login from us. |
| A container-bound script uses the container file's owner/viewer/editor access list | Editor access on their sheet means we can open and patch their copy of the script. |
| Copying a container file copies the bound script; the container owner owns the new project | The consent screen shows **their** project. On a Workspace domain that is an internal app, so the "Google hasn't verified this app" wall usually never appears and no IT allowlist ticket is needed for a third party. |

That last row is the real argument. The capability is identical to a hosted model; what changes
is that the client is authorising their own script rather than a vendor's. Mail also genuinely
leaves their domain, so SPF/DKIM align and their real quota is the ceiling.

**The costs, stated plainly:**

1. **Copies freeze.** A deliverability fix reaches the template but not existing clients until
   their copy is patched (see *Updating a live client*). That is a per-client act, and the
   scaling answer is automating it through the Apps Script API.
2. **Editor access is a manual step and a data obligation.** Sharing is a Drive permission, and
   this project asks for **no Drive scope**, so nothing in the engine can share the file on the
   client's behalf — they do it themselves from their own Share button, or not at all. At
   runtime their triggers need nothing from us, so declining costs them nothing but our help.
   When we are an editor we can see their lead data, which is a handling obligation, not a
   feature.
3. **A shared public endpoint can't write to a private sheet.** Opt-outs are handled by
   `mailto:` plus reply-detection instead (see *Opting out*).

---

## Repository layout

| Files | Job |
|---|---|
| `00_Config.gs` `01_Util.gs` `02_Schema.gs` | Config, helpers, tab/column definitions, locking, timestamps |
| `03_Compliance.gs` `05_Content.gs` | Suppression list, content lint, CASL rules |
| `06_Sender.gs` | The **only** code that talks to Gmail. Every guardrail lives here. |
| `07_Sequence.gs` `08_Newsletter.gs` `09_Engagement.gs` | Sequence enrolment/advance, campaigns, replies, bounces, complaints |
| `10_Consent.gs` `16_Account.gs` | Attestation, identity, workspace readiness, disconnect |
| `11_UI.gs` | Every dialog the client sees |
| `12_Dashboard.gs` | Health snapshot, preflight checks |
| `13_Jobs.gs` | Menu, installed triggers, heartbeat, drift check |
| `14_Seed.gs` | Template seeding |
| `15_Tests.gs` | 38 self-tests that run **inside the workbook** |
| `tests/` | 48 Node tests running the real sources against Apps Script stubs |

17 `.gs` files, ~6,700 lines. `npm test` → **48/48 passing**, including 38 self-tests bundled
into the workbook. Both suites execute the real source files, not copies.

---

## Agency setup (once, ~10 minutes)

**1. Create the template.** New spreadsheet → *Extensions ▸ Apps Script* → paste all `.gs`
files and `appsscript.json` → reload the sheet so the menu appears → *Bifro Outreach ▸
Maintenance ▸ Repair workbook (tabs, headers)*. That one menu item creates every tab, writes the
config defaults and seeds the sequence and the starter campaigns, so the template is a working
workbook rather than an empty shell. (The same seeding also runs automatically on the client's
first connect, so the template does not have to be seeded — it just makes it reviewable.)

**2. Mark it the console.** Open the script editor and run `markAsOperatorConsole` once.
This copy now holds the request log and issues access codes; the template deliberately cannot.
It is not on a menu on purpose — a client must never be able to promote their own workbook.

**3. Deploy the console web app.** *Deploy ▸ New deployment ▸ Web app* — **Execute as: Me**,
**Who has access: Anyone**. Only the console deployment exists; the client copy is never a web
app. Copy the `/exec` URL.

**4. Wire the URLs.** *Bifro Outreach ▸ Agency console ▸ Set the template + console URL (do this
first)*. Both are validated and pinged before saving.

**5. Share the template.** In Drive, right-click the template ▸ **Share** ▸ paste the client's
address ▸ **Viewer**. Viewer is enough: their `/copy` link works from view access, and the copy
they make is theirs, with its own script project and its own consent screen. The access email
restates this step in case it was missed.

**6. Send the access request.** *Bifro Outreach ▸ Agency console ▸ Send an access request to a
client* — company, contact, the Google address that will send, plus the mailing address and
sending basis the attestation will assert. This flips the client access code on and logs the
request. *View access requests* shows the log.

Scopes the client will approve (and nothing more):

```
spreadsheets.currentonly      read/write this file's sheets only
script.container.ui           the sidebar and dialog UI
script.scriptapp              install its own triggers
gmail.send                    send mail as them
gmail.readonly                read the mailbox for replies and bounces
script.external_request       optional newsletter provider, if configured
userinfo.email                identify the consenting account
```

There is **no** `drive` scope anywhere. Nothing enumerates their Drive, and **no source file
calls a sharing method at all** — a test fails the build if one ever does.

Support access is therefore a **manual onboarding step**, which is the honest version of it:

- The connect dialog asks the client to agree to it, and says plainly that it is a manual step,
  optional, and removable.
- Their dashboard then shows a single reminder naming the exact two clicks (*Share ▸ paste the
  address ▸ Editor*) until it is dealt with, with **Done — I have added them** and **No thanks**.
- Their answer is recorded as `support_access` — `Requested`, `Granted`, or `FALSE` — and the
  operator console sees it in the connect callback and in the access log.

We cannot verify the grant ourselves (that is what the missing Drive scope buys us), so it is
recorded as their word. That is the right trade: the thing it unlocks is their own support
arrangement, and a client who declines loses nothing but our ability to help directly.

---

## Client setup (four clicks, plus one optional share, all inside Google's own UI)

1. Open the link and choose **File ▸ Make a copy**.
2. In the copy: *Extensions ▸ Bifro Outreach ▸ **1. Connect my account*** — one button, which
   opens the connect dialog.
3. Enter the **access code** from the invitation, confirm company/name/sending address and the
   sending basis, read the attestation, tick it, and leave the *support access* box ticked if you
   want Bifro to be able to help and keep the copy up to date.
4. Click **Connect my account** and approve Google's permissions screen. Their triggers install,
   the sending address is verified, the tabs are built and seeded, and the dashboard opens.
5. *(Optional, and entirely theirs to do)* Share the copy with Bifro as an **Editor** so we can
   support it directly. The dashboard keeps a one-line reminder visible until they either confirm
   it or decline. Nothing about sending depends on it.

A client's copy **physically cannot issue an access code** — that lives only in the console —
and there is a test for exactly that. Codes are compared against a **SHA-256 hash**, so the log
never stores a usable code.

After connecting, *Open my dashboard* is the only thing they ever need. The delivery address is the sending account, so the permission prompt names the mailbox
the mail will leave from.

### The dashboard

Status line (connected / paused / not connected), today's and total send counts, sequence
enrolments, suppression counts, complaint and bounce rate with the safety threshold.

Buttons: **Run now** · **Pause sending / Resume sending** · **My details** · **What's gone out**
· **Unsubscribe someone** · **Disconnect**. Disconnect revokes triggers and marks the workspace
disconnected, but **keeps the data** — the suppression list and compliance log stay intact
forever, which is the point of having them.

Everything else is the menu, grouped rather than dumped:

- **Leads** — import from the staging tab, validate, enrol, exit a lead, mark replied/closed
- **Sending** — process the queue now, scan the inbox now, send a test to yourself, preview a
  sequence
- **Newsletters** — send a campaign now, schedule, pause, test the provider route
- **Compliance** — CASL audit, view the suppression list, remove an address, reconcile
- **Maintenance** — refresh the dashboard, health check, install/repair automation, repair the
  workbook (tabs and headers)
- **Agency console** — visible only to the operator account: send an access request, view the
  request log, set the template + console URL, turn the access code on or off

A client's workbook hides the *Agency console* submenu entirely — operator status follows the
calling account, not a project flag, so a client sharing a project cannot promote themselves.

---

## Daily operation

The heartbeat runs every 5 minutes and does one of two things depending on the minute:

- **Self-healing:** verifies all three triggers exist and reinstalls any that are missing
  (a stopped `ClockTrigger` mid-sprint is otherwise silent — this was the single most likely
  way the system fails without anyone noticing).
- **Sending:** advances due sequence steps and runs the heartbeat.

A seven-day complaint rate above **0.3%** or a hard-bounce rate above **5%** trips an automatic
safety pause: sending stops, the client gets an email, and the dashboard says why. The operator
copy also records failures and a periodic drift check.

---

## The tabs

| Tab | What lives there |
|---|---|
`Config` | Client details, sending address, caps, window, warmup, compliance fields, engine version
`Leads` | Master lead list, one row per person, with status and consent basis
`Sequence_Steps` | The 7 emails and their day gaps
`Enrollments` | Who is in which sequence, which step is next, next send time
`Queue` | The exact send schedule (one row per pending message)
`Send_Log` | Immutable record of everything sent, with message ids
`Suppression` | Unsubscribes, bounces, complaints, manual blocks — the do-not-email list
`Newsletter` / `Newsletter_Sends` | Campaigns and their per-recipient results
`Replies` | Detected replies and their classification
`Compliance_Log` | Attestation, consent basis, expiry dates, every consent event
`Events` | Audit trail of every action, by who and when
`Guide` | The same instructions, in the workbook

The seeded sequence (`14 Day Reactivation`) is a 7-email, 14-day reactivation
written as a neutral win-back: one-word reply first, no links on the first touch, two easy exits,
weekend-aware gaps. Starter campaigns for past customers and referral asks are seeded alongside
it, left unpaused but unscheduled.

---

## CASL, enforced rather than suggested

This is the part that is legally yours, and the part worth keeping whatever else changes.

- **Sender identification and a physical mailing address are blockers** in the content lint.
  Not warnings — a message without them will not leave.
- **Consent basis is recorded per lead**, with an expiry: express consent, or implied by an
  existing business relationship (24 months), a purchase (24 months), or an inquiry (6 months).
- **Lapsed consent parks the lead as `Consent Expired`** instead of emailing. This matters for
  exactly this use case: an old form fill is not automatically permission to email someone three
  years later, so the system stops and names the lead in the audit rather than guessing. Re-basing
  a parked lead on fresh consent is a deliberate, logged act — never a silent default.
- **One-click opt-out** through the mail client's own Unsubscribe button (the `List-Unsubscribe`
  `mailto`), plus reply-detection, plus instant suppression either way.
- **Every consent event is logged** with what, when and who.

The workbook can print a compliance summary for the client: counts by basis, upcoming expiries,
suppression reasons, and the attestation on file.

---

## Deliverability

What the sender enforces on every single message:

- **One gate for everything** — paused, config complete, attestation signed, inside the sending
  window, under daily/hourly/per-domain caps, under quota. Nothing bypasses it.
- **Warmup ramp** 25 → 400/day per sending address, so a new mailbox never jumps to full volume.
- **Daily, hourly and per-recipient-domain caps**, with randomised gaps between sends and
  randomised send times inside the window.
- **Per-lead second-resolution slots** so no two sends share a timestamp.
- **Real multipart MIME** with a plain-text alternative, a `List-Unsubscribe` header, and a
  `Precedence` header. No `List-Unsubscribe-Post` claim, because RFC 8058 one-click needs an
  `https` target and there is deliberately no public endpoint — a false one-click header is worse
  than none.
- **Click tracking off**, and no open pixel at all (see below).
- **Suppression checked at send time**, not at queue time.

### Opting out, without a public endpoint

A client-owned sheet cannot be written to from a public URL, so the usual tracking-link
machinery is gone — deliberately, not reluctantly:

- `List-Unsubscribe` is a **`mailto:`** address that identifies the contact in its subject, so an
  opt-out arrives already attributed to a lead and needs no lookup. The header is *only* mailto:
  RFC 8058 one-click POST needs an `https` target we deliberately do not run, so the
  `List-Unsubscribe-Post` header is not sent — and a test enforces that.
- Replies are read from the mailbox and an "unsubscribe" in the reply body is detected,
  classified and suppressed automatically.
- **No open pixel and no click tracking.** This is a deliverability *gain*: pixel-less mail with a
  plain-text part lands better, and open rates were only ever best-effort anyway because Apps
  Script can't return image bytes. Replies are the metric to trust, and the dashboard uses them.

Mail clients that honour a `mailto:` `List-Unsubscribe` show their own Unsubscribe button, so the
common path is still one click for the recipient — what is missing is the *silent* ones, which is
fine here because a mailto arrives in the mailbox the engine already scans and is processed on
the next pass.

The trade-off is real and worth knowing: a click on a tracking link used to suppress someone
instantly and mid-sequence. Now opt-out lands on the next inbox scan instead, and bodies carry no
remote images or redirects at all — which removes a link-pattern spam signal rather than adding
one.

### The newsletter, routed by size

Sending a bi-monthly newsletter to a large list from a client's Workspace mailbox is the fastest
way to get that mailbox flagged, and Apps Script is the wrong tool for bulk mail. So the
newsletter has a **delivery adapter** and two routes:

| Route | When | How |
|---|---|---|
`mailbox` | Small lists (≤ `newsletter_provider_threshold`, default 300) | Sent from their Gmail through the same gate, caps and MIME as sequences |
`provider` | Larger lists, or when they already use an ESP | Handed to a configured provider endpoint; sends recorded in `Newsletter_Sends` |

Configure it in the **Config** tab (`newsletter_provider` = `brevo` or `listmonk`,
`newsletter_provider_url`, `newsletter_provider_key`, `newsletter_provider_list_id`,
`newsletter_provider_threshold`, `newsletter_from_email`), then prove it before a real campaign
needs it with *Newsletters ▸ Test the newsletter provider* — it sends one message through the
provider route and reports the HTTP result. `providerRequest_` is the one function to extend for
a new ESP; the routing decision itself is `deliveryRouteFor_`, and it is a test.

**Recommended for any real list:** route the newsletter through a provider on a dedicated
subdomain with SPF/DKIM/DMARC, and keep the mailbox for one-to-one sequences. That is where each
tool is strong.

---

## Updating a live client

A copy is frozen at the version it was copied from. `ENGINE_VERSION` is compiled into each
deployment, stored in `Config` as `engine_version`, and shown in the dashboard, so drift is
visible rather than guessed. The operator's console manifest lists every connected workspace
with its version, giving a stale list in one look.

To patch a client, with editor access on their file:

```bash
clasp clone <scriptId>   # scriptId from the client file's Script editor URL
# copy the current .gs files over
clasp push
```

Then have them open *My details* from the dashboard and save, or pick *Maintenance ▸ Install /
repair automation*. Both land on the same path the first connect used: the sending address is
re-verified, `engine_version` is restamped, and any missing trigger is reinstalled without
duplicating anything. Triggers are identified by handler name, so reconnecting twice is safe.

---

## Verification, and what it does not prove

```bash
npm test          # 48 node tests against Apps Script stubs
```

Plus `runSelfTests()` from the Apps Script editor → **38/38**, using the same suite inside the
real workbook. The stub harness has caught genuine silent bugs throughout — among them a schema
mismatch that would have broken every tab, status updates that never persisted, a timezone
lookup that crashed the very first connect, a workspace-id cache that memoised a blank, and a
weekend roll-over that stacked every lead at exactly 08:00 Monday.

Three tests are promises rather than behaviours, and they are the ones I would keep if I had to
cut the rest:

- the client's copy requests **no Drive scope**, and **no source calls a sharing method**, so a
  future change cannot quietly widen what clients must grant or start sharing their files;
- nothing emits a **`List-Unsubscribe-Post`** one-click header, because there is no `https`
  endpoint behind it and RFC 8058 would make that a false claim;
- a client workbook **exposes nothing public** beyond a liveness response and its version.

**Not proven:** none of this has run against real Google servers. The tests prove the logic, not
the deployment. Before the first real client, on a throwaway Workspace account with a seed
mailbox, verify the four things the design rests on:

1. A trigger installed from the client's copy keeps firing as the client, unattended.
2. Gmail sends as the sending address, and SPF/DKIM align, when the run is triggered.
3. The permission screen shows *their* project and does not present the "unverified app" wall.
4. That a Viewer share of the template is enough for the `/copy` link to work for a client who is
   signed into a Workspace domain — and that their copy's script really is theirs.

A free Gmail account is not enough for 2 and 3 — those need a Workspace domain.

---

## Known limitations

- **Opt-out latency is bounded by the inbox scan**, once per `scan_interval_minutes` (default 10),
  rather than instant. Suppression itself is immediate and checked again at send time, so nothing
  goes out to someone who has opted out in the meantime; a queued message just gets cancelled on
  the next scan.
- **Support access cannot be verified or automated.** It is a manual share confirmed by the
  client, and we only know it happened because they told us.
- **Best-effort spam reporting.** ARF complaints are caught when a mailbox forwards them; not all
  providers do.
- **No live sync between copies.** Each client's sheet is theirs; the operator console sees the
  request log and versions, not lead data, unless we open their file.
- **Warmup is volume-based, not reputation-aware.** The ramp is a conservative default, not a
  measurement.
- **No attachment support** in sequences (deliverability choice, not a gap).
- **One sending address per workspace.** Multiple mailboxes per client would need a rotation
  layer that isn't built.
- **Auto-reply detection is heuristic.** "Out of office" is classified but not actioned beyond
  delaying the next step.

---

## Licence

MIT © [Bifro Tech Inc.](https://bifro.ca). See [LICENSE](LICENSE) and
[NOTICE.md](NOTICE.md). The Bifro name and logo are trademarks and are not licensed by MIT.

Every brand string and the seeded sequence live in the `.gs` files and the `Guide` tab, so a
fork can replace them. Search for `Bifro Outreach` and `14 Day Reactivation`.
