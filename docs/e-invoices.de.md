# E-Rechnungen: XRechnung und ZUGFeRD

_English: [e-invoices.md](e-invoices.md)_

Eine Rechnung kann in einem von zwei E-Rechnungsformaten hinausgehen. Beide tragen dasselbe XML: UN/CEFACT CII (D16B), EN 16931.

- **XRechnung**, neben ihrem PDF. Die CIUS ist XRechnung 3.0.
- **ZUGFeRD / Factur-X**: ein PDF/A-3b mit dem XML als `factur-x.xml` darin. Ein Mensch liest die Seite, die Buchhaltung des Empfängers das XML. Das Profil ist EN 16931, bei einer Behörde XRECHNUNG.

So wird geprüft:

- in der CI geht jede erfundene Testrechnung durch den **KoSIT-Validator**;
- jedes ZUGFeRD-PDF geht außerdem durch **veraPDF** (PDF/A-3B);
- in der App werden die Pflichtangaben vor dem Ausstellen geprüft. Eine ZUGFeRD-Rechnung an eine Firma wird nach den Regeln der EN 16931 geprüft, alles andere nach den strengeren der XRechnung.

Was es noch nicht gibt: den Versand über Peppol oder an Behördenportale.

## In der App

1. **Einstellungen → Für die XRechnung:**
   - der Ansprechpartner (BT-41);
   - PLZ, Ort und Land (ISO 3166-1, z. B. `DE`) des Ausstellers.

   Telefon, E-Mail, USt-IdNr. oder Steuernummer und IBAN sind die von oben. PLZ und Ort werden aus einer Zeile „12345 Musterstadt“ der Anschrift übernommen, wo es eine gibt.

2. **Ein Entwurf → Rechnungsformat → „PDF und XRechnung“** oder **„ZUGFeRD (PDF mit XML darin)“**:
   - die Käuferreferenz des Kunden (BT-10). XRechnung verlangt sie auf jeder Rechnung; bei einer Behörde ist es die Leitweg-ID.
   - eine E-Mail-Adresse für Rechnungen (BT-49);
   - PLZ, Ort und Land.

   ZUGFeRD für eine Firma braucht davon nur das Land (BT-55); der Rest ist freiwillig. Mit einer Leitweg-ID als Käuferreferenz braucht es alles.

3. **Bis alles da ist**, nennt der Entwurf, was fehlt, und „Ausstellen“ bleibt aus.
4. **Eine ausgestellte Rechnung:**
   - eine XRechnung bietet neben dem PDF „XRechnung herunterladen“ an;
   - eine ZUGFeRD-Rechnung bietet eine Datei an, „ZUGFeRD-PDF herunterladen“.
5. **Eine gekoppelte App** wie Belege holt die Rechnung über UCEP ([connections.de.md](connections.de.md)) und behält sie als Original:
   - eine XRechnung mit `get-xml`;
   - eine ZUGFeRD-Rechnung mit `get-pdf`, als hybrides PDF.

**Die Anschrift bleibt der Freitext, den das PDF druckt.** PLZ, Ort und Land stehen daneben, und die Prüfung lehnt eine PLZ oder einen Ort ab, die im Freitext nicht stehen. So können PDF und XML nicht zwei Orte nennen. Die Straße wird beim Ausstellen aus dem Freitext gelesen, auch aus einer Anschrift in einer Zeile (`Musterstraße 1, 12345 Musterstadt`), und bei der Rechnung behalten (`streetLines`). So ist ihr XML bei jedem Herunterladen dasselbe.

**Ein Leistungszeitraum** („Leistung von“) geht als Satz im Freitext hinaus (BT-22), sein letzter Tag als Lieferdatum (BT-72): `@le-space/einvoice` schreibt den Abrechnungszeitraum (BG-14) noch nicht.

Das Format gehört zum Kunden der Rechnung, ein neuer Entwurf beginnt mit dem aus den Einstellungen, und ein Storno behält es. Rechnungen, die vorher ausgestellt wurden, haben die neuen Felder nicht; sie haben keine XRechnung und bleiben gültige PDFs.

## Was die App prüft und was KoSIT prüft

KoSIT ist die Referenz: Es ist die Prüfung, die das Portal eines Empfängers fährt. KoSIT braucht Java und läuft deshalb nicht in dieser App. Die App prüft stattdessen vor dem Ausstellen, wofür KoSIT die Rechnung ablehnen würde (`src/core/xrechnung-rules.js`, mit den Regeln aus `@le-space/einvoice`, die die Eigenbeleg-API teilt):

| Regel                          | Was                                                                                                                                        |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| BR-DE-5, -6, -7                | Ansprechpartner, Telefon (mindestens drei Ziffern, BR-DE-27) und E-Mail des Verkäufers                                                     |
| PEPPOL-EN16931-R020, R010      | Die elektronische Adresse von Verkäufer und Käufer; die des Verkäufers ist seine E-Mail. KoSIT übernimmt diese Peppol-Regeln in XRechnung. |
| BR-DE-3, -4, -8, -9; BR-9, -11 | PLZ, Ort und Land von beiden, jeweils für sich                                                                                             |
| BR-DE-15                       | Die Käuferreferenz                                                                                                                         |
| BR-DE-16; BR-AE-02             | Eine USt-IdNr. oder eine Steuernummer; bei Reverse-Charge die USt-IdNr.                                                                    |
| BR-DE-1, -23                   | Die IBAN, außer bei einem Storno                                                                                                           |
| BR-CL-04                       | Eine Währung mit ISO-4217-Code: EUR, USD, CHF, GBP. Eine Krypto-Rechnung hat keine XRechnung.                                              |
| BR-27                          | Kein negativer Preis. Ein Nachlass ist eine Position mit negativer Menge.                                                                  |

### XRechnung

`scripts/kosit.sh` lässt KoSIT über die Testrechnungen in `scripts/xrechnung-fixtures.js` laufen:

- 19 %, 7 % mit einem Nachlass und 0 %;
- Reverse-Charge nach Österreich und ein Kleinunternehmer nach § 19 UStG;
- ein Storno;
- eine Behörde mit Leitweg-ID;
- eine Rechnung in US-Dollar mit der USt. in Euro;
- eine Rechnung mit Link zu ihrer Bezahlseite.

Das Skript lädt den Validator (1.6.3) und die Konfiguration (Release 2026-08-31, XRechnung 3.0.2), beide per SHA-256 festgelegt. Es schlägt fehl, wenn KoSIT eine Testrechnung nicht annimmt. Lokal, mit Java 11 oder neuer:

```bash
pnpm xrechnung:validate
```

### ZUGFeRD

`scripts/zugferd.sh` zeichnet die Testrechnungen in `scripts/zugferd-fixtures.js` als ZUGFeRD-PDFs:

- 19 %;
- Reverse-Charge;
- ein Storno;
- eine Behörde mit Leitweg-ID, die das Profil XRECHNUNG macht;
- 19 % mit Bezahlseite, deren Link im PDF und im XML steht;
- die klassische Gestaltung mit Logo, Zeitraum und Bezahlseite in Bitcoin neben dem GiroCode, für einen Kunden ohne Käuferreferenz und E-Mail.

Dann prüft es jede zweimal:

1. **veraPDF** (1.30.3, per SHA-256 festgelegt) prüft das PDF gegen PDF/A-3B.
2. **KoSIT** prüft das XML, das aus dem PDF zurückgelesen wird:
   - das Profil XRECHNUNG mit der XRechnung-Konfiguration;
   - das Profil EN 16931 mit dem CII-Schema und dem CEN-Schematron derselben Konfiguration (`scripts/kosit-en16931.xml`). Die XRechnung-Konfiguration hat für reines EN 16931 kein eigenes Szenario.

Jede verletzte Regel lässt den Build fehlschlagen. Ein Spec liest das eingebettete XML zurück und vergleicht seine Summen mit denen, die das PDF druckt. Lokal, mit Java 11 oder neuer:

```bash
pnpm zugferd:validate
```

## Wie das XML entsteht

`src/core/xrechnung.js` schreibt das XML aus dem ausgestellten Datensatz, über [`@le-space/einvoice`](https://github.com/Le-Space/belege/tree/main/packages/einvoice) (`src/core/einvoice.js` liest den Datensatz als E-Rechnung). Es nimmt dasselbe `computeTotals` wie das PDF, und ein Spec liest die Summen zurück.

- **Storno:** eine Credit Note (Typcode 381, in der XRechnung „Gutschrift“ genannt, aber keine Gutschrift nach § 14 Abs. 2 UStG). Die Mengen sind wieder positiv, sie nennt die stornierte Rechnung (BT-25), und ihr Zahlungsweg ist „nicht festgelegt“, weil sie nichts einzieht.
- **Besteuerung:** Reverse-Charge ist Kategorie AE mit `VATEX-EU-AE`, § 19 UStG ist Kategorie E. Beide nennen ihren Grund (BT-120).
- **Zahlung:** Eine Rechnung in Euro wird per SEPA-Überweisung (58) bezahlt, eine in anderer Währung per Überweisung (30), beide an die IBAN.
- **Bezahlseite:** Eine Rechnung mit Link zu einer ([app.de.md](app.de.md#eine-euro-rechnung-in-bitcoin-zahlen)) nennt ihn im Text neben dem Konto (BT-82), als `Online bezahlen: https://…`. EN 16931 hat für so einen Link kein eigenes Feld. Das XML entsteht bei jedem Herunterladen neu; darum hält die Rechnung fest, ob sie mit dem Link darin ausgestellt wurde (`paymentPage.inEInvoice`). Das XML einer früher ausgestellten bleibt, wie es war.
- **Andere Währung:** Sie nennt ihre USt. auch in Euro (BT-6, BT-111), zum Kurs auf der Rechnung.
- **Einheiten:** Sie gehen als Codes nach UN/ECE-Empfehlung 20 hinaus: Stück H87, Stunde HUR, Tag DAY, Monat MON, Pauschale LS. Eine von Hand getippte Einheit, die nicht bekannt ist, geht als C62 („Eins“) hinaus.

## Wie das ZUGFeRD-PDF entsteht

`src/core/facturx.js` macht aus der gezeichneten Rechnung ein PDF/A-3b, mit `makeFacturX` aus `@le-space/einvoice`. Jede andere Rechnung bleibt das einfache PDF, das sie war, Byte für Byte.

- **Das XML** ist `xrechnungXml` mit einer Änderung: Ein Unternehmen bekommt die Guideline EN 16931 (BT-24 `urn:cen.eu:en16931:2017`). Eine Behörde bekommt die XRechnung-Guideline. Die App erkennt eine Behörde an der Leitweg-ID in der Käuferreferenz. Eine XRechnung ist EN 16931 mit mehr Regeln, also besteht das XML beides.
- **Die zugeordnete Datei:** Das XML ist als `factur-x.xml` eingebettet, mit `AFRelationship /Alternative` und dem MIME-Typ `text/xml`. Es steht in `/AF` am Katalog und im Namensbaum EmbeddedFiles.
- **XMP:**
  - `pdfaid` Teil 3, Konformität B;
  - das Factur-X-Erweiterungsschema, mit `fx:DocumentType` INVOICE, `fx:DocumentFileName` factur-x.xml, `fx:Version` 1.0 und `fx:ConformanceLevel`. Ein Storno ist auch eine INVOICE; der Typcode 381 im XML sagt, dass es eine Credit Note ist.
  - Titel, Producer, Creator und Daten wie im Dokumentinfo-Verzeichnis.
- **Farben:** Der Output-Intent ist sRGB. Das Profil ist `sRGB-v2-micro.icc` aus [Compact ICC Profiles](https://github.com/saucecontrol/Compact-ICC-Profiles), CC0 1.0, eingebettet in `@le-space/einvoice` (dort `src/srgb-icc.js`).
- **Schriften:** DejaVu Sans, eingebettet. Den Helvetica-Ersatz des einfachen PDFs lehnt es ab, denn PDF/A will jede Schrift in der Datei.
- **Jedes Mal dieselben Bytes:** Die Daten sind der Moment der Ausstellung, und die Datei-ID kommt aus dem XML. So gelten SHA-256 und CID, die UCEPs `get-pdf` für sie nennt.
- **Keine Verschlüsselung.**

Ein Entwurf wird als einfaches PDF gezeichnet. Nur eine ausgestellte Rechnung hat ihr XML.
