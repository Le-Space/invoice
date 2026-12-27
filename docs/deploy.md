# Deploy: https://rechnung.le-space.de on Aleph

_Deutsch: [deploy.de.md](deploy.de.md)_

The app is a static build (`app/build`) published to Aleph IPFS and served under
`rechnung.le-space.de`, the same way as Le-Space/belege at `belege.le-space.de`.
`.github/workflows/deploy.yml` does it for every published GitHub release (and by hand
from a release tag, optionally without moving the domain). It runs all of CI first.

**The domain stays, the host may change.** Passkeys and the books in the browser belong
to the origin `https://rechnung.le-space.de`. Moving the app to another domain would
leave both behind; moving the domain to another host (Aleph today) does not.

## Releasing

```bash
gh workflow run release.yml -R Le-Space/invoice -f version=0.1.0   # the first one
gh workflow run release.yml -R Le-Space/invoice                    # then: the next patch
gh workflow run release.yml -R Le-Space/invoice -f bump=minor      # 0.1.3 → 0.2.0
```

`release.yml` runs `ci.yml`, writes the version into `package.json` and
`app/package.json`, turns "## [Unreleased]" in `CHANGELOG.md` into the version and its
date, commits, tags `vX.Y.Z`, pushes both, creates the GitHub release with that section
as its notes, and starts `deploy.yml` on the tag (the environment `production` lets only
tags `v*.*.*` deploy; a run started from `main` is refused). A version that fails its tests never gets a tag.
Once the domain is linked, `deploy.yml` starts `sign.yml` on `main`, which signs the CID
("The CID on the release" below).

The footer shows the release next to the build stamp and links to its GitHub release:
`v0.1.0` for a build of the tag (what `rechnung.le-space.de` serves), `v0.1.0+3` for a
build three commits after it (local development).

## By CID, from a subdomain gateway

Each release's CID is on its GitHub release ("On IPFS"). Nothing is prerendered: every
path is served `index.html`, the SPA fallback, by the domain's catch-all. A gateway that
gives every CID a subdomain of its own (`https://<cid>.ipfs.inbrowser.link/`) serves it
at the root; start there and navigate within the app. Passkeys and the books stay with
the origin, so what was set up on `rechnung.le-space.de` is not seen on a gateway.

**Not from a path-style gateway** (`https://<gateway>/ipfs/<cid>/`): there the origin is
the gateway's, shared by every CID it serves – storage and passkeys included. The app
does not yet refuse to open there, as Belege does (`app/src/lib/shared-origin.js`
there); until it does, do not use one.

## Who can change what the domain serves

Whoever can change what `rechnung.le-space.de` serves can read the books a browser
decrypts there. So the way from a commit to the domain is short, and each link of it is
pinned, locked or gated:

| Link                           | What holds it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| What is built                  | Only a release tag `vX.Y.Z` that is on `main` – for a release, and for a run by hand (choose the tag under "Use workflow from"; a branch is refused). The first job of `deploy.yml` checks it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| That it was tested             | `deploy.yml` runs `ci.yml` before it publishes; the built site is read for test hooks (`scripts/check-production-build.mjs`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| What the page may run          | A Content-Security-Policy in every built page (`app/csp.js`): no inline script but SvelteKit's own by hash, no `eval`, no script from another host, no frame. `connect-src` stays open to `https:` and `wss:`: the relays are found on Aleph at run time.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| The actions the workflows run  | Each is named by a commit, with its version beside it. `scripts/workflow-pins.test.mjs` fails on a tag or a branch; Dependabot proposes new pins once a week (`.github/dependabot.yml`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| The app's dependencies         | `pnpm install --frozen-lockfile` from `pnpm-lock.yaml`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| The tool that publishes        | `@le-space/node`, from a lockfile of its own (`deploy/`), installed frozen and without install scripts. The same test fails on an install outside a lockfile.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| The key that signs the publish | The secret `ALEPH_PRIVATE_KEY` in the environment `production`, read by two jobs only (`publish`, `link-domain`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| The CID on the release         | A text on the release page, and a signed statement: `sign.yml` has GitHub sign which version, commit and CID were published (an artifact attestation, signed through Sigstore and entered in its public log). It runs on `main`, not on the tag: a signature names the workflow file and the ref it ran from, and whoever may push a tag can put any `deploy.yml` behind one. So `deploy.yml` signs nothing: its last job keeps the CID as a file of the run, which only the run can write, and starts `sign.yml` with the run's number. `sign.yml` asks GitHub about that run and signs only for a run of `deploy.yml` on a release tag that still names the commit the run built, a commit that is on `main`. It builds nothing, checks nothing out and holds no key. [verify.md](verify.md) accepts this one signer; `scripts/workflow-pins.test.mjs` checks all of this. |
| Who may start it               | Whoever may publish a release or run a workflow in Le-Space/invoice, that is: people with write access. With a required reviewer on the environment `production`, a second person approves each deploy.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| The domain                     | The DNS records below, in the Cloudflare zone of `le-space.de`; the `_control` record names the one account whose publish the domain follows.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |

**Settings that are not files.** These live in the repository's settings on GitHub and
are part of the chain; check them with `gh api`:

- the environment `production`, with the secret, and ideally a required reviewer and
  deployments limited to tags `v*.*.*`
  (`gh api repos/Le-Space/invoice/environments/production`);
- branch protection on `main`: a pull request and the CI checks required
  (`gh api repos/Le-Space/invoice/branches/main/protection`).

**A release without a signature.** The signing is a run of its own ("Sign a release"
under Actions). If it fails, the release is live all the same and its CID is on the
release page; sign it again with the number of the deploy run:

```bash
gh workflow run sign.yml -R Le-Space/invoice -f run=<number of the deploy run>
```

Whoever may run a workflow may start it, with any number: it asks GitHub about that run
each time and signs nothing that run did not publish. A run's CID file is kept for 90
days.

**Compare what is served with a release.** What the domain serves is in its DNSLink
record; it is the CID on the release that is live:

```bash
dig +short TXT _dnslink.rechnung.le-space.de   # "dnslink=/ipfs/<cid>"
```

## Related origins

The release build is made with `VITE_PASSKEY_RP_ID=belege.le-space.de` (`deploy.yml`, which also checks that the name is in the build). The browser then fetches `https://belege.le-space.de/.well-known/webauthn` and lets this site use Belege's passkeys only if that file names `https://rechnung.le-space.de`. The file is part of Belege's build and deploy (Le-Space/belege#1100), so it is published, and checked, with Belege's release: release Belege with the file before a release of this app that asks for it. Until then, new passkeys fall back to this site's own.

Whoever can change what `belege.le-space.de` serves decides which origins may use the passkeys of both apps, so Belege's chain from commit to domain is part of this one. The file lists only this origin. Local IPFS gateway origins (`*.localhost`) were tried and are not listed on purpose.

## DNS (Cloudflare, once)

| Type  | Name                | Value                                                  | Proxy    |
| ----- | ------------------- | ------------------------------------------------------ | -------- |
| CNAME | `rechnung`          | `ipfs.public.aleph.sh`                                 | DNS only |
| CNAME | `_dnslink.rechnung` | `_dnslink.rechnung.le-space.de.static.public.aleph.sh` | DNS only |
| TXT   | `_control.rechnung` | `0xD139E44669fD96C714F888B6b04Fe5D02D02B4fD`           | –        |

The `_control` address is the account that signs the publish, the same as for
`belege.le-space.de` and the other le-space.de sites; it must match the secret below.
Aleph issues the certificate for the domain once the records are there, which can take
up to two days (`https://api.dns.public.aleph.sh/domain/check`). Check:

```bash
dig +short CNAME rechnung.le-space.de            # ipfs.public.aleph.sh.
dig +short CNAME _dnslink.rechnung.le-space.de   # _dnslink.rechnung.le-space.de.static.public.aleph.sh.
dig +short TXT _control.rechnung.le-space.de     # "0xD139E44669fD96C714F888B6b04Fe5D02D02B4fD"
```

## Secret (once)

`ALEPH_PRIVATE_KEY` in the environment `production` of Le-Space/invoice: the key of that
account. Set by a maintainer, asked for hidden:

```bash
gh secret set ALEPH_PRIVATE_KEY --env production -R Le-Space/invoice
```
