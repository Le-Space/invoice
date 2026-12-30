# An AI agent proposes an invoice

_Deutsch: [agent.de.md](agent.de.md)_

`agent/` is a small tool for an AI agent on your own computer (Claude Code, Codex and others). The agent writes the invoice, the tool brings it to the invoice app in your browser, and the app keeps it as a draft. **You check it there and issue it.**

You need Node 22 or later and a clone of this repository with its packages (`pnpm install`). There are two ways:

| The app is open …    | Way                                 | Goes through            |
| -------------------- | ----------------------------------- | ----------------------- |
| on the same computer | [MCP server](#on-the-same-computer) | nothing, `127.0.0.1`    |
| on another device    | [command line](#on-another-device)  | a relay on the internet |

## On the same computer

Tell your AI application about the MCP server once. In Claude Code:

```bash
claude mcp add invoice -- node /path/to/invoice/agent/bin/invoice-agent.js mcp --label "Claude Code"
```

Others take the same command in their settings:

```json
{
	"mcpServers": {
		"invoice": {
			"command": "node",
			"args": ["/path/to/invoice/agent/bin/invoice-agent.js", "mcp", "--label", "My AI"]
		}
	}
}
```

Then:

1. Tell the AI what to invoice. **It says when it is ready** and shows a line that starts with `invoice-agent:`.
2. In the app, open "Verbindungen" → "KI auf diesem Rechner", paste the line and press "Verbinden". From the second time on, "Verbinden" is enough.
3. The AI proposes the draft. You find it under "Rechnungen".

A browser cannot be called, so the app calls the AI, and only when you press the button. The AI's tool listens from the moment it says that it is ready until its session ends, and only on this computer. One session at a time can wait. If you use several AIs, give each an `INVOICE_AGENT_HOME` of its own, or the app knows them all under the name of the first.

- Tried: the connection in Chromium 156 and Firefox 151, also from the published https address; the whole way to the issued invoice in Chromium. Not tried: Safari.
- Chromium may ask whether the page may reach devices on your local network. It does when the AI is not ready, or when WebRTC is switched off.

## On another device

### Set it up, once

1. In the app, open "Verbindungen", go online and make an invitation. Copy it.
2. In a terminal of your own, not in the chat with the agent, since an invitation carries a secret:

   ```bash
   node agent/bin/invoice-agent.js pair --label "Claude Code"
   ```

3. Paste the invitation. Type the six digits the tool shows into the app.

The pairing stays until you end it under "Verbindungen", or with `unpair`.

### What the agent runs

```bash
node agent/bin/invoice-agent.js check invoice.json    # is it complete? no network
node agent/bin/invoice-agent.js draft invoice.json    # → {"documentId":"…","state":"draft"}
node agent/bin/invoice-agent.js status DOCUMENT_ID    # → issued? then with its number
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

- Amounts and quantities are texts (`"100.00"`), never numbers. All fields: [ucep-spec, `create-draft`](https://github.com/Le-Space/ucep-spec/blob/main/extensions/invoice.md).
- `reference` is the agent's own id for this invoice. The same one again gives the same draft, never a second.
- A field the app does not know is refused, so a misspelt one is not lost unseen.
- Results are one line of JSON on stdout. Exit codes: 0 done, 1 refused, 2 wrong usage, 3 app not reached (it must be open and unlocked; run the same command again).
- A call takes a few seconds, over a slow line up to half a minute.

## What it can do, and what it cannot

- **Two rights**, on either way and whatever an invitation offers: propose drafts, and read the state and PDF of the invoices made from them. Not your other invoices, not your customers, not your address book.
- **No books on this side.** The tool is no peer of the database. It sends proposals to the app, nothing else ([why the books stay off the network](../README.md#two-rules)).
- **No number, issuer, tax treatment or bank details.** They are the app's; a proposal has no field for them.
- **Read every draft before you issue it.** An agent that read a mail or a web page can have been talked into a wrong customer, amount or remark, or into "already paid". The draft says who proposed it; nothing else protects you from that.

## What is where

- **On your computer:** `~/.config/le-space-invoice-agent` (or `INVOICE_AGENT_HOME`), readable for your user only: the tool's key, its port and certificate, the app's peer id and relay addresses, the grant. No invoice. Whoever can read the key can propose drafts in the tool's name until you end the pairing.
- **The line** carries a secret. It works once, only on this computer, and tells the tool that the app is yours and not some web page that tries the port. A page that finds the port open learns that the tool is there and its peer id, nothing more.
- **The relay**, on the way to another device, sees both IP addresses, both peer ids and when they talk, not what. When the app moved to another relay, the tool asks Aleph for the Le-Space relays, as the app does.
- **The model:** what you tell a cloud model about a customer is with its provider. The tool changes nothing about that; with a model that runs on your computer, it stays there.
