// An AI on the person's computer proposes an invoice without a relay
// (docs/agent.md): the real MCP server, as a process of its own, waits on
// 127.0.0.1 once the AI says it is ready, and the real app calls it. No relay
// and no Aleph takes part, and the app does not go online for it, not even
// after the next unlock.
import { test, expect } from '@playwright/test';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { addVirtualAuthenticator } from './webauthn.js';

const TOOL = fileURLToPath(new URL('../../agent/bin/invoice-agent.js', import.meta.url));

/** Made-up data, as everywhere in this repository. */
const proposal = {
	customer: {
		name: 'Beispiel Kunde GmbH',
		address: 'Kundenweg 7\n54321 Beispielstadt',
		country: 'DE'
	},
	lines: [
		{
			description: 'Beratung, November 2026',
			quantity: '2',
			unitPrice: { value: '100.00', currency: 'EUR' }
		}
	],
	deliveryDate: '2026-11-30',
	reference: { system: 'local-agent', id: 'beispiel-2026-11' }
};

/** The AI application's end of the MCP server. @param {string} home */
function startAgent(home) {
	const child = spawn(process.execPath, [TOOL, 'mcp', '--label', 'KI E2E'], {
		env: { ...process.env, INVOICE_AGENT_HOME: home },
		stdio: ['pipe', 'pipe', 'inherit']
	});
	/** @type {Map<number, (message: any) => void>} */
	const waiting = new Map();
	createInterface({ input: child.stdout }).on('line', (line) => {
		const message = JSON.parse(line);
		waiting.get(message.id)?.(message);
	});
	let last = 0;
	return {
		/** @param {string} name @param {any} [args] @returns {Promise<{ text: string, isError: boolean }>} */
		tool: (name, args) =>
			new Promise((resolve) => {
				const id = ++last;
				waiting.set(id, ({ result }) =>
					resolve({ text: result.content[0].text, isError: result.isError === true })
				);
				child.stdin.write(
					`${JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } })}\n`
				);
			}),
		stop: () =>
			new Promise((resolve) => {
				child.on('close', resolve);
				child.stdin.end();
			})
	};
}

test('an AI on this computer says it is ready, the app connects, without a relay', async ({
	page
}) => {
	const home = await mkdtemp(join(tmpdir(), 'invoice-agent-e2e-'));
	const agent = startAgent(home);
	// Chromium takes WebRTC-Direct here, so a WebSocket could only be a relay.
	/** @type {string[]} */
	const outside = [];
	page.on('websocket', (socket) => outside.push(socket.url()));
	page.on('request', (request) => {
		if (/^https?:/.test(request.url()) && new URL(request.url()).hostname !== 'localhost') {
			outside.push(request.url());
		}
	});
	const status = page.getByTestId('agent-status');

	try {
		await addVirtualAuthenticator(page);
		await page.goto('/');
		await page.getByRole('button', { name: 'Passkey anlegen' }).click();
		await expect(page.getByTestId('own-did')).toBeVisible();
		await page.getByRole('link', { name: 'Einstellungen' }).click();
		await page.getByTestId('issuer-name').fill('Wolkenfabrik Hosting UG');
		await page.getByTestId('issuer-address').fill('Musterstraße 1\n12345 Musterstadt');
		await page.getByLabel('USt-IdNr.').fill('DE123456789');
		await page.getByTestId('save-settings').click();
		await expect(page.getByRole('status')).toContainText('Gespeichert');

		// Something else pasted is no line.
		await page.getByRole('link', { name: 'Verbindungen' }).click();
		await page.getByTestId('agent-line').fill('web+ucep:pair?v=1');
		await page.getByTestId('agent-connect').click();
		await expect(page.getByTestId('agent-error')).toContainText('keine Zeile der KI');

		// The AI says that it is ready; the person pastes the line it shows.
		const ready = await agent.tool('ready_for_invoice');
		const line = /^invoice-agent:\S+$/m.exec(ready.text)?.[0] ?? '';
		const waiting = agent.tool('wait_for_invoice');
		await page.getByTestId('agent-line').fill(line);
		await page.getByTestId('agent-connect').click();
		await expect(status).toHaveAttribute('data-status', 'connected');
		expect((await waiting).text).toContain('is connected');
		const grant = page.getByTestId('grant').filter({ hasText: 'KI E2E' });
		await expect(grant).toContainText('invoice:draft:create, invoice:document:read');

		// Its proposal is a draft; the person issues it.
		const sent = await agent.tool('propose_draft', proposal);
		expect(sent.isError).toBe(false);
		const documentId = /document id ([^)]+)\)/.exec(sent.text)?.[1];
		await page.getByRole('link', { name: 'Rechnungen', exact: true }).click();
		const rows = page.getByTestId('invoice-row').filter({ hasText: 'Beispiel Kunde GmbH' });
		await expect(rows).toHaveCount(1);
		await expect(rows).toContainText('KI E2E');
		await rows.getByRole('link').first().click();
		await expect(page.getByTestId('line-description')).toHaveValue('Beratung, November 2026');
		page.once('dialog', (dialog) => dialog.accept());
		await page.getByTestId('issue').click();
		await expect(page.getByTestId('payment-status')).toHaveAttribute('data-status', 'open');
		expect(JSON.parse((await agent.tool('draft_status', { documentId })).text)).toMatchObject({
			documentId,
			state: 'issued',
			number: expect.any(String)
		});

		// After the next unlock one press is enough, and the app is still offline.
		await page.reload();
		await page.getByRole('button', { name: 'Mit gespeichertem Passkey entsperren' }).click();
		await page.getByRole('link', { name: 'Verbindungen' }).click();
		await expect(status).toHaveAttribute('data-status', 'off');
		await expect(page.getByTestId('agent-line')).toHaveCount(0);
		await page.getByTestId('agent-connect').click();
		await expect(status).toHaveAttribute('data-status', 'connected');
		expect((await agent.tool('propose_draft', proposal)).text).toContain('issued');
		await expect(page.getByTestId('ucep-start')).toBeVisible();

		// Ended by the person: the AI gets nothing any more, and needs a new line.
		await grant.getByTestId('unpair').click();
		await expect(grant).toHaveCount(0);
		await expect(page.getByTestId('agent-line')).toBeVisible();
		expect((await agent.tool('draft_status', { documentId })).isError).toBe(true);
		await page.getByTestId('agent-line').fill(line);
		await page.getByTestId('agent-connect').click();
		await expect(page.getByTestId('agent-error')).toContainText('nur einmal');

		expect(outside).toEqual([]);
	} finally {
		await agent.stop();
		await rm(home, { recursive: true, force: true });
	}
});
