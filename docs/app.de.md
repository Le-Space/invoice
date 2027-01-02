# Die App

_English: [app.md](app.md)_

`app/` ist eine PWA (SvelteKit 3, Svelte 5) auf dem Kern ([core.de.md](core.de.md)). Sie hat drei Seiten:

- **Rechnungen:**
  - eine Liste und ein Entwurfseditor (Kunde, Daten, Tag oder Zeitraum der Leistung, Steuerart, Währung und Netz, der Eurokurs für die Umsatzsteuer, Positionen);
  - das Ausstellen mit der nächsten Nummer aus dem Kreis dieses Passkeys;
  - das PDF und eine Storno;
  - für einen Kunden, der eine bekommt, eine XRechnung neben dem PDF oder ein ZUGFeRD-PDF mit dem XML darin ([e-invoices.de.md](e-invoices.de.md));
  - das Teilen einer ausgestellten Rechnung (unten).

  Eine neue Rechnung beginnt in Euro; Währung und Netzwerk werden im Entwurf gewählt. Eine Rechnung, die auf einer Chain bezahlt wird, ergänzt das Anschreiben um einen Satz: in welcher Währung und in welchem Netzwerk zu zahlen ist.

  Ein Kunde kann eine **Kundennummer** haben. Sie ist kein Muss; ist sie da, druckt das PDF sie, und eine E-Rechnung trägt sie als Kennung des Käufers (BT-46). Das Gedächtnis sind die Rechnungen selbst, ohne Kundenliste daneben (`src/core/customer-numbers.js`). Derselbe Kunde bekommt seine Nummer wieder: erkannt an der Karte im Adressbuch, an der USt-IdNr. oder an Name und Anschrift. Stimmt nur der Name, wird die Nummer angeboten, nicht gesetzt. Einem neuen Kunden bietet die App die nächste freie an, von der letzten weitergezählt (`10042` → `10043`, `K-0099` → `K-0100`); die erste tippt man ein. Hat ein anderer Kunde die Nummer schon, steht da, wer; das Ausstellen hält es nicht auf. Wechselt der Kunde eines Entwurfs, geht die Nummer, die die App eingetragen hat, mit ihm. Zwei Geräte, die sich nicht sehen, können zwei Kunden dieselbe Nummer anbieten; der Entwurf sagt es, sobald ihre Bücher zusammenkommen.

  Ein Entwurf hat eine **Voransicht**: die ganze Rechnung, wie das Ausstellen sie jetzt zeigen würde, mit Anschreiben, als HTML aus demselben Dokumentmodell wie das PDF (die CSP der App erlaubt kein eingebettetes PDF). **„Entwurf als PDF“** lädt das PDF selbst; wo die Nummer hinkommt, steht „Entwurf – keine gültige Rechnung“. Das PDF einer ausgestellten Rechnung bleibt Byte für Byte, wie es war. Ihre Seite zeigt die ganze Rechnung auf dieselbe Weise, aus dem Datensatz, mit dem sie ausgestellt wurde; zum Lesen braucht es keinen Download.

- **Einstellungen:** eine Seite in vier Kapiteln mit einem Sprungmenü – am breiten Bildschirm neben der Seite, mit jedem Kasten, am schmalen als Zeile der Kapitel, die oben stehen bleibt; markiert ist, was gerade oben auf dem Bildschirm steht. Die ersten drei Kapitel sind ein Formular: Eine Leiste am unteren Bildschirmrand sagt, ob etwas noch nicht gespeichert ist, und hat „Speichern“ und „Verwerfen“. Wer die Seite mit ungespeicherten Änderungen verlässt, wird gefragt. Schlüssel und Sicherung wirken sofort. Die Kästen, die nicht jeder braucht – Handelsregister, XRechnung, Krypto-Adressen, Zahlung in Bitcoin –, sind eine Zeile, solange nichts in ihnen steht; ein Klick, das Sprungmenü oder eine Adresse mit ihrem Anker klappt sie auf.
  - **Unternehmen:** Aussteller und Handelsregister; Ansprechpartner, PLZ, Ort und Land, die eine XRechnung oder ZUGFeRD braucht;
  - **Zahlung:** die Bank; die Krypto-Adressen, für ihr Netz geprüft; „Auch in Bitcoin zahlbar“ und die Adresse des Auszahlungsdienstes (unten);
  - **Neue Rechnungen:** die übliche Steuerart und die Zahlungsbedingungen; das Format, mit dem ein Entwurf beginnt (PDF, XRechnung oder ZUGFeRD); der Nummernkreis; die Einheiten für Positionen; die Gestaltung mit Logo und einer Beispielrechnung, die jeder Änderung folgt; der Text: eine Markdown-Vorlage mit Anschreiben, Zahlung und Schluss ([template.de.md](template.de.md)). Platzhalter, die niemand füllen kann, und unbekannte Überschriften werden genannt, ebenso Platzhalter, die in den Einstellungen leer sind. Sie lässt sich als Datei herunterladen und laden und auf einen Vorschlag zurücksetzen. Eine ausgestellte Rechnung behält den Text, mit dem sie herausging;
  - **Schlüssel & Sicherung** (unten).
- **Verbindungen:** über UCEP gekoppelte Apps ([connections.de.md](connections.de.md)).

## Eine Rechnung teilen

**Teilen** bei einer ausgestellten Rechnung gibt ihre Dateien an das Teilen-Menü des Geräts (Web Share API): das PDF und, für einen Kunden, der eine bekommt, die XRechnung daneben – dieselben Bytes und Namen wie beim Herunterladen. Titel und Text nennen die Rechnungsnummer und den Aussteller, keine Beträge. Welche Dateien es sind, folgt aus dem Format der Rechnung; eine ZUGFeRD-Rechnung wird ihr hybrides PDF allein teilen.

Kann ein Browser keine Dateien teilen (Firefox auf dem Desktop, manche Chromium-Builds unter Linux), heißt der Knopf **Per E-Mail senden**: Er lädt die Dateien herunter und öffnet eine Mail im eigenen Mailprogramm, an die Rechnungs-E-Mail des Kunden (BT-49), wenn es eine gibt, mit der Rechnungsnummer als Betreff. Ein `mailto:`-Link kann keine Anhänge mitnehmen; die Seite bittet deshalb, die heruntergeladenen Dateien anzuhängen.

So verlässt nichts das Gerät, außer über die App, die man im Teilen-Menü wählt, oder das eigene Mailprogramm. Die App selbst sendet nichts.

## Eine Euro-Rechnung in Bitcoin zahlen

Mit **„Auch in Bitcoin zahlbar“** (Einstellungen → Zahlung in Bitcoin) kann eine Euro-Rechnung zusätzlich in Bitcoin bezahlt werden. Die Rechnung bleibt in Euro; die Bezahlseite, die Empfangsadresse und alles danach gehören einem Auszahlungsdienst neben credits.le-space.de (die voreingestellte Adresse, die sich in den Einstellungen ändern lässt).

- **Beim Ausstellen** einer Euro-Rechnung mit offenem Betrag und Fälligkeit (keine Storno) meldet die App sie zuerst beim Dienst an. Sie schickt die Nummer, den offenen Betrag in Cent, die Fälligkeit und ein zufälliges Kennzeichen (16 Byte, base64url), nichts über den Kunden. Der Link, mit dem der Dienst antwortet (`…/zahlen/<Kennzeichen>`), wird mit allem anderen in die Rechnung eingefroren.
- **Das PDF** bekommt rechts neben dem GiroCode einen zweiten QR-Code und dazwischen den Satz „Sie können auch in Bitcoin zahlen:“ mit dem Link, anklickbar. Voransicht und PDF eines Entwurfs sagen, dass das Ausstellen den Link einsetzt. Eine Rechnung ohne Link, und jede bisher ausgestellte, druckt Byte für Byte wie zuvor.
- **Das XML einer E-Rechnung** (XRechnung oder ZUGFeRD) nennt den Link auch, im Text neben dem Konto, damit ihn ein Programm findet ([e-invoices.de.md](e-invoices.de.md#wie-das-xml-entsteht)). Dort steht er nur bei Rechnungen, die ausgestellt wurden, seit die App das tut.
- **Ist der Dienst nicht erreichbar oder lehnt er ab**, wird ohne Link ausgestellt, und die Seite sagt, warum. Die Überweisung funktioniert immer.
- **Eine Storno** einer Rechnung mit Link schließt ihre Bezahlseite, bei dem Dienst, bei dem die Rechnung angemeldet wurde. War sie schon bezahlt, sagt die Seite, dass die Erstattung in Euro hinausgeht; war der Dienst nicht da, hat die stornierte Rechnung einen Knopf, um sie später zu schließen.

Jede Anfrage ist unterschrieben wie die Anfragen der Apps an credits: EIP-191 `personal_sign` über `ls-credits/v1`, Methode, Pfad, Produkt `payout`, Adresse und Zeit in Sekunden, mit dem secp256k1-Schlüssel der Bücher aus dem Tresor (dem, der auch eine Sicherung unterschreibt). Die Einstellungen zeigen seine Adresse; der Betreiber des Dienstes schaltet sie frei. Die Unterschrift deckt den Inhalt nicht, und der Dienst nimmt je Adresse und Sekunde nur eine Unterschrift; die App schickt deshalb nie zwei Anfragen in derselben Sekunde (`app/src/lib/payout.js`).

### Ob bezahlt wurde

Der Dienst meldet niemandem, dass eine Bezahlseite bezahlt ist; die App fragt ihn (`GET /v1/payout/invoices/<Kennzeichen>`, unterschrieben wie die anderen): nach dem Entsperren nacheinander zu jeder ausgestellten Rechnung mit Link, die nicht bezahlt ist, und wenn eine solche Rechnung geöffnet oder **„Stand abrufen“** gedrückt wird. Die Anfrage nennt das Kennzeichen und sonst nichts.

- **Eine Zahlung, die unterwegs ist**, zeigt die Rechnung, mit ihrer Transaktion, sobald es eine gibt. Als bezahlt gilt erst, was der Dienst bezahlt nennt.
- **Eine bezahlte Seite** steht neben der Rechnung wie eine Zahlung, die eine andere App gemeldet hat: Betrag, Tag und Transaktionen (`app/src/lib/payment-page.js`). Die Liste sagt „bezahlt am … in Bitcoin“, die Rechnung verlinkt jede Transaktion zu einem öffentlichen Block-Explorer, `mempool.space`. Die App selbst fragt den Explorer nie.
- **Eine Seite kann auch in USDC bezahlt werden**, auf Base, wo der Dienst das Programmen anbietet, die zahlen. Die Liste sagt dann „bezahlt am … in USDC“, und die Transaktion führt zu `basescan.org`. Die Rechnung bleibt in Euro, der festgehaltene Betrag auch. Sagen die Transaktionen nicht eindeutig, womit bezahlt wurde, steht in der Liste nur „bezahlt am …“.
- **Dasselbe Geld zählt einmal.** Auch Belege kann die Zahlung mit `record-payment` melden, aus der Wallet oder aus den Euro, die später ankommen, und sie lässt sich von Hand eintragen. Keine dieser Quellen nennt die andere, darum zählt die App sie nicht zusammen: Der höchste Betrag gilt, und die Rechnung sagt, dass es mehrere Quellen gibt (`paidUnits` in `src/core/payments.js`).
- **Zu einer stornierten Rechnung** fragt die App nur, wenn sie geöffnet wird. War ihre Seite bezahlt, gibt es nichts mehr zu schließen, und sie sagt, dass die Erstattung in Euro hinausgeht.

Eine Überweisung meldet Belege: Sobald die Buchung dort mit der Rechnung verknüpft ist, kommt sie mit `record-payment`. Ohne Belege, oder bevor es davon weiß, trägst du sie von Hand ein.

### Eine Rechnung von Hand als bezahlt markieren

Eine ausgestellte Rechnung, die nicht bezahlt ist, hat einen Knopf **„Als bezahlt markieren“**. Er fragt nach dem Tag, an dem das Geld kam, spätestens heute, und trägt den ganzen Betrag ein: Für Teilzahlungen gibt es Belege. Eine stornierte Rechnung, eine Storno und eine Rechnung, die beim Ausstellen schon bezahlt war, haben den Knopf nicht.

- **Der Eintrag liegt neben der Rechnung**, wie eine Zahlung, die eine andere App gemeldet hat (`BY_HAND` in `src/core/payments.js`). Die Rechnung und ihr PDF bleiben, wie sie ausgestellt wurden.
- **„Zurücknehmen“** neben dem Eintrag entfernt ihn. Was Belege oder der Auszahlungsdienst gemeldet haben, bleibt.
- **Meldet Belege dieselbe Überweisung später**, zählt sie einmal. Keine gekoppelte App kann unter dem Namen des Eintrags von Hand melden, also kann ihn auch keine ändern oder entfernen.
- **`list-issued` nennt ihn den gekoppelten Apps** als Zahlung mit dem Referenzsystem `by-hand`. Belege verknüpft die Buchung trotzdem.

### Wenn sie anders bezahlt wurde

Eine überwiesene Rechnung soll niemand noch einmal in Bitcoin bezahlen. Ergeben die Zahlungen, die andere Apps gemeldet haben, den ganzen Betrag, oder ist die Rechnung von Hand als bezahlt markiert, lässt die App die Seite schließen (`POST /v1/payout/invoices/<Kennzeichen>/paid-elsewhere`); die Seite sagt dann, dass die Rechnung beglichen ist und nichts mehr an die Adresse gesendet werden soll. Eine Teilzahlung schließt nichts.

- **Die Zahlung wird in jedem Fall eingetragen.** Ist der Dienst nicht erreichbar, steht in der Liste „Bezahlseite noch offen“, die Rechnung sagt, warum, und hat einen Knopf, und die App versucht es wieder: alle fünf Minuten, solange sie offen ist, und nach dem nächsten Entsperren.
- **Bitcoin, die schon da sind, bleiben sichtbar.** Der Dienst sieht zuerst auf der Adresse nach. Ist eine Zahlung unterwegs, in Bitcoin oder in USDC, lässt er die Seite, wie sie ist, denn genau diese Zahlung kann die gemeldete oder eingetragene sein; ist es zu wenig, sieht sein Betreiber es sich an. Die Rechnung zeigt in beiden Fällen die Transaktionen. Bitcoin, die nach dem Schließen kommen, erfährt der Betreiber des Dienstes, wie nach einer Storno.
- **Wird die Zahlung zurückgenommen**, von Belege (`paidOn: null`) oder von Hand, öffnet sich die Seite wieder (`…/reopen`), außer es sind inzwischen Bitcoin angekommen: Dann entscheidet der Betreiber. Von selbst tut die App das nur bei einer Seite, die diese Bücher haben schließen lassen. Aus einer älteren Sicherung wiederhergestellte Bücher kennen die Zahlung vielleicht noch nicht; dort hat die Rechnung einen Knopf.
- **Ein älterer Dienst** kennt die Anfrage nicht. Die Seite bleibt offen, und die Rechnung sagt das. Die App storniert dort nicht stattdessen: Die Seite würde die Rechnung storniert nennen.
- Welche Seiten geschlossen wurden, steht in den versiegelten Einstellungen (`payout/closed-page/<id>`). Die Rechnung und ihr PDF bleiben, wie sie ausgestellt wurden.

### Auszahlung auf Anforderung

Was in Bitcoin bezahlt wurde, hält der Dienst in Euro. Sein Betreiber legt fest, ob er sie von selbst auf das bei ihm hinterlegte Bankkonto überweist (nach jeder Zahlung oder einmal am Tag) oder erst auf Anforderung. Unter dem Schlüssel hat der Kasten dafür zwei Knöpfe:

- **„Stand abrufen“** fragt den Dienst, was auf die Überweisung wartet und aus wie vielen Verkäufen, was unterwegs zur Bank ist und was zuletzt überwiesen wurde. Vor dem Klick wird nichts gefragt.
- **„Jetzt überweisen“** bittet den Dienst nach einer Rückfrage, das Wartende in einer Überweisung zu schicken. Die Anfrage hat keinen Inhalt: keinen Betrag, kein Konto. Der Dienst überweist, was wartet, auf das eine Konto, das er kennt, bei seinem nächsten Lauf und innerhalb seines eigenen Tageslimits; was das Limit übrig lässt, bleibt für die nächste Anforderung.

Die zwei Anfragen (`GET` und `POST /v1/payout/withdrawals`) sind unterschrieben wie die anderen, mit demselben Schlüssel. Anfordern ist beim Dienst ein eigenes Recht neben dem Anmelden von Rechnungen: Ein Schlüssel, der nur Rechnungen anmeldet, wird abgelehnt, und die Seite sagt das. Sie sagt auch, wenn nichts wartet, wenn das Tageslimit ausgeschöpft ist, wenn der Dienst angehalten oder nicht erreichbar ist und wenn eine Überweisung fehlgeschlagen ist. Der Block erscheint, solange „Auch in Bitcoin zahlbar“ in den gespeicherten Einstellungen an ist, und spricht mit dem Dienst, den sie nennen; solange der Kasten ungespeicherte Änderungen hat, warten seine Knöpfe. Eine Anforderung ohne Antwort kann trotzdem angekommen sein; die Seite behauptet deshalb weder das eine noch das andere und verweist auf „Stand abrufen“. Die App führt kein Buch über Überweisungen; Beträge sind durchgehend ganze Cent.

## Passkeys und der Tresor der Bücher

Ein Passkey öffnet die App. Seine PRF-Antwort öffnet den Tresor der Bücher, und darin liegen:

- der Schlüssel, mit dem jede OrbitDB-Datenbank versiegelt ist;
- die Namen der Datenbanken;
- der Seed des UCEP-Peers;
- das Geheimnis der eigenen Identität der Bücher.

Die Bücher unterschreiben als diese Identität, und sie ist die Wurzel der Zugriffssteuerung jeder Sammlung. Darum schreibt jeder Passkey mit einem Fach im Tresor als die Bücher; die DID des Passkeys steht in jedem Datensatz als `author`. Bücher von vorher sind einmal in Datenbanken umgezogen, deren Wurzel diese Identität ist; die alten bleiben, nur lesbar.

## Ein Passkey für Belege und diese App

Der Release-Build legt Passkeys unter der Relying Party von Belege an, `belege.le-space.de`, und fragt sie dort (`VITE_PASSKEY_RP_ID`, `app/src/lib/relying-party.js`). Belege nennt in `/.well-known/webauthn` den Origin `https://rechnung.le-space.de`, also lässt der Browser diese App die Passkeys benutzen (WebAuthn Related Origin Requests). Man braucht dann einen Passkey für beide Apps.

- **Eigene Schlüssel.** Geteilt ist der Passkey, nicht die Schlüssel. Jede Anfrage dieser App fragt die PRF mit ihrer eigenen Eingabe, derselben wie immer (`prfInputForRelyingParty('rechnung.le-space.de')`). Ihre Antwort hat mit der, die Belege bekommt, nichts zu tun: Diese App kann die Bücher von Belege nicht öffnen und Belege diese nicht (`app/src/lib/relying-party.spec.js`, `app/src/lib/passkey-relying-party.spec.js`, `app/e2e/related-origins.spec.js`).
- **Passkeys, die hier schon angelegt wurden,** gehen weiter. Jeder gespeicherte Passkey behält seine Relying Party; einer von vorher hat keine, also ist es die dieser Seite. Auf einem Gerät ohne alles stellt „Passkey, der vor dem Umstieg auf Belege-Passkeys hier angelegt wurde“ so einen unter der Relying Party dieser Seite wieder her, mit denselben Büchern.
- **Browser.** Chrome und Edge ab 128 und Safari ab 18 können Related Origins. Wo der Browser sagt, dass er es nicht kann (`PublicKeyCredential.getClientCapabilities()`; heute Firefox), oder es nicht sagt, ist ein neuer Passkey einer dieser Seite, und der erste Bildschirm sagt das. Lehnt der Browser die Relying Party von Belege ab, bevor er jemanden fragt, legt die App den Passkey unter der dieser Seite an.
- **Vertrauen.** Die PRF eines Passkeys antwortet jedem Origin, den seine Relying Party nennt, auf jede Eingabe. Getrennte Eingaben halten ehrlichen Code der beiden Apps auseinander; einen genannten Origin halten sie nicht fern. Jedem Origin in der Datei von Belege werden die Passkeys beider Apps anvertraut, und die Datei kommt mit dem Release von Belege ([deploy.de.md](deploy.de.md#related-origins)).

## Ein zweiter Schlüssel

Unter Einstellungen → Schlüssel bekommt ein zweiter Passkey ein eigenes Fach, etwa ein YubiKey. Ein Schlüssel lässt sich entfernen, aber nie der letzte und nie der, mit dem gerade entsperrt ist; auch einer, den dieser Browser nicht hinterlegt hat, wie meist ein verlorener. Ein entfernter Schlüssel öffnet in diesem Browser nichts mehr.

Jede Frage nach der PRF-Antwort eines Passkeys nennt diesen Passkey, und die Antwort eines anderen wird abgelehnt: Mit ihr wird nichts geöffnet und nichts versiegelt. Sonst könnte ein Authenticator, der die Liste der Anfrage übergeht, mit einem anderen Passkey dieser Seite antworten, und das Fach eines neuen Schlüssels öffnete sich nur für diesen. Geprüft wird die Antwort ab Provider 0.12.2 (`app/src/lib/passkey-identity.js`, `app/e2e/two-passkeys.spec.js`).

Entfernen erneuert den Tresor: neue Tresor-, Datei- und Sicherungsschlüssel und ein Fach für jeden Schlüssel, der bleibt. Jeder, der bleibt, außer dem, mit dem entsperrt ist, wird einmal gefragt, und das zahlende Konto muss den neuen Sicherungsschlüssel freigeben ([backup.de.md](backup.de.md#einen-schlüssel-entfernen)).

## Sicherung und Wiederherstellen

Unter Einstellungen → Sicherung gehen die Bücher als eine versiegelte Datei mit dem Tresor vorn zu Aleph Cloud, direkt aus dem Browser. Ein Schlüssel aus dem Tresor unterschreibt die STORE-Nachricht, die sie aufbewahren lässt, für ein zahlendes Konto, das diesen Schlüssel einmal freigegeben hat (das Konto der belege-Bridge, `pnpm setup:aleph -- --authorize`).

- **Welcher Passkey eine Sicherung öffnet:** Jeder eingetragene Passkey kann eine machen, aber öffnen können sie nur die Passkeys, die beim Sichern eingetragen waren. Ein später hinzugefügter Schlüssel braucht eine neue Sicherung, und bis dahin nennt ihn die Seite.
- **Auf einem leeren Gerät** braucht „Bücher aus einer Sicherung holen“ zwei Dinge:
  - die Adresse des zahlenden Kontos, die öffentlich ist, aber der einzige Weg zu den Sicherungen;
  - einen Passkey, der beim Sichern eingetragen war.

  Die neueste Sicherung mit einem Fach für diesen Passkey kommt zurück und wird mit den Büchern zusammengeführt.

- **Ein Passkey ohne Bücher hier:** Die App fragt, bevor sie leere Bücher anlegt.
- **Ein entfernter Schlüssel** öffnet keine neue Sicherung mehr, die von vor seinem Entfernen aber weiter.

Alles dazu: [backup.de.md](backup.de.md).

## Was wo liegt

Auf der Festplatte ist nichts lesbar, und kein privater Schlüssel wird gespeichert (`app/src/lib/node.js`, `books-vault.js`, `books-move.js`, `session-identities.js`, `backup.js`). Die Bücher bleiben vom Netz: OrbitDB und Helia laufen auf einem Knoten ohne Netz (`app/src/lib/network.js`), und der UCEP-Knoten, der einzige, der über einen Relay geht, trägt keine Datenbank.

Die Sitzungs- und Speicherschicht kommt aus Le-Space/belege, wo ihr Autor sie geschrieben hat, und steht hier, wie die ganze App, unter AGPL-3.0-or-later.
