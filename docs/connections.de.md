# Verbindungen: die UCEP-Rechnungserweiterung

_English: [connections.md](connections.md)_

Die App bietet die UCEP-Erweiterung `invoice` an ([Le-Space/ucep-spec](https://github.com/Le-Space/ucep-spec)), über einen Relay. Sie nutzt die Le-Space-Relays, so wie ihre beiden Wallets sie bei Aleph eintragen; `VITE_RELAY_ADDRS` ersetzt sie, und eine Ersatzliste greift, wenn Aleph nicht zu erreichen ist.

## Koppeln

Eine App wird per Einladung gekoppelt (ein Link oder ein QR-Code) oder mit einem sechsstelligen Code. Ein Fremder bekommt `help` und sonst nichts.

## Was eine gekoppelte App fragen darf

- **Eigenbelege:**
  - `create-eigenbeleg` bestellt einen;
  - `status` liefert seinen Stand;
  - `get-pdf` liefert sein PDF.
- **Ausgestellte Rechnungen** (seit Erweiterung 0.2.0):
  - `list-issued` listet sie, mit ihren PDFs über `get-pdf`;
  - `record-payment` meldet, welche bezahlt wurden. Liste und Rechnung sagen dann bezahlt, teilweise bezahlt, offen oder überfällig.
- **Umsatzsteuer** (seit 0.3.0): Jede gelistete Rechnung trägt außerdem ihren Nettobetrag, ihre Aufschlüsselung der Umsatzsteuer nach Satz und Kategorie (`S`, `AE` Reverse Charge, `E` Kleinunternehmer, …) und die USt-IdNr. des Kunden. So hat die Buchhaltungs-App die Umsatzsteuer, ohne das PDF zu lesen.
- **XRechnung** (seit 0.4.0): `get-xml` liefert das XML einer ausgestellten Rechnung, deren Kunde eine XRechnung bekommt ([e-invoices.de.md](e-invoices.de.md)), und `list-issued` nennt zu jeder Rechnung ihre Dateien (`"formats": ["pdf", "xrechnung"]`). So kann eine Buchhaltungs-App wie Belege das XML als Original behalten.
  - `invoice:issued:read` öffnet es, so wie die PDFs. Das XML enthält außerdem die E-Mail-Adresse und die Käuferreferenz des Kunden, die das PDF nicht druckt.
  - Es kommt auch über den Relay: Eine XRechnung unter 44 KiB passt in die 64 KiB, die eine Antwort über den Relay wiegen darf. Ein PDF kommt nur über eine direkte Verbindung.
- **ZUGFeRD** (seit 0.5.0): Für einen Kunden, der ZUGFeRD bekommt, liefert `get-pdf` das Hybrid, ein PDF/A-3b mit dem XML als `factur-x.xml` darin ([e-invoices.de.md](e-invoices.de.md)). `list-issued` nennt es `"formats": ["pdf", "zugferd"]`. `get-xml` bleibt der XRechnung vorbehalten: Das XML einer ZUGFeRD-Rechnung steckt in ihrem PDF, und dieses PDF ist das Original.

## Das Adressbuch: ein Kunde aus `contacts`

Umgekehrt nutzt die App die Erweiterung `contacts` eines Adressbuchs (ucep-spec `extensions/contacts.md`; deContact bietet sie an). Unter „Verbindungen → Adressbuch“ fügt man die Einladung oder den Verbindungslink des Adressbuchs ein; der Passkey weist die DID nach (das Adressbuch verlangt eine), und im Adressbuch tippt man die sechs Ziffern ein, die die App zeigt.

- **Erbeten:** `contacts:card:search`, `contacts:card:read` und `contacts:form-link:create`, sonst nichts. Erteilt das Adressbuch weniger, bietet die App nur an, was erteilt ist. Eine App, die gekoppelt wurde, bevor sie um Formular-Links bat, verbindet sich neu; die neue Freigabe ersetzt die alte.
- **Im Entwurf:** ein Suchfeld über den Kundenfeldern. Nach zwei Zeichen und einer Pause zeigt es bis zu zehn Treffer (Name, Organisation, Ort). Wer einen wählt, holt diese Karte (`get`) und füllt den Kunden: Organisation oder Name, die Anschrift, Postleitzahl, Ort und Land (ein ISO-Code), die Rechnungs-E-Mail sowie USt-IdNr. und Käuferreferenz aus den Zusatzfeldern `vat-id` und `buyer-reference`. Der `ref` der Karte bleibt als `contact` beim Kunden.
- **Neuer Kunde per Link:** Unter der Suche bittet „Neuer Kunde? Per Link fragen“ das Adressbuch (`form-link`) um einen Einmal-Link zu einem Formular aus der Rechnungsvorlage dieser App, `app/src/lib/contacts/billing-template.json`. Das Formular fragt Name (und Firma), Straße, Postleitzahl, Ort, Land und Rechnungs-E-Mail ab, dazu die Zusatzfelder `vat-id` und `buyer-reference`. Die Vorlage hält jede Regel der Spec ein; `form-template.spec.js` prüft das gegen die Testvektoren der Spec. Die App fragt mit der CID der Vorlage: CIDv1, json-Codec, SHA-256, so wie ein Adressbuch sie bildet, wenn man die Datei hinzufügt.
  - Die App stellt die Vorlage über kein Netz bereit: Bitswap bleibt vom UCEP-Knoten fern. Ein Adressbuch, das sie noch nicht hat, antwortet `template-unreachable`. Dann bietet die App die Datei an („Vorlage herunterladen“, auch im Kasten des Adressbuchs); man fügt sie einmal im Adressbuch hinzu (deContact: Einstellungen → Formular-Links → „Aus einer Datei hinzufügen“) und fragt noch einmal.
  - Solange das Adressbuch die Vorlage holt oder seinen Menschen fragt (`template-pending`), fragt die App nach `retryAfterMs` erneut (mindestens eine Sekunde, höchstens eine halbe Minute, insgesamt fünf Minuten) mit einer neuen `requestId`. Kam auf eine Anfrage gar keine Antwort, nimmt der erneute Versuch dieselbe `requestId`: Ein Link, der erstellt wurde, aber unterwegs verloren ging, kommt dann zurück statt eines zweiten.
  - `template-declined`, `template-invalid` und `too-many-open-links` (50 je App) werden erklärt.
  - Den Link zeigt die App zum Kopieren oder Versenden per E-Mail. Sie öffnet ihn nie, schreibt ihn in kein Log und behält ihn nur auf dem Bildschirm, bis man die Seite verlässt oder er abläuft. Sobald der Kunde das Formular abgeschickt hat, findet die Suche seine Karte wie jede andere.
- **Jede Antwort wird geprüft** gegen die Grenzen der Erweiterung und als Ganzes abgelehnt, wenn sie sie verletzt.
- **Geschlossenes Adressbuch:** Es antwortet nur, solange es geöffnet ist. Der Entwurf bietet dann an, es zu öffnen und es erneut zu versuchen, und der Kunde wird von Hand eingetippt.
- **Die DID:** Der Passkey-Provider schreibt den P-256-Schlüssel des Passkeys mit dem unkomprimierten Punkt; `@le-space/ucep` bindet ihn so, wie `did:key` ihn schreibt, komprimiert – so prüft und zeigt ihn ein Adressbuch. Der Kasten unter „Verbindungen → Adressbuch“ zeigt ihn in dieser Schreibweise, zum Vergleich mit dem Kopplungsdialog des Adressbuchs. Das Kennzeichen oben in der Kopfzeile zeigt denselben Schlüssel noch in der Schreibweise des Providers.

## Was der Relay sieht

Die Peer-ID kommt aus dem Tresor der Bücher, und die Freigaben liegen versiegelt. Die App verbindet sich nur mit dem Relay, solange eine App gekoppelt oder ein Adressbuch verbunden ist oder unter „Verbindungen“ darum gebeten wird. Der Relay sieht die IP-Adresse des Geräts. Was ins Suchfeld getippt wird, und Bezeichnung und Antwort eines Formular-Links gehen Ende zu Ende verschlüsselt zwischen App und Adressbuch.
