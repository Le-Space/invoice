# Verbindungen: die UCEP-Rechnungserweiterung

_English: [connections.md](connections.md)_

Die App bietet die UCEP-Erweiterung `invoice` an ([Le-Space/ucep-spec](https://github.com/Le-Space/ucep-spec)), über einen Relay. Sie nutzt die Le-Space-Relays, so wie sie sich bei Aleph eintragen, gefunden mit `@le-space/aleph-bootstrap`: ein orbitdb-relay unter dem Produktionsnamen, dessen Freigabe eines der beiden Le-Space-Konten unterschrieben hat und für das sein eigener Schlüssel bürgt. So wird ein neu aufgesetzter Relay ohne neuen Build gefunden. Die gefundenen Relays merkt sich der Browser (die unterschriebenen Einträge, beim Laden neu geprüft, höchstens einen Tag alt) für einen Start, bei dem Aleph nicht antwortet. `VITE_RELAY_ADDRS` ersetzt das alles.

## Was die Seite vom Netz zeigt

Unter „Verbindungen → Diese App“, solange UCEP läuft: ob die App erreichbar ist, ihre Peer-ID (kurz; kopiert wird die ganze), jedes genutzte Relay und ob es eine Reservierung für die App hält (nur dann erreicht eine gekoppelte App sie über dieses Relay), nur verbunden ist oder gar nicht, und die Peers, mit denen sie gerade verbunden ist, jeweils wie: über ein Relay, direkt per WebRTC oder per WebSocket (die Relays). Eine gekoppelte App erscheint mit ihrem Namen, das Adressbuch als solches, ein Relay als „Relay“; jeder andere Peer nur mit seiner kurzen ID. Die Adresse eines anderen Peers erscheint nie, der Name eines Relays schon. Die Anzeige folgt jeder Verbindung, die auf- oder zugeht, und jeder Änderung der eigenen Adressen (`app/src/lib/ucep/peers.js`).

Die App reserviert sich bei jedem gefundenen Relay einen Platz, bei allen gleichzeitig (`app/src/lib/ucep/net.js`). Ein Start, der scheitert oder nach 30 Sekunden nicht fertig ist, sagt das und bietet „Noch einmal versuchen“ an. Geht ein Platz später verloren – das Netz hat gewechselt, der Laptop hat geschlafen, der Relay wurde neu gestartet –, fragt die App ohne Neuladen wieder danach: nach zwei Sekunden, dann in immer längeren Abständen, höchstens fünf Minuten, und sofort, wenn der Browser das Netz zurückmeldet (`app/src/lib/ucep/relay-places.js`). Dasselbe gilt für einen Relay, der beim Start nicht geantwortet hat.

## Der App-Schalter in der Kopfzeile

Neben dem Kennzeichen des Passkeys, auf jeder Seite, sobald die Bücher offen sind: mit welchen Apps diese verbunden ist. Gepunktet heißt möglich, eine gezogene Linie heißt verbunden.

- **Zu:** das Zeichen jeder gekoppelten App (höchstens drei), blass, solange sie nicht erreichbar ist, und der Schalter. Eine App, die um Kopplung bittet, erscheint als Zahl am Schalter.
- **Offen:** ein Bild mit dieser App in der Mitte und einem Faden zu jeder anderen, darunter die Liste: Apps, die anfragen, gekoppelte Apps, Apps, die dazu passen (Kontakte, Belege). Eine Zeile führt zu dem, was die App darf, zu einem Link, der sie öffnet, und zu „Trennen“ oder „Verbinden“. „Verbinden“ führt zum Kasten unter „Verbindungen“, in dem diese Kopplung gemacht wird; das Koppeln selbst bleibt dort.
- **Eine App, die anfragt,** wird im Schalter beantwortet: Man tippt dort die sechs Ziffern ein, die sie zeigt („Erlauben“), oder lehnt ab. Sie erscheint unter dem Namen, den sie sich gibt, und ohne bekanntes Zeichen, denn jede App kann sich Belege nennen; das Zeichen kommt mit der Kopplung.
- **Ob eine gekoppelte App da ist,** wird nur gesucht, solange der Schalter offen und die App im Netz ist. Eine gerade verbundene App ist da. Jede andere wird über die Relays dieser App angerufen (`app/src/lib/ucep/reach.js`), das Adressbuch mit seiner eigenen Prüfung; kommt der Anruf nicht durch, spätestens nach acht Sekunden, steht dort „nicht erreichbar“. Ist der Schalter zu, wird niemand angerufen, und die App sagt nur „gekoppelt“.
- **Kein Netz von selbst:** Den Schalter zu öffnen verbindet mit nichts. Solange nichts gekoppelt ist, bleibt die App offline, und der Schalter sagt das.
- **Bewegung** nur, wenn sich etwas geändert hat (eine App fragt an, ein Faden schließt sich, eine gekoppelte App rückt in die Kopfzeile), und keine bei `prefers-reduced-motion`.

Der Schalter ist ein eigenes HTML-Element, `<app-constellation>` (`app/src/lib/apps/constellation.js`), das weder UCEP noch diese App kennt: Es bekommt eine Liste von Apps und jedes Wort, das es zeigt, und meldet, was die Person getan hat (`connect`, `disconnect`, `approve`, `decline`). Namen anderer Apps werden immer nur als Text gesetzt, und seine Stile sind ein konstruiertes Stylesheet; so läuft es unter der Content-Security-Policy der Seite. `app/src/lib/apps/model.js` macht aus dem, was diese App weiß, diese Liste; `AppSwitch.svelte` verbindet beides.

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
- **Entwürfe** (seit 0.5.0): `create-draft` schlägt eine Rechnung vor. Sie wird ein Entwurf mit den Vorgaben dieser App, gekennzeichnet mit „vorgeschlagen von …“, je Referenz einmal; vervollständigt und ausgestellt wird er hier von der Person. `status` nennt danach die Nummer. Ein KI-Agent auf dem eigenen Rechner macht das mit dem Werkzeug in `agent/`, auf demselben Rechner ohne Relay ([agent.de.md](agent.de.md)).
- **ZUGFeRD** (seit 0.5.0): Für einen Kunden, der ZUGFeRD bekommt, liefert `get-pdf` das Hybrid, ein PDF/A-3b mit dem XML als `factur-x.xml` darin ([e-invoices.de.md](e-invoices.de.md)). `list-issued` nennt es `"formats": ["pdf", "zugferd"]`. `get-xml` bleibt der XRechnung vorbehalten: Das XML einer ZUGFeRD-Rechnung steckt in ihrem PDF, und dieses PDF ist das Original.

## Das Adressbuch: ein Kunde aus `contacts`

Umgekehrt nutzt die App die Erweiterung `contacts` eines Adressbuchs (ucep-spec `extensions/contacts.md`; deContact bietet sie an). Unter „Verbindungen → Adressbuch“ fügt man die Einladung oder den Verbindungslink des Adressbuchs ein; der Passkey weist die DID nach (das Adressbuch verlangt eine), und im Adressbuch tippt man die sechs Ziffern ein, die die App zeigt.

- **Erbeten:** `contacts:card:search`, `contacts:card:read`, `contacts:card:create` und `contacts:form-link:create`, sonst nichts. Jedes davon kann man im Adressbuch abwählen; erteilt es weniger, bietet die App nur an, was erteilt ist. Eine App, die gekoppelt wurde, bevor sie um alle vier bat, verbindet sich neu: Der Kasten unter „Verbindungen“ nennt, was fehlt, und die neue Freigabe ersetzt die alte.
- **Im Entwurf:** ein Suchfeld über den Kundenfeldern. Nach zwei Zeichen und einer Pause zeigt es bis zu zehn Treffer (Name, Organisation, Ort). Wer einen wählt, holt diese Karte (`get`) und füllt den Kunden: Organisation oder Name, die Anschrift, Postleitzahl, Ort und Land (ein ISO-Code), die Rechnungs-E-Mail sowie USt-IdNr. und Käuferreferenz aus den Zusatzfeldern `vat-id` und `buyer-reference`. Der `ref` der Karte bleibt als `contact` beim Kunden. Die Kundennummer gehört der Rechnungs-App ([app.de.md](app.de.md)): Eine auf der Karte (Zusatzfeld `customer-number`) gilt nur für einen Kunden, für den die Rechnungen noch keine haben, und die App schreibt keine zurück.
- **Neuer Kunde per Link:** Unter der Suche bittet „Neuer Kunde? Per Link fragen“ das Adressbuch (`form-link`) um einen Einmal-Link zu einem Formular aus der Rechnungsvorlage dieser App, `app/src/lib/contacts/billing-template.json`. Das Formular fragt Name (und Firma), Straße, Postleitzahl, Ort, Land und Rechnungs-E-Mail ab, dazu die Zusatzfelder `vat-id` und `buyer-reference`. Die Vorlage hält jede Regel der Spec ein; `form-template.spec.js` prüft das gegen die Testvektoren der Spec. Die App fragt mit der CID der Vorlage: CIDv1, json-Codec, SHA-256, so wie ein Adressbuch sie bildet, wenn man die Datei hinzufügt.
  - Die App stellt die Vorlage über kein Netz bereit: Bitswap bleibt vom UCEP-Knoten fern. Ein Adressbuch, das sie noch nicht hat, antwortet `template-unreachable`. Dann bietet die App die Datei an („Vorlage herunterladen“, auch im Kasten des Adressbuchs); man fügt sie einmal im Adressbuch hinzu (deContact: Einstellungen → Formular-Links → „Aus einer Datei hinzufügen“) und fragt noch einmal.
  - Solange das Adressbuch die Vorlage holt oder seinen Menschen fragt (`template-pending`), fragt die App nach `retryAfterMs` erneut (mindestens eine Sekunde, höchstens eine halbe Minute, insgesamt fünf Minuten) mit einer neuen `requestId`. Kam auf eine Anfrage gar keine Antwort, nimmt der erneute Versuch dieselbe `requestId`: Ein Link, der erstellt wurde, aber unterwegs verloren ging, kommt dann zurück statt eines zweiten.
  - `template-declined`, `template-invalid` und `too-many-open-links` (50 je App) werden erklärt.
  - Den Link zeigt die App zum Kopieren oder Versenden per E-Mail. Sie öffnet ihn nie, schreibt ihn in kein Log und behält ihn nur auf dem Bildschirm, bis man die Seite verlässt oder er abläuft. Sobald der Kunde das Formular abgeschickt hat, findet die Suche seine Karte wie jede andere.
- **Ein neuer Kunde, eingetippt:** „Neuer Kunde? Hier eintippen“ öffnet eigene Felder: Vor- und Nachname, Firma, Straße, Postleitzahl, Ort, Land (ein ISO-Code aus einer Liste, das Land des Ausstellers zuerst), Rechnungs-E-Mail, USt-IdNr. und Käuferreferenz. „Übernehmen“ füllt den Kunden des Entwurfs daraus wie aus einer gewählten Karte.
  - **Erst ein vorhandener Kontakt:** Während man Name oder Firma tippt, wird das Adressbuch durchsucht (mit `contacts:card:search`), und seine Treffer werden zum Übernehmen angeboten.
  - **„Auch in Kontakte speichern“** ist vorab angehakt und erscheint nur, wenn die Freigabe `contacts:card:create` enthält; sonst bietet ein Hinweis an, neu zu verbinden. Angehakt, macht die App aus den Feldern eine Karte (`app/src/lib/contacts/added-card.js`), mit USt-IdNr. und Käuferreferenz als Zusatzfelder `vat-id` und `buyer-reference` – die, die die Suche wieder einliest.
  - **Geprüft, bevor sie wartet:** Die Karte wird nach den Regeln geprüft, nach denen ein Adressbuch `add` prüft. Es sind deContacts Regeln, übernommen; `added-card.spec.js` prüft sie gegen `contacts-add-v1.json` aus der Spec. Eine Karte, die eine verletzt, wartet gar nicht erst: Das Feld wird genannt.
  - **Die Warteschlange** (`app/src/lib/contacts/outbox.js`) liegt in den versiegelten Einstellungen, ein Eintrag je Karte, mit der ID, die die App einmal für sie gewählt hat. Eine Karte geht sofort raus, sonst beim nächsten Kontakt: wenn UCEP startet, nach jeder anderen Antwort des Adressbuchs, wenn man in den Tab zurückkommt, oder auf „Jetzt senden“. Die älteste geht zuerst.
  - **Noch einmal senden:** Auf eine bekannte ID antwortet das Adressbuch mit dem `ref` derselben Karte. Eine Karte nach einer verlorenen Antwort noch einmal zu senden, macht also nie eine zweite. Es legt immer an und sagt nie, dass es eine ähnliche Karte gibt; deshalb sucht die App vorher.
  - **Antworten:**
    - Der `ref` der neuen Karte geht an den Entwurf, in dem sie eingetippt wurde, wie bei einer gewählten Karte – solange er ein Entwurf ist. Eine ausgestellte Rechnung behält ihren Kunden, wie er ausgestellt wurde.
    - Eine Pause, um die das Adressbuch bittet (`RATE_LIMITED`, `too-many-cards`, bei deContact höchstens 100 Karten je Stunde), wird abgewartet (`retryAfterMs`).
    - Ein geschlossenes Adressbuch, eine widerrufene Freigabe (`PAIRING_REQUIRED`) und eine Freigabe ohne das Recht (`SCOPE_MISSING`) behalten die Karte und sagen, was zu tun ist.
    - Eine Karte, die das Adressbuch ablehnt (`card-invalid`), wird mit dem Feld, das es nennt, beiseitegelegt und nie von selbst noch einmal gesendet.
    - Verwerfen kann man eine Karte jederzeit.
  - **Was die App verlässt:** nur eine Karte, die man eingetippt und angehakt gelassen hat. Eine Karte verlässt die Warteschlange, sobald das Adressbuch sie angenommen hat oder man sie verwirft: Ihr Eintrag wird geleert und als gelöscht markiert (wie bei jedem Eintrag der Bücher bleiben frühere Fassungen im versiegelten Log). Nichts von einer Karte landet in einem Log. Entwurf und Ausstellen warten nie darauf.
  - **Noch nicht:** ein Postfach auf dem Relay je Freigabe (Stufe 2 von #90), damit eine Karte auch ankommt, wenn beide Apps nie gleichzeitig geöffnet sind.
- **Jede Antwort wird geprüft** gegen die Grenzen der Erweiterung und als Ganzes abgelehnt, wenn sie sie verletzt.
- **Geschlossenes Adressbuch:** Es antwortet nur, solange es geöffnet ist. Der Entwurf bietet dann an, es zu öffnen und es erneut zu versuchen, und der Kunde wird von Hand eingetippt.
- **Die DID:** Der Passkey-Provider schreibt den P-256-Schlüssel des Passkeys mit dem unkomprimierten Punkt; `@le-space/ucep` bindet ihn so, wie `did:key` ihn schreibt, komprimiert – so prüft und zeigt ihn ein Adressbuch. Der Kasten unter „Verbindungen → Adressbuch“ zeigt ihn in dieser Schreibweise, zum Vergleich mit dem Kopplungsdialog des Adressbuchs. Das Kennzeichen oben in der Kopfzeile zeigt denselben Schlüssel noch in der Schreibweise des Providers.

## Was der Relay sieht

Die Peer-ID kommt aus dem Tresor der Bücher, und die Freigaben liegen versiegelt. Die App verbindet sich nur mit dem Relay, solange eine App gekoppelt oder ein Adressbuch verbunden ist oder unter „Verbindungen“ darum gebeten wird. Der Relay sieht die IP-Adresse des Geräts. Was ins Suchfeld getippt wird, Bezeichnung und Antwort eines Formular-Links und eine im Entwurf eingetippte Karte gehen Ende zu Ende verschlüsselt zwischen App und Adressbuch.
