# E-invoices: XRechnung and ZUGFeRD

_Deutsch: [e-invoices.de.md](e-invoices.de.md)_

An invoice can go out in one of two e-invoice formats. Both carry the same XML: UN/CEFACT CII (D16B), EN 16931.

- **XRechnung**, beside its PDF. The CIUS is XRechnung 3.0.
- **ZUGFeRD / Factur-X**: one PDF/A-3b with the XML embedded as `factur-x.xml`. A person reads the page, and the recipient's bookkeeping reads the XML. The profile is EN 16931, or XRECHNUNG for a public body.

How they are checked:

- in CI, every made-up fixture goes through the **KoSIT validator**;
- every ZUGFeRD PDF also goes through **veraPDF** (PDF/A-3B);
- in the app, the mandatory fields are checked before the invoice is issued. A ZUGFeRD invoice to a business is checked by the rules of EN 16931, everything else by the stricter ones of the XRechnung.

What is not here yet: sending by Peppol or to public portals.

## In the app

1. **Einstellungen → Für die XRechnung:**
   - the contact person (BT-41);
   - the post code, city and country (ISO 3166-1, e.g. `DE`) of the issuer.

   The phone, the e-mail, the VAT id or tax number and the IBAN are the ones above. Post code and city are taken from a "12345 Musterstadt" line of the address where there is one.

2. **A draft → Rechnungsformat → "PDF und XRechnung"** or **"ZUGFeRD (PDF mit XML darin)"**:
   - the customer's buyer reference (BT-10). XRechnung wants it on every invoice; for a public body it is the Leitweg-ID.
   - an e-mail address for invoices (BT-49);
   - post code, city and country.

   ZUGFeRD for a business needs only the country (BT-55) of these; the rest is optional. With a Leitweg-ID as buyer reference it needs all of them.

3. **Until it is all there**, the draft lists what is missing, and "Ausstellen" stays off.
4. **An issued invoice:**
   - an XRechnung offers "XRechnung herunterladen" beside the PDF;
   - a ZUGFeRD invoice offers one file, "ZUGFeRD-PDF herunterladen".
5. **A paired app** such as Belege fetches the invoice over UCEP ([connections.md](connections.md)) and keeps it as the original:
   - an XRechnung with `get-xml`;
   - a ZUGFeRD invoice with `get-pdf`, as the hybrid PDF.

**The address stays the free text the PDF prints.** Post code, city and country are kept beside it, and the check refuses a post code or city that the free text does not name. So the PDF and the XML cannot name two places. The street is read from the free text when the invoice is issued, also from an address in one line (`Musterstraße 1, 12345 Musterstadt`), and kept with the invoice (`streetLines`), so its XML is the same at every download.

**A period of service** ("Leistung von") goes out as a sentence in the note (BT-22), with its last day as the delivery date (BT-72): `@le-space/einvoice` does not write the billing period (BG-14) yet.

The format is kept with the invoice's customer, a new draft starts with the one of the settings, and a Storno keeps it. Invoices issued before this lack the new fields, so they have no XRechnung; they stay valid PDFs.

## What the app checks, and what KoSIT checks

KoSIT is the reference: it is the check a recipient's portal runs. It needs Java, so it cannot run in this app. Instead, the app checks before issuing what KoSIT would reject the invoice for (`src/core/xrechnung-rules.js`, with the rules of [`@le-space/einvoice`](https://github.com/Le-Space/belege/tree/main/packages/einvoice), which the Eigenbeleg API shares):

| Rule                           | What                                                                                                                         |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| BR-DE-5, -6, -7                | The seller's contact name, phone (at least three digits, BR-DE-27) and e-mail                                                |
| PEPPOL-EN16931-R020, R010      | The seller's and the buyer's electronic address. The seller's is its e-mail. KoSIT merges these Peppol rules into XRechnung. |
| BR-DE-3, -4, -8, -9; BR-9, -11 | Post code, city and country of both, each on its own                                                                         |
| BR-DE-15                       | The buyer reference                                                                                                          |
| BR-DE-16; BR-AE-02             | A VAT id or a tax number; for reverse charge, the VAT id                                                                     |
| BR-DE-1, -23                   | The IBAN, except on a Storno                                                                                                 |
| BR-CL-04                       | A currency with an ISO 4217 code: EUR, USD, CHF, GBP. A crypto invoice has no XRechnung.                                     |
| BR-27                          | No negative price. A discount is a line with a negative quantity.                                                            |

### XRechnung

`scripts/kosit.sh` runs KoSIT over the fixtures in `scripts/xrechnung-fixtures.js`:

- 19 %, 7 % with a discount line, and 0 %;
- reverse charge to Austria, and a small business under § 19 UStG;
- a Storno;
- a public body with a Leitweg-ID;
- an invoice in US dollars with its VAT in euros;
- an invoice with a link to its payment page.

It downloads the validator (1.6.3) and the configuration (release 2026-08-31, XRechnung 3.0.2), both pinned by SHA-256. It fails when KoSIT does not accept a fixture. Locally, with Java 11 or later:

```bash
pnpm xrechnung:validate
```

### ZUGFeRD

`scripts/zugferd.sh` draws the fixtures in `scripts/zugferd-fixtures.js` as ZUGFeRD PDFs:

- 19 %;
- reverse charge;
- a Storno;
- a public body with its Leitweg-ID, which makes the profile XRECHNUNG;
- 19 % with a payment page, whose link stands in the PDF and in the XML;
- the classic layout with a logo, a period and a payment page in Bitcoin beside the GiroCode, for a customer without buyer reference and e-mail address.

Then it checks each one twice:

1. **veraPDF** (1.30.3, pinned by SHA-256) checks the PDF against PDF/A-3B.
2. **KoSIT** checks the XML read back out of the PDF:
   - the XRECHNUNG profile with the XRechnung configuration;
   - the EN 16931 profile with the CII schema and the CEN Schematron of the same configuration (`scripts/kosit-en16931.xml`). The XRechnung configuration has no scenario of its own for plain EN 16931.

Any rule that fails fails the build. A spec reads the embedded XML back and compares its totals with the ones the PDF prints. Locally, with Java 11 or later:

```bash
pnpm zugferd:validate
```

## How the XML is made

`src/core/xrechnung.js` writes the XML from the issued record, through `@le-space/einvoice` (`src/core/einvoice.js` reads the record as an e-invoice). It uses the same `computeTotals` as the PDF, and a spec reads the totals back.

- **Storno:** a credit note (type code 381). The quantities are positive again, it names the invoice it cancels (BT-25), and its payment means is "not defined", since it pays nothing in.
- **Tax modes:** reverse charge is category AE with `VATEX-EU-AE`; § 19 UStG is category E. Both give their reason (BT-120).
- **Payment:** a euro invoice is paid by SEPA credit transfer (58), another currency by credit transfer (30), both to the IBAN.
- **Payment page:** an invoice with a link to one ([app.md](app.md#paying-a-euro-invoice-in-bitcoin)) names it in the text beside the account (BT-82), as `Online bezahlen: https://…`. EN 16931 has no field of its own for such a link. The XML is written anew at every download, so the invoice keeps whether it was issued with the link there (`paymentPage.inEInvoice`); the XML of one issued before stays as it was.
- **Another currency:** it states its VAT in euros too (BT-6, BT-111), at the rate on the invoice.
- **Units:** they go out as UN/ECE Recommendation 20 codes: Stück H87, Stunde HUR, Tag DAY, Monat MON, Pauschale LS. A unit typed by hand that is not known goes out as C62 ("one").

## How the ZUGFeRD PDF is made

`src/core/facturx.js` turns the drawn invoice into a PDF/A-3b, with `makeFacturX` from `@le-space/einvoice`. Every other invoice stays the plain PDF it was, byte for byte.

- **The XML** is `xrechnungXml` with one change: a business gets the EN 16931 guideline (BT-24 `urn:cen.eu:en16931:2017`). A public body gets the XRechnung guideline. The app recognises a public body by the Leitweg-ID in the buyer reference. An XRechnung is EN 16931 with more rules, so the XML passes both.
- **The associated file:** the XML is embedded as `factur-x.xml`, with `AFRelationship /Alternative` and the MIME type `text/xml`. It is listed in `/AF` on the catalogue and in the EmbeddedFiles name tree.
- **XMP:**
  - `pdfaid` part 3, conformance B;
  - the Factur-X extension schema, with `fx:DocumentType` INVOICE, `fx:DocumentFileName` factur-x.xml, `fx:Version` 1.0 and `fx:ConformanceLevel`. A Storno is an INVOICE too; the XML's type code 381 says that it is a credit note.
  - the same title, producer, creator and dates as the document information dictionary.
- **Colours:** the output intent is sRGB. The profile is `sRGB-v2-micro.icc` from [Compact ICC Profiles](https://github.com/saucecontrol/Compact-ICC-Profiles), CC0 1.0, inlined in `@le-space/einvoice` (`src/srgb-icc.js` there).
- **Fonts:** DejaVu Sans, embedded. The Helvetica fallback of the plain PDF is refused, since PDF/A wants every font in the file.
- **Same bytes every time:** the dates are the moment the invoice was issued, and the file identifier comes from the XML. So the SHA-256 and the CID that UCEP's `get-pdf` names for it hold.
- **No encryption.**

A draft is drawn as a plain PDF. Only an issued invoice has its XML.
