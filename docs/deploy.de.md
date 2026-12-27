# Deploy: https://rechnung.le-space.de auf Aleph

_English: [deploy.md](deploy.md)_

Die App ist ein statischer Build (`app/build`), der auf Aleph IPFS veröffentlicht und
unter `rechnung.le-space.de` ausgeliefert wird – so wie Le-Space/belege unter
`belege.le-space.de`. `.github/workflows/deploy.yml` macht das für jedes veröffentlichte
GitHub-Release (und von Hand von einem Release-Tag, wahlweise ohne die Domain umzustellen).
Vorher läuft die ganze CI.

**Die Domain bleibt, der Host darf wechseln.** Passkeys und die Bücher im Browser gehören
zum Origin `https://rechnung.le-space.de`. Ein Umzug auf eine andere Domain ließe beides
zurück; ein anderer Host für dieselbe Domain (heute Aleph) nicht.

## Release

```bash
gh workflow run release.yml -R Le-Space/invoice -f version=0.1.0   # das erste
gh workflow run release.yml -R Le-Space/invoice                    # danach: der nächste Patch
gh workflow run release.yml -R Le-Space/invoice -f bump=minor      # 0.1.3 → 0.2.0
```

`release.yml` lässt `ci.yml` laufen, schreibt die Version in `package.json` und
`app/package.json`, macht aus „## [Unreleased]“ in `CHANGELOG.md` die Version mit Datum,
committet, taggt `vX.Y.Z`, pusht beides, legt das GitHub-Release mit diesem Abschnitt als
Notizen an und startet `deploy.yml` auf dem Tag (die Umgebung `production` lässt nur Tags
`v*.*.*` veröffentlichen; ein Lauf von `main` aus wird abgelehnt). Eine Version, deren Tests scheitern, bekommt keinen
Tag. Ist die Domain umgestellt, startet `deploy.yml` auf `main` den Workflow `sign.yml`,
der die CID signiert („Die CID am Release“ unten).

Der Footer zeigt das Release neben dem Stand und verlinkt sein GitHub-Release: `v0.1.0`
für einen Build des Tags (was `rechnung.le-space.de` ausliefert), `v0.1.0+3` für einen
Build drei Commits danach (lokale Entwicklung).

## Per CID, über ein Subdomain-Gateway

Die CID jedes Releases steht in seinem GitHub-Release („On IPFS“). Nichts ist
vorgerendert: Jeder Pfad bekommt `index.html`, die SPA-Fallback-Seite, über den Catch-all
der Domain. Ein Gateway, das jeder CID eine eigene Subdomain gibt
(`https://<cid>.ipfs.inbrowser.link/`), liefert sie an der Wurzel aus; dort starten und in
der App navigieren. Passkeys und Bücher bleiben beim Origin: Was auf
`rechnung.le-space.de` eingerichtet ist, sieht man auf einem Gateway nicht.

**Nicht über ein Pfad-Gateway** (`https://<gateway>/ipfs/<cid>/`): Dort ist der Origin der
des Gateways, geteilt mit jeder CID darauf – Speicher und Passkeys eingeschlossen. Die App
verweigert sich dort noch nicht, wie Belege es tut (dort `app/src/lib/shared-origin.js`);
bis dahin keines benutzen.

## Wer ändern kann, was die Domain ausliefert

Wer ändern kann, was `rechnung.le-space.de` ausliefert, kann die Bücher lesen, die ein
Browser dort entschlüsselt. Deshalb ist der Weg vom Commit zur Domain kurz, und jedes
Glied ist gepinnt, gesperrt oder bewacht:

| Glied                            | Was es hält                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Was gebaut wird                  | Nur ein Release-Tag `vX.Y.Z`, der auf `main` liegt – beim Release und von Hand (den Tag unter „Use workflow from“ wählen; ein Branch wird abgelehnt). Der erste Job von `deploy.yml` prüft das.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Dass es getestet ist             | `deploy.yml` lässt vor dem Veröffentlichen `ci.yml` laufen; der Build wird nach Test-Hooks durchsucht (`scripts/check-production-build.mjs`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Was die Seite ausführen darf     | Eine Content-Security-Policy in jeder gebauten Seite (`app/csp.js`): kein Inline-Skript außer dem von SvelteKit per Hash, kein `eval`, kein Skript von fremden Hosts, kein Frame. `connect-src` bleibt offen für `https:` und `wss:`: Die Relays findet die App zur Laufzeit über Aleph.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Die Actions der Workflows        | Jede per Commit benannt, die Version daneben. `scripts/workflow-pins.test.mjs` scheitert an einem Tag oder Branch; Dependabot schlägt einmal pro Woche neue Pins vor.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Die Abhängigkeiten der App       | `pnpm install --frozen-lockfile` aus `pnpm-lock.yaml`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Das Werkzeug, das veröffentlicht | `@le-space/node`, aus einem eigenen Lockfile (`deploy/`), frozen und ohne Install-Skripte installiert. Derselbe Test scheitert an einer Installation außerhalb eines Lockfiles.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Der Schlüssel, der signiert      | Das Secret `ALEPH_PRIVATE_KEY` im Environment `production`, gelesen nur von zwei Jobs (`publish`, `link-domain`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Die CID am Release               | Ein Text auf der Release-Seite und eine signierte Aussage: `sign.yml` lässt GitHub signieren, welche Version, welcher Commit und welche CID veröffentlicht wurden (eine Artifact Attestation, über Sigstore signiert und in dessen öffentlichem Protokoll eingetragen). Er läuft auf `main`, nicht auf dem Tag: Eine Signatur nennt die Workflow-Datei und den Ref, von dem sie lief, und wer einen Tag pushen darf, kann eine beliebige `deploy.yml` dahinterlegen. Deshalb signiert `deploy.yml` nichts: Sein letzter Job legt die CID als Datei des Laufs ab, die nur der Lauf schreiben kann, und startet `sign.yml` mit der Nummer des Laufs. `sign.yml` fragt GitHub nach diesem Lauf und signiert nur für einen Lauf von `deploy.yml` auf einem Release-Tag, der noch den Commit nennt, den der Lauf gebaut hat, und dieser Commit liegt auf `main`. Er baut nichts, checkt nichts aus und hält keinen Schlüssel. [verify.de.md](verify.de.md) lässt nur diesen einen Unterzeichner gelten; `scripts/workflow-pins.test.mjs` prüft all das. |
| Wer es starten darf              | Wer in Le-Space/invoice ein Release veröffentlichen oder einen Workflow starten darf, also Leute mit Schreibrecht. Mit einem Required Reviewer am Environment `production` gibt eine zweite Person jeden Deploy frei.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Die Domain                       | Die DNS-Einträge unten, in der Cloudflare-Zone von `le-space.de`; der `_control`-Eintrag nennt das eine Konto, dessen Veröffentlichung die Domain folgt.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |

**Einstellungen, die keine Dateien sind.** Sie liegen in den Repository-Einstellungen auf
GitHub und gehören zur Kette; prüfen mit `gh api`:

- das Environment `production` mit dem Secret, möglichst mit Required Reviewer und
  Deployments nur von Tags `v*.*.*`
  (`gh api repos/Le-Space/invoice/environments/production`);
- Branch-Schutz auf `main`: Pull Request und CI-Checks verlangt
  (`gh api repos/Le-Space/invoice/branches/main/protection`).

**Ein Release ohne Signatur.** Das Signieren ist ein eigener Lauf („Sign a release“ unter
Actions). Scheitert er, ist das Release trotzdem live und seine CID steht auf der
Release-Seite; signiere es noch einmal, mit der Nummer des Deploy-Laufs:

```bash
gh workflow run sign.yml -R Le-Space/invoice -f run=<Nummer des Deploy-Laufs>
```

Starten kann ihn, wer einen Workflow starten darf, mit jeder Nummer: Er fragt GitHub
jedes Mal nach diesem Lauf und signiert nichts, was dieser Lauf nicht veröffentlicht hat.
Die CID-Datei eines Laufs bleibt 90 Tage erhalten.

**Vergleichen, was ausgeliefert wird.** Was die Domain ausliefert, steht in ihrem
DNSLink-Eintrag; es ist die CID des Releases, das live ist:

```bash
dig +short TXT _dnslink.rechnung.le-space.de   # "dnslink=/ipfs/<cid>"
```

## Related Origins

Der Release-Build entsteht mit `VITE_PASSKEY_RP_ID=belege.le-space.de` (`deploy.yml`, das auch prüft, dass der Name im Build steht). Der Browser holt dann `https://belege.le-space.de/.well-known/webauthn` und lässt diese Seite die Passkeys von Belege nur benutzen, wenn die Datei `https://rechnung.le-space.de` nennt. Die Datei gehört zu Build und Deploy von Belege (Le-Space/belege#1100), wird also mit dem Release von Belege veröffentlicht und geprüft: Belege mit der Datei zuerst releasen, dann ein Release dieser App, das danach fragt. Bis dahin fallen neue Passkeys auf die eigenen dieser Seite zurück.

Wer ändern kann, was `belege.le-space.de` ausliefert, entscheidet, welche Origins die Passkeys beider Apps benutzen dürfen; der Weg von Belege vom Commit zur Domain gehört also zu diesem. Die Datei nennt nur diesen Origin. Lokale IPFS-Gateway-Origins (`*.localhost`) wurden ausprobiert und stehen absichtlich nicht drin.

## DNS (Cloudflare, einmal)

| Typ   | Name                | Wert                                                   | Proxy    |
| ----- | ------------------- | ------------------------------------------------------ | -------- |
| CNAME | `rechnung`          | `ipfs.public.aleph.sh`                                 | DNS only |
| CNAME | `_dnslink.rechnung` | `_dnslink.rechnung.le-space.de.static.public.aleph.sh` | DNS only |
| TXT   | `_control.rechnung` | `0xD139E44669fD96C714F888B6b04Fe5D02D02B4fD`           | –        |

Die `_control`-Adresse ist das Konto, das die Veröffentlichung signiert – dasselbe wie für
`belege.le-space.de` und die anderen le-space.de-Seiten; sie muss zum Secret unten passen.
Aleph stellt das Zertifikat aus, sobald die Einträge da sind; das kann bis zu zwei Tage
dauern (`https://api.dns.public.aleph.sh/domain/check`). Prüfen:

```bash
dig +short CNAME rechnung.le-space.de            # ipfs.public.aleph.sh.
dig +short CNAME _dnslink.rechnung.le-space.de   # _dnslink.rechnung.le-space.de.static.public.aleph.sh.
dig +short TXT _control.rechnung.le-space.de     # "0xD139E44669fD96C714F888B6b04Fe5D02D02B4fD"
```

## Secret (einmal)

`ALEPH_PRIVATE_KEY` im Environment `production` von Le-Space/invoice: der Schlüssel dieses
Kontos. Setzt ein Maintainer, verdeckt abgefragt:

```bash
gh secret set ALEPH_PRIVATE_KEY --env production -R Le-Space/invoice
```
