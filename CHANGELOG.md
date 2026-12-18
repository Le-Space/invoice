# Changelog

What changed in each release of the app (rechnung.le-space.de). `release.yml`
turns "Unreleased" into the version and its date, and the GitHub release takes
that section as its notes.

## [Unreleased]

- A euro invoice can also be paid in Bitcoin ("Auch in Bitcoin zahlbar" in the settings, with the payout service's address). Issuing registers the invoice with the service — number, amount due, due date and a random token, nothing about the customer — and freezes the link to its payment page into the invoice. The PDF shows the link, clickable, and a QR code beside the GiroCode; a Storno closes the page. If the service cannot be reached, the invoice is issued without the link and the page says so; the bank transfer always works. Invoices without a link print byte for byte as before.
- The customer from an address book: under "Verbindungen → Adressbuch" the app pairs with an address book that offers UCEP `contacts` (deContact), asking only to search and to read the card picked, bound to the passkey's DID, which the box shows as the address book sees it. In the draft a search box finds customers by name, company or city; the card picked fills name, address, post code, city, country, invoice e-mail, VAT ID and buyer reference, and its reference stays with the draft. When the address book is closed, the draft says so and is typed by hand as before.
- A new customer by link: in the draft, "Neuer Kunde? Per Link fragen" asks the paired address book for a one-time link to a form for the customer's billing address (name, address, country, invoice e-mail, VAT ID, buyer reference), made from the app's own template. The link is shown to copy or send by e-mail; once the customer has sent the form, the search finds their card. The address book gets the template once, as a file the app offers. An address book connected before has to be connected again to allow form links.
- A new customer typed in: in the draft, "Neuer Kunde? Hier eintippen" has separate fields (name, company, street, post code, city, country from a list, invoice e-mail, VAT ID, buyer reference) and fills the customer from them. While the name is typed, a contact the address book already holds is offered first. "Auch in Kontakte speichern", ticked by default, sends the card to the paired address book. If it is closed, the card waits, sealed with the books, and goes on the next contact, with an id of its own, so it never arrives twice. The invoice never waits for it. Only such a card leaves the app. An address book connected before has to be connected again to allow it.

## [0.3.0] – 2026-12-16

- The letter has an editor in the settings: a Markdown template for the opening and the closing, with a live preview, warnings for unknown or empty placeholders, the placeholders to insert with a click, download, upload and a suggestion to start from. The commercial register and the managing director can now be entered too (footer and letter).
- A draft has a preview of the whole invoice as issuing would show it, and an "Entwurf als PDF" button. A draft's PDF says "Entwurf – keine gültige Rechnung" where the number goes; issued PDFs are unchanged.
- A new invoice starts in euros, and its currency and network are chosen in the draft: the template picker beside "Neue Rechnung" is gone. An invoice paid on a chain is issued with the letter from the settings plus one sentence on currency and network, instead of a fixed letter per chain.

## [0.2.0] – 2026-12-08

- One passkey for Belege and this app: new passkeys are made under `belege.le-space.de` where the browser supports related origins (Chrome/Edge 128+, Safari 18+), with this app's own PRF input, so neither app can open the other's books. Passkeys made here before keep working; Firefox makes passkeys of this site.
- A release starts the deploy on its tag, so the environment `production` (tags `v*.*.*` only) lets it publish without a run by hand.

## [0.1.0] – 2026-12-08

- First release on Aleph IPFS at https://rechnung.le-space.de.
