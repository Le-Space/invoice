# Invoice

Invoices that live in your own store, not on somebody's server.

- **The core:** plain JavaScript for records, number series, templates, PDF and payment codes.
- **The app:** a PWA on that core, opened by a passkey. The books are sealed in the browser. A backup goes to Aleph Cloud as one sealed file. Paired apps such as [Belege](https://github.com/Le-Space/belege) ask it for receipts over [UCEP](https://github.com/Le-Space/ucep-spec).

This repository continues the invoice chapter `invoice01` of [Le-Space/simple-todo](https://github.com/Le-Space/simple-todo). The history of its core modules came along; references like `Le-Space/simple-todo#43` in old commit messages point to pull requests there.

## What works

- **Invoices in euros and in crypto** (BTC, ETH, USDC, POL, NYM, AKT):
  - a draft editor, with currency and network chosen in the draft;
  - issuing with the next number of this passkey's circle, which can go on from another program's;
  - two layouts, a logo and a text template, with an example invoice while they are changed ([docs/template.md](docs/template.md));
  - the PDF with a GiroCode or a payment code;
  - a Storno;
  - sharing an issued invoice's files through the device's share sheet, or, where a browser cannot share files, downloading them and opening a mail to the customer. Nothing leaves the device except through the app the user picks.
  - the VAT in euros on an invoice in another currency.
- **Passkeys:** a passkey opens the books. A second key, a YubiKey say, gets a slot of its own in the books' vault, and a key can be removed again, which renews the vault.
- **Backup:** a backup of the books on Aleph Cloud, made from the browser. On an empty device the books come back with the paying account's address and a passkey that was registered when the backup was made.
- **E-invoices:** for a customer who gets one, an XRechnung (CII, EN 16931) beside the PDF, or ZUGFeRD / Factur-X, a PDF/A-3b with the same XML embedded. In CI, KoSIT's validator checks the XML and veraPDF the PDF/A. The app checks the mandatory fields before issuing.
- **Connections:** the UCEP `invoice` extension for paired apps:
  - Eigenbelege;
  - the issued invoices, with their net, VAT breakdown and the customer's VAT ID, and their PDFs (ZUGFeRD ones with the XML inside) and XRechnungen;
  - payments reported back;
  - invoice drafts proposed by another app, or by an AI agent on your own computer with the command-line tool in `agent/`. A person checks and issues them.
  - the other way round, a customer from a paired address book (the `contacts` extension, e.g. deContact): searched in the draft, the card picked fills the customer. A new customer gets a one-time link to a form for their billing address, made from this app's template; the address book keeps what they enter, and the search finds it. A new customer typed in the draft goes to the address book as a card too, unless the person unticks "Auch in Kontakte speichern"; while the address book is closed, the card waits, sealed, and goes on the next contact.

Not yet: offers, sync between one's own devices, sending by Peppol. See [docs/roadmap.md](docs/roadmap.md).

## Two rules

- **The books stay off the network.** OrbitDB and Helia run on an offline node. Only two things leave the device:
  - a sealed backup, to Aleph;
  - while an app or an address book is paired, what goes over UCEP, end-to-end encrypted through a relay.
- **An issued invoice is never rewritten.** A correction is a Storno plus a new invoice.

## Is this really the published app?

You need not believe us: every version has a fingerprint, the CID, computed from its files. GitHub writes it onto the [release](https://github.com/Le-Space/invoice/releases/latest), and the domain [says which one it serves](https://dns.google/query?name=_dnslink.rechnung.le-space.de&type=TXT). Compare the two in a minute, compute the CID from the download yourself, check that it is signed, or build the release from the code: **[how to check, and what it shows](docs/verify.md)** ([Deutsch](docs/verify.de.md)).

## Read more

| Topic                                             | English                                    | Deutsch                                          |
| ------------------------------------------------- | ------------------------------------------ | ------------------------------------------------ |
| The core modules                                  | [docs/core.md](docs/core.md)               | [docs/core.de.md](docs/core.de.md)               |
| Currencies, crypto invoices, payment codes        | [docs/currencies.md](docs/currencies.md)   | [docs/currencies.de.md](docs/currencies.de.md)   |
| E-invoices: XRechnung and ZUGFeRD                 | [docs/e-invoices.md](docs/e-invoices.md)   | [docs/e-invoices.de.md](docs/e-invoices.de.md)   |
| The app: pages, passkeys, the vault, a second key | [docs/app.md](docs/app.md)                 | [docs/app.de.md](docs/app.de.md)                 |
| The look, the text template and the numbers       | [docs/template.md](docs/template.md)       | [docs/template.de.md](docs/template.de.md)       |
| Backup and restore                                | [docs/backup.md](docs/backup.md)           | [docs/backup.de.md](docs/backup.de.md)           |
| Connections: the UCEP invoice extension           | [docs/connections.md](docs/connections.md) | [docs/connections.de.md](docs/connections.de.md) |
| An AI agent proposes invoices: the tool `agent/`  | [docs/agent.md](docs/agent.md)             | [docs/agent.de.md](docs/agent.de.md)             |
| What comes next                                   | [docs/roadmap.md](docs/roadmap.md)         | [docs/roadmap.de.md](docs/roadmap.de.md)         |
| Deploy: rechnung.le-space.de on Aleph             | [docs/deploy.md](docs/deploy.md)           | [docs/deploy.de.md](docs/deploy.de.md)           |
| Is this the published app? How anybody checks it  | [docs/verify.md](docs/verify.md)           | [docs/verify.de.md](docs/verify.de.md)           |

Working on this repository, for people and AI agents alike: [AGENTS.md](AGENTS.md). Never put real invoice data into the repository or onto GitHub.

## Develop

```bash
pnpm install
pnpm test          # the core
pnpm lint
pnpm app:dev       # the app, on http://localhost:5173
pnpm app:test      # the app's unit specs
pnpm app:e2e       # the app in a browser, with a virtual passkey
pnpm xrechnung:validate   # the XRechnung fixtures through KoSIT (needs Java 11+)
pnpm zugferd:validate     # the ZUGFeRD fixtures through veraPDF and KoSIT (needs Java 11+)
```

## License

AGPL-3.0-or-later, see [LICENSE](LICENSE), like Belege and the `@le-space/*` packages it uses (`@le-space/einvoice`). Code ported from other projects keeps a note of its origin; the orbitdb port keeps its MIT notice. The embedded DejaVu font (src/core/fonts/) keeps its own licence, see [src/core/fonts/LICENSE.dejavu](src/core/fonts/LICENSE.dejavu).
