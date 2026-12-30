# Ein KI-Agent schlägt eine Rechnung vor

_English: [agent.md](agent.md)_

`agent/` ist ein kleines Werkzeug für einen KI-Agenten auf dem eigenen Rechner (Claude Code, Codex und andere). Der Agent schreibt die Rechnung, das Werkzeug bringt sie zur Rechnungs-App im Browser, und die App legt sie als Entwurf ab. **Geprüft und ausgestellt wird dort, von dir.**

Nötig sind Node 22 oder neuer und eine Kopie dieses Repositorys mit seinen Paketen (`pnpm install`). Es gibt zwei Wege:

| Die App ist offen …     | Weg                                       | Läuft über              |
| ----------------------- | ----------------------------------------- | ----------------------- |
| auf demselben Rechner   | [MCP-Server](#auf-demselben-rechner)      | nichts, `127.0.0.1`     |
| auf einem anderen Gerät | [Kommandozeile](#auf-einem-anderen-gerät) | einen Relay im Internet |

## Auf demselben Rechner

Den MCP-Server einmal in der KI-Anwendung eintragen. In Claude Code:

```bash
claude mcp add invoice -- node /pfad/zu/invoice/agent/bin/invoice-agent.js mcp --label "Claude Code"
```

Andere nehmen denselben Befehl in ihren Einstellungen:

```json
{
	"mcpServers": {
		"invoice": {
			"command": "node",
			"args": ["/pfad/zu/invoice/agent/bin/invoice-agent.js", "mcp", "--label", "Meine KI"]
		}
	}
}
```

Danach:

1. Sag der KI, was du in Rechnung stellen willst. **Sie meldet sich, wenn sie bereit ist,** und zeigt eine Zeile, die mit `invoice-agent:` beginnt.
2. In der App „Verbindungen“ → „KI auf diesem Rechner“ öffnen, die Zeile einfügen und „Verbinden“ klicken. Ab dem zweiten Mal genügt „Verbinden“.
3. Die KI schlägt den Entwurf vor. Du findest ihn unter „Rechnungen“.

Einen Browser kann man nicht anrufen, also ruft die App die KI an, und nur, wenn du klickst. Das Werkzeug der KI nimmt Verbindungen an, sobald sie sagt, dass sie bereit ist, bis ihre Sitzung endet, und nur auf diesem Rechner. Es kann immer nur eine Sitzung warten. Wer mehrere KIs nutzt, gibt jeder ein eigenes `INVOICE_AGENT_HOME`, sonst kennt die App alle unter dem Namen der ersten.

- Ausprobiert: die Verbindung mit Chromium 156 und Firefox 151, auch von der veröffentlichten https-Adresse aus; der ganze Weg bis zur ausgestellten Rechnung mit Chromium. Nicht ausprobiert: Safari.
- Chromium fragt unter Umständen, ob die Seite auf Geräte im lokalen Netzwerk zugreifen darf: wenn die KI noch nicht bereit ist oder WebRTC abgeschaltet ist.

## Auf einem anderen Gerät

### Einrichten, einmal

1. In der App „Verbindungen“ öffnen, ins Netz gehen und eine Einladung erstellen. Kopieren.
2. In einem eigenen Terminal, nicht im Chat mit dem Agenten, denn eine Einladung enthält ein Geheimnis:

   ```bash
   node agent/bin/invoice-agent.js pair --label "Claude Code"
   ```

3. Die Einladung einfügen. Die sechs Ziffern, die das Werkzeug zeigt, in der App eintippen.

Die Kopplung bleibt, bis du sie unter „Verbindungen“ trennst, oder mit `unpair`.

### Was der Agent ausführt

```bash
node agent/bin/invoice-agent.js check rechnung.json   # vollständig? ohne Netz
node agent/bin/invoice-agent.js draft rechnung.json   # → {"documentId":"…","state":"draft"}
node agent/bin/invoice-agent.js status DOCUMENT_ID    # → ausgestellt? dann mit Nummer
```

```json
{
	"customer": { "name": "Beispiel Kunde GmbH", "address": "Kundenweg 7\n54321 Beispielstadt" },
	"lines": [
		{
			"description": "Beratung, November 2026",
			"quantity": "2.5",
			"unitPrice": { "value": "100.00", "currency": "EUR" }
		}
	],
	"deliveryDate": "2026-11-30",
	"reference": { "system": "claude-code", "id": "beispiel-2026-11" }
}
```

- Beträge und Mengen sind Texte (`"100.00"`), nie Zahlen. Alle Felder: [ucep-spec, `create-draft`](https://github.com/Le-Space/ucep-spec/blob/main/extensions/invoice.md).
- `reference` ist die eigene Kennung des Agenten für diese Rechnung. Dieselbe noch einmal ergibt denselben Entwurf, nie einen zweiten.
- Ein Feld, das die App nicht kennt, wird abgelehnt. So geht ein vertipptes nicht unbemerkt verloren.
- Ergebnisse stehen als eine Zeile JSON auf stdout. Rückgabewerte: 0 erledigt, 1 abgelehnt, 2 falsch aufgerufen, 3 App nicht erreicht (sie muss offen und entsperrt sein; denselben Befehl noch einmal ausführen).
- Ein Aufruf dauert ein paar Sekunden, über eine langsame Leitung bis zu einer halben Minute.

## Was es kann und was nicht

- **Zwei Rechte**, auf beiden Wegen und egal was eine Einladung anbietet: Entwürfe vorschlagen, und Stand und PDF der daraus entstandenen Rechnungen lesen. Nicht deine anderen Rechnungen, nicht deine Kunden, nicht dein Adressbuch.
- **Keine Bücher auf dieser Seite.** Das Werkzeug ist kein Peer der Datenbank. Es schickt der App Vorschläge, sonst nichts ([warum die Bücher vom Netz bleiben](../README.md#two-rules)).
- **Keine Nummer, kein Aussteller, keine Steuerbehandlung, keine Bankverbindung.** Die gehören der App; ein Vorschlag hat kein Feld dafür.
- **Jeden Entwurf vor dem Ausstellen lesen.** Ein Agent, der eine Mail oder eine Webseite gelesen hat, kann zu einem falschen Kunden, Betrag oder Hinweis überredet worden sein, oder zu „schon bezahlt“. Der Entwurf sagt, wer ihn vorgeschlagen hat; mehr schützt davor nicht.

## Was wo liegt

- **Auf deinem Rechner:** `~/.config/le-space-invoice-agent` (oder `INVOICE_AGENT_HOME`), nur für dein Benutzerkonto lesbar: der Schlüssel des Werkzeugs, sein Port und sein Zertifikat, die Peer-ID und die Relay-Adressen der App, die Freigabe. Keine Rechnung. Wer den Schlüssel lesen kann, kann im Namen des Werkzeugs Entwürfe vorschlagen, bis du die Kopplung trennst.
- **Die Zeile** enthält ein Geheimnis. Sie gilt einmal, nur auf diesem Rechner, und sagt dem Werkzeug, dass die App deine ist und nicht irgendeine Webseite, die den Port ausprobiert. Eine Seite, die den Port offen findet, erfährt, dass das Werkzeug da ist, und dessen Peer-ID, sonst nichts.
- **Der Relay**, auf dem Weg zu einem anderen Gerät, sieht beide IP-Adressen, beide Peer-IDs und wann sie miteinander sprechen, nicht was. Ist die App auf einen anderen Relay umgezogen, fragt das Werkzeug Aleph nach den Le-Space-Relays, so wie die App.
- **Das Modell:** Was du einem Cloud-Modell über einen Kunden erzählst, liegt bei dessen Anbieter. Daran ändert das Werkzeug nichts; mit einem Modell auf dem eigenen Rechner bleibt es dort.
