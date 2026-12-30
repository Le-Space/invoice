# Aussehen und Text einer Rechnung

_English: [template.md](template.md)_

Zwei Dinge an einer Rechnung lassen sich einstellen, unter **Einstellungen → Neue Rechnungen**. Beide sind jederzeit änderbar. Eine ausgestellte Rechnung behält Aussehen und Text, mit denen sie herausging.

## Das Aussehen: zwei Gestaltungen und ein Logo

| Gestaltung                 | Was sie ist                                                                                                                                                                           |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Klassisch** (`layout` 3) | Logo und Firmenangaben oben, die Nummer groß neben der Anschrift, die Positionen zwischen Linien, die Zahlung mit QR-Code unter der Summe. Kein Anschreiben, außer man schreibt eins. |
| **Brief** (`layout` 2)     | Mit Anschreiben und Schluss, das Konto beim Zahlungshinweis. Damit beginnt eine neue Installation.                                                                                    |

- Eine Gestaltung ist **Code** und keine Datei zum Bearbeiten: `src/core/pdf-classic.js` und `src/core/pdf.js` zeichnen sie mit [pdf-lib](https://pdf-lib.js.org). Die CSP der App lässt keinen fremden Code zu, und ein PDF/A verlangt genaue Kontrolle über alles auf der Seite.
- **Das Logo** kann PNG, JPEG, WebP oder SVG sein. Die App behält es als PNG mit höchstens 600 Pixeln, auf Weiß, in den Einstellungen.
- **„Beispielrechnung zeigen“** zeigt eine Beispielrechnung, die jeder Änderung folgt, bevor etwas gespeichert ist. **„Beispiel als PDF“** lädt dasselbe als PDF.

## Der Text: eine Vorlage in Markdown

Der Text hat bis zu drei Blöcke. Jeder darf fehlen.

```markdown
## Anschreiben

Guten Tag,

hier ist die Rechnung **{{nummer}}**.

## Zahlung

Bitte überweisen Sie **{{betrag}}** bis zum **{{faellig}}**.

## Schluss

Viele Grüße
{{aussteller.name}}
```

- `## Zahlung` druckt nur „Klassisch“. Ohne den Block steht dort der übliche Satz zur Zahlung. „Brief“ druckt immer den üblichen Satz; die Einstellungen sagen es, wenn der Block da ist.
- `{{…}}` sind Platzhalter für das, was die Rechnung weiß. Der Editor bietet sie an und nennt die, die niemand füllen kann. `**…**` ist fett, eine Zeile mit `-` am Anfang ein Aufzählungspunkt. Mehr wird nicht gelesen: Es gibt keine fremde Template-Engine und keinen Code in einer Vorlage (`src/core/template.js`).
- Die Vorlage ist ein Feld der Einstellungen (`template`), versiegelt in den Büchern in diesem Browser, und Teil der Sicherung. Sie lässt sich als Datei herunterladen und laden.

## Die Nummern

Ein Nummernkreis gehört zu einem Passkey. Er beginnt mit einer Kennziffer dieses Passkeys, damit zwei Passkeys nie dieselbe Nummer vergeben.

Wer aus einem anderen Programm kommt, trägt die Nummer ein, die als Nächstes dran ist, zum Beispiel `2026-006`. Die App liest daraus das Muster (`{YYYY}-{NNN}`, jedes Jahr neu) und zeigt, welche Nummern folgen. Muster und Neubeginn lassen sich auch von Hand setzen. Eine vergebene Nummer wird nie noch einmal vergeben.

Ein Nummernkreis ohne die Kennziffer ist erlaubt. Ein zweiter Passkey braucht dann einen eigenen: Zwei Geräte, die sich nicht sehen, könnten sonst eine Nummer zweimal vergeben. Die App meldet das und nummeriert nichts um.
