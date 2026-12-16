# The app

_Deutsch: [app.de.md](app.de.md)_

`app/` is a PWA (SvelteKit 3, Svelte 5) on the core ([core.md](core.md)). It has three pages:

- **Rechnungen:**
  - a list and a draft editor (customer, dates, tax mode, currency and network, the euro rate for the VAT, lines);
  - issuing with the next number of this passkey's circle;
  - the PDF and a Storno;
  - for a customer who gets one, an XRechnung beside the PDF, or a ZUGFeRD PDF with the XML inside ([e-invoices.md](e-invoices.md));
  - sharing an issued invoice (below).

  A new invoice starts in euros; its currency and network are chosen in the draft. An invoice paid on a chain adds one sentence to the letter: in which currency and on which network to pay.

  A draft has a **preview**: the whole invoice as issuing it now would show it, with the letter, drawn as HTML from the same document model as the PDF (the app's CSP allows no embedded PDF). **"Entwurf als PDF"** downloads the PDF itself; where the number will go, it says "Entwurf – keine gültige Rechnung". An issued invoice's PDF is unchanged, byte for byte.

- **Einstellungen:**
  - the issuer, the commercial register and the bank;
  - the letter: a Markdown template with an opening and a closing, previewed with an example invoice. Placeholders nobody can fill and headings nobody knows are named; so are placeholders the settings leave empty. It downloads and loads as a file, and resets to a suggestion. An issued invoice keeps the text it went out with;
  - the contact person, post code, city and country an XRechnung or ZUGFeRD needs;
  - the crypto addresses, checked for their network;
  - the units offered for lines;
  - the default tax mode and payment terms;
  - the keys and the backup (below).
- **Verbindungen:** apps paired over UCEP ([connections.md](connections.md)).

## Sharing an invoice

**Teilen** (Share) on an issued invoice hands its files to the device's share sheet (Web Share API): the PDF, and the XRechnung beside it for a customer who gets one, with the same bytes and names as the downloads. Title and text name the invoice number and the issuer, no amounts. The files come from the invoice's format, so a ZUGFeRD invoice will share its hybrid PDF alone.

Where a browser cannot share files (Firefox on the desktop, some Chromium builds on Linux) the button reads **Per E-Mail senden** (Send by e-mail): it downloads the files and opens a mail in the user's own mail client, to the customer's invoice address (BT-49) if there is one, with the invoice number as subject. A `mailto:` link cannot carry attachments, so the page asks to attach the downloaded files.

Nothing leaves the device this way except through the app the user picks in the share sheet, or their own mail client. The app sends nothing itself.

## Passkeys and the books' vault

A passkey opens the app. Its PRF answer opens the books' vault, which holds:

- the key every OrbitDB database is sealed with;
- the database names;
- the UCEP peer seed;
- the secret of the books' own identity.

The books sign as that identity, and it is the root of every collection's access controller. So any passkey with a slot in the vault writes as the books; the passkey's DID is kept as each record's `author`. Books made before moved once to databases rooted at it; the old ones stay, read-only.

## One passkey for Belege and this app

The release build makes and asks passkeys under Belege's relying party, `belege.le-space.de` (`VITE_PASSKEY_RP_ID`, `app/src/lib/relying-party.js`). Belege's `/.well-known/webauthn` names `https://rechnung.le-space.de`, so the browser lets this app use those passkeys (WebAuthn Related Origin Requests). A person then needs one passkey for both apps.

- **Own keys.** The passkey is shared, the keys are not. Every request of this app asks the PRF with its own input, the one it always used (`prfInputForRelyingParty('rechnung.le-space.de')`). Its answer has nothing to do with the one Belege gets, so this app cannot open Belege's books, and Belege cannot open these (`app/src/lib/relying-party.spec.js`, `app/src/lib/passkey-relying-party.spec.js`, `app/e2e/related-origins.spec.js`).
- **Passkeys made here before** keep working. Each stored passkey keeps its relying party; one kept before has none, so it is this site's. On a device that has nothing, „Passkey, der vor dem Umstieg auf Belege-Passkeys hier angelegt wurde“ restores one of them under this site's relying party, with the same books.
- **Browsers.** Chrome and Edge from 128 and Safari from 18 support related origins. Where the browser says it does not (`PublicKeyCredential.getClientCapabilities()`; Firefox today), or does not say, a new passkey is this site's own, and the first screen says so. If the browser refuses Belege's relying party before it asks anyone, the app makes the passkey under this site's instead.
- **Trust.** The PRF of a passkey answers any origin its relying party lists, for any input. Separate inputs keep honest code of the two apps apart; they do not keep a listed origin out. Every origin in Belege's file is trusted with the passkeys of both apps, and that file is published with Belege's release ([deploy.md](deploy.md#related-origins)).

## A second key

Under Einstellungen → Schlüssel, a second passkey — a YubiKey, say — gets a slot of its own. A key can be removed, but never the last one and never the one in use; a key this browser does not keep, as a lost one usually is, can be removed too. A removed key opens nothing in this browser any more.

Every request for a passkey's PRF answer names that passkey, and an answer from another one is refused: nothing is opened or sealed with it. An authenticator that ignored the request's list could otherwise answer with another passkey of this site, and a new key's slot would open for that passkey only. The answer is checked from provider 0.12.2 on (`app/src/lib/passkey-identity.js`, `app/e2e/two-passkeys.spec.js`).

Removing a key renews the vault: a new vault key, file key and backup key, with a slot for every key that stays. Every key that stays, other than the one in use, is asked once, and the paying account has to allow the new backup key ([backup.md](backup.md#removing-a-key)).

## Backup and restore

Under Einstellungen → Sicherung the books go to Aleph Cloud as one sealed file with the vault in front, straight from the browser. A key from the vault signs the STORE message that keeps it, for a paying account that allowed that key once (belege's bridge account, `pnpm setup:aleph -- --authorize`).

- **Which passkey opens a backup:** any registered passkey can make one, but a backup opens only with the passkeys registered when it was made. A key added since needs a new backup, and the page names it until then.
- **On an empty device:** "Bücher aus einer Sicherung holen" needs two things:
  - the paying account's address, which is public but the only way to the backups;
  - a passkey registered when the backup was made.

  The newest backup with a slot for that passkey comes back, merged into the books.

- **A passkey without books here:** the app asks before it starts empty ones.
- **A removed key** opens no new backup, but still the ones made before.

Everything about it: [backup.md](backup.md).

## What is kept where

Nothing is readable on disk and no private key is kept (`app/src/lib/node.js`, `books-vault.js`, `books-move.js`, `session-identities.js`, `backup.js`). The books stay off the network: OrbitDB and Helia run on an offline node (`app/src/lib/network.js`), and the UCEP node, the one that goes through a relay, carries no database.

The session and store layer comes from Le-Space/belege, where its author wrote it, and is published here under MIT.
