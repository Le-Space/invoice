# The app

_Deutsch: [app.de.md](app.de.md)_

`app/` is a PWA (SvelteKit 3, Svelte 5) on the core ([core.md](core.md)). It has three pages:

- **Rechnungen:**
  - a list and a draft editor (customer, dates, the day or the period of the service, tax mode, currency and network, the euro rate for the VAT, lines);
  - issuing with the next number of this passkey's circle;
  - the PDF and a Storno;
  - for a customer who gets one, an XRechnung beside the PDF, or a ZUGFeRD PDF with the XML inside ([e-invoices.md](e-invoices.md));
  - sharing an issued invoice (below).

  A new invoice starts in euros; its currency and network are chosen in the draft. An invoice paid on a chain adds one sentence to the letter: in which currency and on which network to pay.

  A customer can have a **customer number**. It is optional; where there is one, the PDF prints it, and an e-invoice carries it as the buyer's identifier (BT-46). The invoices are the memory, with no list of customers beside them (`src/core/customer-numbers.js`). The same customer gets theirs again: known by the card in the address book, by the VAT ID, or by name and address. Where only the name is the same, the number is offered, not set. A new customer is offered the next free one, counted on from the last (`10042` → `10043`, `K-0099` → `K-0100`); the first is typed. A number another customer has is named with who has it, and does not stop issuing. When the customer of a draft changes, the number the app filled in goes with them. Two devices that do not see each other can offer the same number to two customers; the draft says so once their books meet.

  A draft has a **preview**: the whole invoice as issuing it now would show it, with the letter, drawn as HTML from the same document model as the PDF (the app's CSP allows no embedded PDF). **"Entwurf als PDF"** downloads the PDF itself; where the number will go, it says "Entwurf – keine gültige Rechnung". An issued invoice's PDF is unchanged, byte for byte. Its page shows the whole invoice the same way, from the record it was issued as, to read without a download.

- **Einstellungen:** one page in four chapters with a jump menu: beside the page on a wide screen, with every box; on a narrow one a row of the chapters that stays at the top. What is at the top of the screen is marked. The first three chapters are one form: a bar at the bottom of the screen says whether something is not saved yet, and has "Speichern" and "Verwerfen". Leaving the page with changes nobody saved asks first. The keys and the backup act at once. The boxes not everybody needs (commercial register, XRechnung, crypto addresses, payment in Bitcoin) are one line while nothing is in them; a click, the jump menu or an address with their anchor opens them.
  - **Unternehmen:** the issuer and the commercial register; the contact person, post code, city and country an XRechnung or ZUGFeRD needs;
  - **Zahlung:** the bank; the crypto addresses, checked for their network; "Auch in Bitcoin zahlbar" and the payout service's address (below);
  - **Neue Rechnungen:** the default tax mode and payment terms; the format a draft starts in (PDF, XRechnung or ZUGFeRD); the number range; the units offered for lines; the look, with a logo and an example invoice that follows every change; the words: a Markdown template with an opening, a payment block and a closing ([template.md](template.md)). Placeholders nobody can fill and headings nobody knows are named; so are placeholders the settings leave empty. It downloads and loads as a file, and resets to a suggestion. An issued invoice keeps the text it went out with;
  - **Schlüssel & Sicherung** (below).
- **Verbindungen:** apps paired over UCEP ([connections.md](connections.md)).

## Sharing an invoice

**Teilen** (Share) on an issued invoice hands its files to the device's share sheet (Web Share API): the PDF, and the XRechnung beside it for a customer who gets one, with the same bytes and names as the downloads. Title and text name the invoice number and the issuer, no amounts. The files come from the invoice's format, so a ZUGFeRD invoice will share its hybrid PDF alone.

Where a browser cannot share files (Firefox on the desktop, some Chromium builds on Linux) the button reads **Per E-Mail senden** (Send by e-mail): it downloads the files and opens a mail in the user's own mail client, to the customer's invoice address (BT-49) if there is one, with the invoice number as subject. A `mailto:` link cannot carry attachments, so the page asks to attach the downloaded files.

Nothing leaves the device this way except through the app the user picks in the share sheet, or their own mail client. The app sends nothing itself.

## Paying a euro invoice in Bitcoin

With **"Auch in Bitcoin zahlbar"** on (Einstellungen → Zahlung in Bitcoin), a euro invoice can also be paid in Bitcoin. The invoice stays in euros; the payment page, the receiving address and everything after it belong to a payout service next to credits.le-space.de (the default address, which the settings can change).

- **Issuing** a euro invoice with an amount due and a due date (not a Storno) registers it with the service first. The app sends the number, the amount due in cents, the due date and a token it draws at random (16 bytes, base64url), nothing about the customer. The link the service answers with (`…/zahlen/<token>`) is frozen into the invoice with everything else.
- **The PDF** gets a second QR code to the right of the GiroCode, and between them the sentence "Sie können auch in Bitcoin zahlen:" with the link, clickable. A draft's preview and PDF say that issuing adds the link. An invoice without a link, and every invoice issued before, prints byte for byte as it did.
- **The XML of an e-invoice** (XRechnung or ZUGFeRD) names the link too, in the text beside the account, so that a program finds it ([e-invoices.md](e-invoices.md#how-the-xml-is-made)). Only an invoice issued since the app does this has it there.
- **If the service cannot be reached or refuses**, the invoice is issued without the link and the page says why. The bank transfer always works.
- **A Storno** of an invoice with a link closes its payment page, at the service the invoice was registered with. If the page was paid already, the page says that the refund goes out in euros; if the service was away, the cancelled invoice has a button to close it later.

Every request is signed like the apps' requests to credits: EIP-191 `personal_sign` over `ls-credits/v1`, method, path, product `payout`, address and time in seconds, by the books' secp256k1 key from the vault (the key a backup is signed with). The settings show that key's address: the service's operator allows it. The signature does not cover the body, and the service takes one signature per address and second, so the app never sends two requests in the same second (`app/src/lib/payout.js`).

### Whether it was paid

The service tells nobody that a page was paid, so the app asks (`GET /v1/payout/invoices/<token>`, signed like the others): after unlocking, one invoice after the other, about every issued invoice with a link that is not paid; and when such an invoice is opened, or **"Stand abrufen"** is pressed. The request names the token and nothing else.

- **A payment on its way** shows on the invoice, with its transaction once there is one. Only a page the service calls paid is.
- **A paid page** is kept beside the invoice like a payment another app reported: the amount, the day, and the transactions (`app/src/lib/payment-page.js`). The list says "bezahlt am … in Bitcoin", the invoice links each transaction to a public block explorer, `mempool.space`. The app itself never asks the explorer.
- **A page can be paid in USDC too**, on Base, where the service offers it to programs that pay. The list then says "bezahlt am … in USDC", and the transaction links to `basescan.org`. The invoice stays in euros, and so does the amount that is kept. Where the transactions do not say one thing, the list says "bezahlt am …" alone.
- **The same money is counted once.** Belege may report the payment too, from the wallet or from the euros that arrive later, with `record-payment`, and it can be entered by hand. None of these names the other, so the app does not add them up: the largest counts, and the invoice says that there is more than one source (`paidUnits` in `src/core/payments.js`).
- **A cancelled invoice** is asked about only when it is opened. If its page was paid, there is nothing left to close, and it says that the refund goes out in euros.

A bank transfer is told by Belege: once the booking is linked to the invoice there, it reports it with `record-payment`. Without Belege, or before it knows, it is entered by hand.

### Marking an invoice as paid by hand

An issued invoice that is not paid has a button **"Als bezahlt markieren"**. It asks for the day the money came, today at the latest, and enters the whole amount: for a part of it there is Belege. A cancelled invoice, a Storno and an invoice that was paid when it was issued have no such button.

- **The entry lies beside the invoice**, like a payment another app reported (`BY_HAND` in `src/core/payments.js`). The invoice and its PDF stay as they were issued.
- **"Zurücknehmen"** beside the entry removes it. What Belege or the payout service told of stays.
- **When Belege reports the same transfer later**, it counts once. No paired app can report under the name of the entry made by hand, so none can change or remove it.
- **`list-issued` tells paired apps of it** as a payment with the reference system `by-hand`. Belege links the booking all the same.

### When it was paid another way

An invoice paid by bank transfer must not be paid once more in Bitcoin. When the payments other apps reported come to the whole amount, or the invoice is marked as paid by hand, the app has the page closed (`POST /v1/payout/invoices/<token>/paid-elsewhere`); the page then says that the invoice is settled and that nothing should be sent to the address any more. A part of the amount closes nothing.

- **Recording the payment never waits for it.** When the service cannot be reached, the list says "Bezahlseite noch offen", the invoice says why and has a button, and the app tries again: every five minutes while it is open, and after the next unlocking.
- **Bitcoin that are there already stay in view.** The service looks at the address first. With a payment on its way, in Bitcoin or in USDC, it leaves the page as it is, because that very payment may be the one reported or entered; with too little, its operator looks at it. The invoice shows the transactions either way. Bitcoin that come after the page was closed are told to the service's operator, as after a Storno.
- **When the payment is taken back**, by Belege (`paidOn: null`) or by hand, the page opens again (`…/reopen`), unless Bitcoin have arrived meanwhile: then the operator decides. The app does this by itself only for a page these books had closed. Books restored from an older backup may not know the payment yet; there the invoice has a button.
- **A service from before this** does not know the request. The page stays open, and the invoice says so. The app does not cancel instead: the page would call the invoice cancelled.
- Which pages were closed is kept in the sealed settings (`payout/closed-page/<id>`). The invoice and its PDF stay as they were issued.

### Paying out on request

What was paid in Bitcoin the service holds in euros. Its operator sets whether it sends them to the bank account it has on file by itself (after every payment, or once a day) or only when asked. Below the key, the box has two buttons for that:

- **"Stand abrufen"** asks the service what waits to be paid out and from how many sales, what is on its way to the bank, and the last transfer. Nothing is asked before somebody clicks.
- **"Jetzt überweisen"** asks the service, after a confirmation, to send what waits in one transfer. The request has no body: no amount, no destination. The service sends what waits to the one account it knows, at its next run, within its own limit for the day; what the limit leaves stays for the next request.

The two requests (`GET` and `POST /v1/payout/withdrawals`) are signed like the others, with the same key. Asking is a permission of its own at the service, beside registering invoices: a key that only registers invoices is refused, and the page says so. It also says when nothing waits, when the day's limit is used up, when the service is stopped, when it cannot be reached, and when a transfer failed. The block shows while "Auch in Bitcoin zahlbar" is on in the saved settings, and talks to the service they name; while the box has changes nobody saved, its buttons wait. A request that got no answer may still have arrived, so the page claims neither and points to "Stand abrufen". The app keeps no record of transfers; amounts are whole cents throughout.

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

The session and store layer comes from Le-Space/belege, where its author wrote it, and is published here under AGPL-3.0-or-later, like the rest of this app.
