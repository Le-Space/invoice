# Changelog

What changed in each release of the app (rechnung.le-space.de). `release.yml`
turns "Unreleased" into the version and its date, and the GitHub release takes
that section as its notes.

## [Unreleased]

- The settings are easier to get around (#107): one page in four chapters – Unternehmen, Zahlung, Neue Rechnungen, Schlüssel & Sicherung – with a jump menu, beside the page on a wide screen and as a row that stays at the top on a phone. "Speichern" is a bar that stays at the bottom of the screen; it says when something is not saved yet, has "Verwerfen", and leaving the page with unsaved changes asks first. The boxes not everybody needs (commercial register, XRechnung, crypto addresses, payment in Bitcoin) say so and are folded to one line while nothing is in them. "Voreinstellungen" is now "Vorgaben". Nothing about what is stored changes.
- Paying out on request (#105): in the settings, under "Zahlung in Bitcoin", "Stand abrufen" asks the payout service what waits to be paid out, what is on its way to the bank and what went last, and "Jetzt überweisen" asks it to send what waits in one transfer to the bank account it has on file. The request names no amount and no destination. Asking is a permission of its own at the service, beside registering invoices; the app says so when the key lacks it, and says when nothing waits, when the service's limit for the day is used up, when it is stopped or cannot be reached. Nothing is asked before somebody clicks.

## [0.4.0] – 2026-12-20

- A euro invoice can also be paid in Bitcoin ("Auch in Bitcoin zahlbar" in the settings, with the payout service's address). Issuing registers the invoice with the service — number, amount due, due date and a random token, nothing about the customer — and freezes the link to its payment page into the invoice. The PDF shows the link, clickable, and a QR code beside the GiroCode; a Storno closes the page. If the service cannot be reached, the invoice is issued without the link and the page says so; the bank transfer always works. Invoices without a link print byte for byte as before.
- The customer from an address book: under "Verbindungen → Adressbuch" the app pairs with an address book that offers UCEP `contacts` (deContact), asking only to search and to read the card picked, bound to the passkey's DID, which the box shows as the address book sees it. In the draft a search box finds customers by name, company or city; the card picked fills name, address, post code, city, country, invoice e-mail, VAT ID and buyer reference, and its reference stays with the draft. When the address book is closed, the draft says so and is typed by hand as before.
- A new customer by link: in the draft, "Neuer Kunde? Per Link fragen" asks the paired address book for a one-time link to a form for the customer's billing address (name, address, country, invoice e-mail, VAT ID, buyer reference), made from the app's own template. The link is shown to copy or send by e-mail; once the customer has sent the form, the search finds their card. The address book gets the template once, as a file the app offers. An address book connected before has to be connected again to allow form links.
- A new customer typed in: in the draft, "Neuer Kunde? Hier eintippen" has separate fields (name, company, street, post code, city, country from a list, invoice e-mail, VAT ID, buyer reference) and fills the customer from them. While the name is typed, a contact the address book already holds is offered first. "Auch in Kontakte speichern", ticked by default, sends the card to the paired address book. If it is closed, the card waits, sealed with the books, and goes on the next contact, with an id of its own, so it never arrives twice. The invoice never waits for it. Only such a card leaves the app. An address book connected before has to be connected again to allow it.
- More tax modes (#96): not taxable here (O, service to a customer outside the EU), intra-EU supply (K), export (G) and exempt (E, with the provision typed in the draft). Before issuing, the app checks what each needs (customer country, VAT ids, register number for an e-invoice), prints the note, and the XRechnung carries the matching category and exemption reason. The note texts are a first wording, to be checked by a tax adviser.
- An invoice written after it was paid (#98): "Bereits bezahlt" in the draft takes the day, the way (from a list or typed) and a reference. The invoice confirms the payment instead of asking for it: amount due 0,00 €, no due date, no GiroCode, no crypto payment code, no payment page; the XRechnung states it as prepaid. The invoice date stays the day it is written.
- Another app proposes a draft (UCEP invoice 0.5.0 `create-draft`, scope `invoice:draft:create`): one customer and lines, prices net or gross, optionally already paid and in crypto, at most once per reference. The draft is marked "vorgeschlagen von …" and is numbered and issued here as any other. Belege uses it to ask for the invoice of an incoming payment (Le-Space/belege#1179). An app paired before has to be paired again to allow it.
- Invoice layout 2 and the invoice's language (#102): the date, delivery date and contact sit beside the address, the heading reads "Rechnung Nr. …", the bank account has rows of its own and the footer has columns. A draft chooses German or English, by default from the customer's country (German for DE, AT, CH, LI, English otherwise); the letter, labels and file name follow it. Layout and language are frozen when the invoice is issued: invoices issued before print byte for byte as they did.

## [0.3.0] – 2026-12-16

- The letter has an editor in the settings: a Markdown template for the opening and the closing, with a live preview, warnings for unknown or empty placeholders, the placeholders to insert with a click, download, upload and a suggestion to start from. The commercial register and the managing director can now be entered too (footer and letter).
- A draft has a preview of the whole invoice as issuing would show it, and an "Entwurf als PDF" button. A draft's PDF says "Entwurf – keine gültige Rechnung" where the number goes; issued PDFs are unchanged.
- A new invoice starts in euros, and its currency and network are chosen in the draft: the template picker beside "Neue Rechnung" is gone. An invoice paid on a chain is issued with the letter from the settings plus one sentence on currency and network, instead of a fixed letter per chain.

## [0.2.0] – 2026-12-08

- One passkey for Belege and this app: new passkeys are made under `belege.le-space.de` where the browser supports related origins (Chrome/Edge 128+, Safari 18+), with this app's own PRF input, so neither app can open the other's books. Passkeys made here before keep working; Firefox makes passkeys of this site.
- A release starts the deploy on its tag, so the environment `production` (tags `v*.*.*` only) lets it publish without a run by hand.

## [0.1.0] – 2026-12-08

- First release on Aleph IPFS at https://rechnung.le-space.de.
