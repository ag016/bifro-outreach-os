# Contributing

Thanks for taking a look. This project is maintained by Bifro Tech Inc.

## Before you start

- Open an issue describing the bug or the change you want to make, so we can
  agree on scope before you spend time on it.
- Keep pull requests focused. One concern per pull request is much easier to
  review than a mixed bag.
- Do not commit credentials, `.env` files, personal data, customer records,
  or anything belonging to a specific business. Use the placeholder values in
  `.env.example`.

## Development

Install, run, and test commands live in the README and in `AGENTS.md`.

If you use an AI coding assistant, point it at `AGENTS.md` first — it explains
the architecture, the invariants, and the commands that matter.

## Commits

Sign off every commit:

```bash
git commit -s -m "fix: describe the change"
```

The sign-off certifies the [Developer Certificate of Origin 1.1](https://developercertificate.org/):

```
By making a contribution to this project, I certify that:

(a) The contribution was created in whole or in part by me and I have the
    right to submit it under the open source license indicated in the file; or

(b) The contribution is based upon previous work that, to the best of my
    knowledge, is covered under an appropriate open source license and I have
    the right under that license to submit that work with modifications,
    whether created in whole or in part by me, under the same open source
    license; or

(c) The contribution was provided directly to me by some other person who
    certified (a), (b) or (c) and I have not modified it.

(d) I understand and agree that this project and the contribution are public
    and that a record of the contribution is maintained indefinitely and may
    be redistributed consistent with this project or the license(s) involved.
```

## Pull requests

- Run the test and check commands before opening the pull request.
- Update the README or docs when behaviour or configuration changes.
- Add a test for anything that can be tested.

## Security

Do not open a public issue for a vulnerability. See [SECURITY.md](./SECURITY.md).

## Questions

info@bifro.ca
