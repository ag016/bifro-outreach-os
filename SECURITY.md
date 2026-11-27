# Security Policy

## Reporting a vulnerability

Please email **info@bifro.ca** with the subject line `Security — Bifro Outreach OS`.

Do not open a public issue, pull request, or discussion for a vulnerability.

Include, as far as you can:

- the affected version or commit
- what the issue allows an attacker to do
- reproduction steps or a proof of concept
- any suggested fix

We will acknowledge your report within three business days and keep you
informed until it is resolved. Please give us a reasonable window to ship a fix
before disclosing publicly.

## Scope

In scope:

- bypasses of the sending gate, caps, suppression list or consent checks
- a client copy gaining operator-console privileges or issuing access codes
- OAuth scope expansion beyond the documented scopes
- exposure of access codes, credentials or lead data
- injection into generated email HTML or Sheets formulas
- a copy writing to a workbook, mailbox or Drive file it does not own

Out of scope:

- findings that require a compromised Google account or browser
- Google's own service behaviour, quotas or spam filtering
- rate limiting on endpoints with no sensitive data
- reports generated only by an automated scanner, without a demonstrated impact

## Baseline expectations for deployments

This project is a starting point, not a managed service. If you deploy it, you
are responsible for:

- reviewing every OAuth scope the client is asked to approve
- protecting the operator console and its access codes
- keeping the template and client copies patched
- never committing a real `.env` file, `.clasp.json`, access code or lead list
- following CASL and your own privacy obligations for the data in the workbook

## Supported versions

The `main` branch is supported. Client copies are frozen at the engine version
they were copied from; see the README's "Updating a live client" section.
