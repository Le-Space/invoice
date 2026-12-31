# The core

_Deutsch: [core.de.md](core.de.md)_

The app is built on these modules ([app.md](app.md)).

`src/core/` – pure modules, no network, no UI, each with its own spec:

| Module                               | Does                                                                                                                                                                                         |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `records.js`                         | The invoice record, issuing (the act that freezes it), Storno, `foldCancellations`                                                                                                           |
| `numbering.js`, `series.js`          | Number series per identity, e.g. `2026-00000-001`                                                                                                                                            |
| `currency.js`                        | The currencies an invoice can be in: EUR, USD, CHF, GBP, BTC, ETH, USDC, NYM, AKT, POL                                                                                                       |
| `money.js`                           | Integer smallest units as strings, rounding once, totals per VAT rate, VAT in euros                                                                                                          |
| `customers.js`, `settings.js`        | Customer directory and issuer settings                                                                                                                                                       |
| `customer-numbers.js`                | Which number a customer has, by the invoices, and which is free                                                                                                                              |
| `document.js`, `labels.js`           | The document model a PDF is drawn from, and the words it needs                                                                                                                               |
| `template.js`                        | Letter, payment block and closing from a Markdown template the reader owns; the sentence on currency and network for chains; the placeholders an editor offers and the ones no invoice fills |
| `line-text.js`                       | A line typed as one text: description, subtitle, bullets                                                                                                                                     |
| `pdf.js`                             | The PDF (pdf-lib, embedded DejaVu font)                                                                                                                                                      |
| `pdf-classic.js`, `pdf-tools.js`     | The classic layout (3) and what both layouts share: logo, links, QR codes, wrapping                                                                                                          |
| `girocode.js`                        | EPC069-12 GiroCode for a SEPA transfer                                                                                                                                                       |
| `bip21.js`                           | BIP-21 URI for a Bitcoin payment, address checksum checked                                                                                                                                   |
| `eip681.js`                          | EIP-681 URI for Ether or an ERC-20 token on any EVM chain, EIP-55 checksum                                                                                                                   |
| `crypto-lines.js`                    | Invoice lines from crypto transactions as Belege books them, with their source kept on the line                                                                                              |
| `payment-code.js`                    | The code a crypto invoice carries: BIP-21, EIP-681 (ETH, POL, USDC) or the address (NYM, AKT)                                                                                                |
| `networks.js`                        | The chains a crypto invoice is paid on, with Belege's chain ids and USDC contracts                                                                                                           |
| `eigenbeleg.js`, `eigenbeleg-pdf.js` | Self-issued receipts (Eigenbelege) for UCEP `create-eigenbeleg`: checked arguments, their own number range, the PDF                                                                          |
| `payments.js`                        | Payments of an issued invoice, reported (UCEP `record-payment`) or entered by hand: by reference, part payments, due day                                                                     |
| `duplicates.js`                      | One number on two invoices is reported, not renumbered                                                                                                                                       |
| `xrechnung-rules.js`                 | What an XRechnung needs, checked before issuing (rules from `@le-space/einvoice`), under the app's problem keys                                                                              |
| `xrechnung.js`, `einvoice.js`        | An issued invoice as XRechnung, written by `@le-space/einvoice` from the record as `einvoice.js` reads it                                                                                    |
| `facturx.js`                         | The PDF as ZUGFeRD / Factur-X (PDF/A-3b, the CII embedded), made by `@le-space/einvoice`                                                                                                     |

`src/i18n/` – the German and English words of the printed invoice.
