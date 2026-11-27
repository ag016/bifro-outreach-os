# Bifro Outreach OS — agent notes

This is a Google Apps Script project bound to a Google Sheet. The browser UI is
Apps Script HTML service; the data lives in the workbook; the only outbound path
is Gmail (and an optional newsletter provider).

## Layout

| Files | Job |
| --- | --- |
| `00_Config.gs` `01_Util.gs` `02_Schema.gs` | Config, helpers, tab/column definitions, locking |
| `03_Compliance.gs` `05_Content.gs` | Suppression, content lint, CASL rules |
| `06_Sender.gs` | The only code that talks to Gmail; every guardrail lives here |
| `07_Sequence.gs` `08_Newsletter.gs` `09_Engagement.gs` | Sequence enrolment, campaigns, replies, bounces |
| `10_Consent.gs` `16_Account.gs` | Attestation, identity, workspace readiness, disconnect |
| `11_UI.gs` `12_Dashboard.gs` | Dialogs and health snapshot |
| `13_Jobs.gs` | Menu, installed triggers, heartbeat, drift check |
| `14_Seed.gs` | Template seeding |
| `15_Tests.gs` | Self-tests that run inside the workbook |
| `tests/` | Node tests running the real sources against Apps Script stubs |

## Invariants

- The client owns their copy. The template and the operator console are
  separate; a client copy must not be able to issue access codes or promote
  itself.
- No `DriveApp` scope and no sharing calls. A test fails the build if a source
  starts reaching for Drive or another workbook.
- Every send goes through the same gate: paused, configured, attested, inside
  the sending window, under caps and quota, and not suppressed.
- `List-Unsubscribe` is `mailto:` only. Do not add `List-Unsubscribe-Post`
  without a real HTTPS endpoint behind it.
- Never commit `.clasp.json`, a real access code, a lead list or a live
  workbook export.
- `ENGINE_VERSION` changes when client copies need a patch. Keep the dashboard
  and operator manifest able to show drift.

## Verification

```bash
npm test
```

Then, in the Apps Script editor, run `runSelfTests()` and confirm 38/38. Node
tests use stubs; they prove the logic, not the Google deployment. Before a real
client, verify the four deployment assumptions in the README against a
throwaway Workspace account.

## Style

Plain ES5-compatible Apps Script (no build step), small functions, explicit
error messages, no emoji, no external assets.
