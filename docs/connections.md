# Connections: the UCEP invoice extension

_Deutsch: [connections.de.md](connections.de.md)_

The app serves the UCEP `invoice` extension ([Le-Space/ucep-spec](https://github.com/Le-Space/ucep-spec)) through a relay. It uses the Le-Space relays, as their two wallets register them on Aleph; `VITE_RELAY_ADDRS` overrides them, and a fallback list is used when Aleph cannot be asked.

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
- **ZUGFeRD** (since 0.5.0): for a customer who gets ZUGFeRD, `get-pdf` returns the hybrid, a PDF/A-3b with the XML embedded as `factur-x.xml` ([e-invoices.md](e-invoices.md)). `list-issued` names it `"formats": ["pdf", "zugferd"]`. `get-xml` stays for an XRechnung: the XML of a ZUGFeRD invoice is inside its PDF, and that PDF is the original.

## The address book: a customer from `contacts`

The other way round, the app is a consumer of an address book's `contacts` extension (ucep-spec `extensions/contacts.md`; deContact offers it). Under "Verbindungen → Adressbuch" the user pastes the address book's invitation or provider link; the passkey proves the user's DID (the address book requires one), and the address book's human types the six digits the app shows.

- **Asked for:** `contacts:card:search` and `contacts:card:read`, nothing else. Granted fewer, the app offers only what was granted.
- **In the draft:** a search box above the customer fields. After two characters and a pause it shows up to ten matches (name, organization, city). Picking one fetches that card (`get`) and fills the customer: organization or name, the address, post code, city and country (an ISO code), the invoice e-mail, and the VAT ID and buyer reference from the extra fields `vat-id` and `buyer-reference`. The card's `ref` stays with the customer as `contact`.
- **Every answer is checked** against the extension's limits and refused as a whole when it breaks them.
- **Closed address book:** it answers only while it is open. The draft then offers to open it and to try again, and the customer is typed by hand.
- **The DID:** the passkey provider spells the passkey's P-256 key with the uncompressed point; `@le-space/ucep` binds it as `did:key` spells it, compressed, which is what an address book checks and shows. The box under "Verbindungen → Adressbuch" shows it in that spelling, to compare with the address book's pairing dialog. The badge in the header still shows the provider's spelling of the same key.

## What the relay sees

The peer id comes from the books' vault, and the grants are kept sealed. The app connects to the relay only while an app is paired or an address book is connected, or when asked to under "Verbindungen". The relay sees the device's IP address. What is typed into the search box goes to the address book, end-to-end encrypted.
