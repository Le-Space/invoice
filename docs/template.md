# The look and the words of an invoice

_Deutsch: [template.de.md](template.de.md)_

An invoice has two parts that can be set, under **Einstellungen → Neue Rechnungen**. Both can be changed at any time. An invoice that is issued keeps the look and the words it went out with.

## The look: two layouts and a logo

| Layout                     | What it is                                                                                                                                                                         |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Klassisch** (`layout` 3) | Logo and company details at the top, the number large beside the address, the lines between rules, the payment with its QR code under the total. No letter, unless one is written. |
| **Brief** (`layout` 2)     | A letter with an opening and a closing, the account at the payment sentence. This is the one a new installation starts with.                                                       |

- A layout is **code**, not a file to edit: `src/core/pdf-classic.js` and `src/core/pdf.js` draw it with [pdf-lib](https://pdf-lib.js.org). The app's CSP allows no foreign code, and a PDF/A needs exact control of what is on the page.
- **The logo** can be a PNG, JPEG, WebP or SVG. The app keeps it as a PNG of at most 600 pixels, on white, in the settings.
- **"Beispielrechnung zeigen"** shows an example invoice that follows every change before anything is saved. **"Beispiel als PDF"** downloads the same as a PDF.

## The words: a template in Markdown

The words are a text with up to three blocks. Every block is optional.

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

- `## Zahlung` is printed by "Klassisch" only. Without it, the usual payment sentence stands there. "Brief" always prints the usual sentence; the settings say so when the block is there.
- `{{…}}` are placeholders for what the invoice knows. The editor offers them, and names those nobody can fill. `**…**` is bold, a line that starts with `-` is a bullet. Nothing else is read: there is no template engine from outside and no code in a template (`src/core/template.js`).
- The template is a field of the settings (`template`), sealed in the books in this browser, and part of the backup. It downloads and loads as a file.

## The numbers

A number range belongs to one passkey. It starts with digits of that passkey, so that two passkeys never give out the same number.

Whoever comes from another program types the number the next invoice is to have, for example `2026-006`. The app reads the pattern from it (`{YYYY}-{NNN}`, starting over every year) and shows the numbers that come next. Pattern and restart can also be set by hand. A number that was given out is never given out again.

A range without the passkey's digits is allowed. A second passkey then needs a range of its own: two devices that do not see each other could give out one number twice. The app reports that, and renumbers nothing.
