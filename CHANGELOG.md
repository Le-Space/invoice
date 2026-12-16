# Changelog

What changed in each release of the app (rechnung.le-space.de). `release.yml`
turns "Unreleased" into the version and its date, and the GitHub release takes
that section as its notes.

## [Unreleased]

- A new invoice starts in euros, and its currency and network are chosen in the draft: the template picker beside "Neue Rechnung" is gone. An invoice paid on a chain is issued with the letter from the settings plus one sentence on currency and network, instead of a fixed letter per chain.

## [0.2.0] – 2026-12-08

- One passkey for Belege and this app: new passkeys are made under `belege.le-space.de` where the browser supports related origins (Chrome/Edge 128+, Safari 18+), with this app's own PRF input, so neither app can open the other's books. Passkeys made here before keep working; Firefox makes passkeys of this site.
- A release starts the deploy on its tag, so the environment `production` (tags `v*.*.*` only) lets it publish without a run by hand.

## [0.1.0] – 2026-12-08

- First release on Aleph IPFS at https://rechnung.le-space.de.
