# Connections: the UCEP invoice extension

_Deutsch: [connections.de.md](connections.de.md)_

The app serves the UCEP `invoice` extension ([Le-Space/ucep-spec](https://github.com/Le-Space/ucep-spec)) through a relay. It uses the Le-Space relays as they register on Aleph, found with `@le-space/aleph-bootstrap`: an orbitdb-relay under the production name, whose owner authorization one of the two Le-Space accounts signed and whose own key vouches for it, so a relay deployed again is found without a new build. The relays found are remembered in the browser (the signed records, checked again on load, at most a day old) for a start when Aleph does not answer. `VITE_RELAY_ADDRS` overrides all of it.

## What the page shows of the network

Under "Verbindungen → Diese App", while UCEP runs: whether the app is reachable, its peer id (short, the whole one is copied), each relay in use with whether it holds a reservation for the app (only then can a paired app reach it through that relay), merely connected, or not connected, and the peers connected now, each with how: through a relay, WebRTC directly, or a WebSocket (the relays). A paired app shows by its name, the address book as such, a relay as "Relay"; any other peer by its short id only. Another peer's address never shows; a relay's name may. It updates on every connection that opens or closes and every change of the app's own addresses (`app/src/lib/ucep/peers.js`).

The app takes a reservation on every relay it found, all at once (`app/src/lib/ucep/net.js`). A start that fails, or does not end within 30 seconds, says so and offers "Noch einmal versuchen". A reservation that is lost later – the network changed, the laptop slept, the relay was restarted – is asked for again without a reload: after two seconds, then after longer and longer waits, five minutes at most, and at once when the browser reports the network back (`app/src/lib/ucep/relay-places.js`). The same holds for a relay that did not answer at the start.

## The app switch in the header

Beside the passkey's badge, on every page once the books are open: which apps this one is connected to. Dotted is possible, a drawn line is connected.

- **Closed:** the sign of each paired app (three at most), faint while it cannot be reached, and the switch. An app that asks to be paired shows as a number at the switch.
- **Open:** a picture with this app in the middle and a thread to each other app, then the list: apps that ask, paired apps, apps that would fit (Kontakte, Belege). A row leads to what the app may do, a link to open it, and "Trennen" or "Verbinden". "Verbinden" leads to the box under "Verbindungen" where that pairing is made; pairing itself stays there.
- **An app that asks** is answered in the panel: the six digits it shows are typed there ("Erlauben"), or it is declined. It shows by the name it gives itself and without a known sign, since anybody can call itself Belege; its sign comes with the pairing.
- **Whether a paired app is there** is only looked for while the panel is open and the app is online. An app connected now is there. Any other is called through the relays this app uses (`app/src/lib/ucep/reach.js`), the address book by its own check; a call that does not get through, after eight seconds at the latest, reads "nicht erreichbar". With the panel closed nothing is called, and the app only says "gekoppelt".
- **No network by itself:** opening the panel connects to nothing. As long as nothing is paired, the app stays offline and the panel says so.
- **Motion** only when something changed (an app asks, a thread closes, a paired app moves into the header), and none under `prefers-reduced-motion`.

The switch is a custom element, `<app-constellation>` (`app/src/lib/apps/constellation.js`), that knows nothing of UCEP or of this app: it is given a list of apps and every word it shows, and says what the person did (`connect`, `disconnect`, `approve`, `decline`). Names from other apps are only ever set as text, and its styles are a constructed stylesheet, so it runs under the page's Content-Security-Policy. `app/src/lib/apps/model.js` turns what this app knows into that list; `AppSwitch.svelte` wires the two.

## Pairing

An app is paired by invitation (a link or a QR code) or by a six-digit code. A stranger gets `help` and nothing else.

## What a paired app may ask

- **Eigenbelege:**
  - `create-eigenbeleg` asks for one;
  - `status` returns its state;
  - `get-pdf` returns its PDF.
- **Issued invoices** (since extension 0.2.0):
  - `list-issued` lists them, with their PDFs by `get-pdf`;
  - `record-payment` reports which were paid. The list and the invoice then say bezahlt, teilweise bezahlt, offen or überfällig.
- **Output VAT** (since 0.3.0): each listed invoice also carries its net, its VAT breakdown by rate and category (`S`, `AE` reverse charge, `E` small business, …) and the customer's VAT ID. So the bookkeeping app has the output VAT without reading the PDF.
- **XRechnung** (since 0.4.0): `get-xml` returns the XML of an issued invoice whose customer gets one ([e-invoices.md](e-invoices.md)), and `list-issued` names each invoice's files (`"formats": ["pdf", "xrechnung"]`). So a bookkeeping app such as Belege can keep the XML as the original.
  - `invoice:issued:read` opens it, as it opens the PDFs. The XML also carries the customer's e-mail address and buyer reference, which the PDF does not print.
  - It comes through the relay too: an XRechnung below 44 KiB fits the 64 KiB a relayed answer may weigh. A PDF comes only on a direct connection.
- **Drafts** (since 0.5.0): `create-draft` proposes an invoice. It becomes a draft with this app's defaults, marked "vorgeschlagen von …", once per reference; the person here completes and issues it. `status` then tells the number. An AI agent on your own computer does this with the tool in `agent/`, on the same computer without a relay ([agent.md](agent.md)).
- **ZUGFeRD** (since 0.5.0): for a customer who gets ZUGFeRD, `get-pdf` returns the hybrid, a PDF/A-3b with the XML embedded as `factur-x.xml` ([e-invoices.md](e-invoices.md)). `list-issued` names it `"formats": ["pdf", "zugferd"]`. `get-xml` stays for an XRechnung: the XML of a ZUGFeRD invoice is inside its PDF, and that PDF is the original.

## The address book: a customer from `contacts`

The other way round, the app is a consumer of an address book's `contacts` extension (ucep-spec `extensions/contacts.md`; deContact offers it). Under "Verbindungen → Adressbuch" the user pastes the address book's invitation or provider link; the passkey proves the user's DID (the address book requires one), and the address book's human types the six digits the app shows.

- **Asked for:** `contacts:card:search`, `contacts:card:read`, `contacts:card:create` and `contacts:form-link:create`, nothing else. The person may untick any of them in the address book; granted fewer, the app offers only what was granted. An app paired before it asked for all four pairs again: the box under "Verbindungen" names what is missing, and the new grant replaces the old one.
- **In the draft:** a search box above the customer fields. After two characters and a pause it shows up to ten matches (name, organization, city). Picking one fetches that card (`get`) and fills the customer: organization or name, the address, post code, city and country (an ISO code), the invoice e-mail, and the VAT ID and buyer reference from the extra fields `vat-id` and `buyer-reference`. The card's `ref` stays with the customer as `contact`. The customer number is the invoice app's own ([app.md](app.md)): one on the card (the extra field `customer-number`) is taken only for a customer the invoices have none for, and the app writes none back.
- **A new customer by link:** below the search, "Neuer Kunde? Per Link fragen" asks the address book (`form-link`) for a one-time link to a form made from this app's billing template, `app/src/lib/contacts/billing-template.json`. The form asks for name (and company), street, post code, city, country and invoice e-mail, plus the extra fields `vat-id` and `buyer-reference`. The template keeps every rule of the spec, which `form-template.spec.js` checks against the spec's test vectors. The app asks with the template's CID: CIDv1, json codec, SHA-256, as an address book makes it when the file is added.
  - The app serves the template over no network: Bitswap stays off the UCEP node. An address book that has not added it answers `template-unreachable`. The app then offers the file ("Vorlage herunterladen", also in the address book box); the person adds it once in the address book (deContact: Einstellungen → Formular-Links → "Aus einer Datei hinzufügen") and asks again.
  - While the address book fetches the template or asks its person (`template-pending`), the app asks again after `retryAfterMs` (at least one second, at most half a minute, for five minutes in all) with a new `requestId`. After a request that got no answer at all, the person's retry uses the same `requestId`, so a link that was made but lost in transit comes back instead of a second one.
  - `template-declined`, `template-invalid` and `too-many-open-links` (50 per app) are explained.
  - The link is shown to copy or to send by e-mail. The app never opens it, never logs it, and keeps it only on screen, until the page changes or the link expires. Once the customer has sent the form, the search finds their card like any other.
- **A new customer, typed in:** "Neuer Kunde? Hier eintippen" opens separate fields: first and last name, company, street, post code, city, country (an ISO code from a list, the issuer's country first), invoice e-mail, VAT ID and buyer reference. "Übernehmen" fills the draft's customer from them as from a picked card.
  - **An existing contact first:** while the name or the company is typed, the address book is searched (with `contacts:card:search`), and its matches are offered to take over instead.
  - **"Auch in Kontakte speichern"** is ticked by default, and shown only when the grant has `contacts:card:create`; otherwise a hint offers to connect again. Ticked, the app makes the card from the fields (`app/src/lib/contacts/added-card.js`), with the VAT ID and buyer reference as the extra fields `vat-id` and `buyer-reference`, the ones the search reads back.
  - **Checked before it is queued:** the card is checked by the rules an address book checks `add` by. They are deContact's, ported, and `added-card.spec.js` runs them against the spec's `contacts-add-v1.json`. A card that breaks one is not queued: the field is named.
  - **The queue** (`app/src/lib/contacts/outbox.js`) is kept in the sealed settings, one record per card, with the id the app chose for it once. A card goes out at once, and otherwise on the next contact: when UCEP starts, after any other answer of the address book, when the person comes back to the tab, or on "Jetzt senden". Cards go oldest first.
  - **Sending again:** the address book answers a known id with the same card's `ref`, so sending a card again after a lost answer never makes a second one. It always adds and never says that a similar card exists; that is why the app searches first.
  - **Answers:**
    - The `ref` of the new card goes to the draft it was typed in, as a picked card's does, while that draft is still a draft. An issued invoice keeps its customer as issued.
    - A pause the address book asks for (`RATE_LIMITED`, `too-many-cards`, at most 100 cards per hour in deContact) is waited out (`retryAfterMs`).
    - A closed address book, a revoked grant (`PAIRING_REQUIRED`) and a grant without the scope (`SCOPE_MISSING`) keep the card and say what to do.
    - A card the address book refuses (`card-invalid`) is set aside with the field it names and never sent again on its own.
    - The person can discard a card at any time.
  - **What leaves the app:** only a card the person typed in and left ticked. A card goes from the queue once the address book has taken it or the person discards it: its record is emptied and marked deleted (like every record of the books, its earlier versions stay in the sealed log). Nothing of a card is logged. The draft and issuing never wait for it.
  - **Not yet:** a mailbox on the relay for each grant (stage 2 of #90), so that a card arrives even when the two apps are never open at the same time.
- **Every answer is checked** against the extension's limits and refused as a whole when it breaks them.
- **Closed address book:** it answers only while it is open. The draft then offers to open it and to try again, and the customer is typed by hand.
- **The DID:** the passkey provider spells the passkey's P-256 key with the uncompressed point; `@le-space/ucep` binds it as `did:key` spells it, compressed, which is what an address book checks and shows. The box under "Verbindungen → Adressbuch" shows it in that spelling, to compare with the address book's pairing dialog. The badge in the header still shows the provider's spelling of the same key.

## What the relay sees

The peer id comes from the books' vault, and the grants are kept sealed. The app connects to the relay only while an app is paired or an address book is connected, or when asked to under "Verbindungen". The relay sees the device's IP address. What is typed into the search box, a form link's label and answer, and a card typed in the draft go between the app and the address book, end-to-end encrypted.
