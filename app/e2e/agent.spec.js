// An AI agent on the person's computer proposes an invoice (agent/): the real
// command-line tool, as a process of its own, through the relay to the real
// app. The person pairs it once with six digits, finds the draft marked with
// who proposed it, and issues it; the tool can do neither.
import { test, expect } from '@playwright/test';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { addVirtualAuthenticator } from './webauthn.js';
import { relayAddr } from './relay.js';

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
	reference: { system: 'invoice-agent', id: 'beispiel-2026-11' }
};

test('an agent proposes a draft through the relay, the person issues it', async ({ page }) => {
	const relay = await relayAddr();
	const home = await mkdtemp(join(tmpdir(), 'invoice-agent-e2e-'));

	/**
	 * @param {string[]} args
	 * @param {{ stdin?: string, onCode?: (code: string) => void }} [options]
	 * @returns {Promise<{ code: number | null, out: any, err: string }>}
	 */
	const agent = (args, { stdin = '', onCode } = {}) =>
		new Promise((resolve, reject) => {
			const child = spawn(process.execPath, [TOOL, ...args], {
				env: { ...process.env, INVOICE_AGENT_HOME: home, INVOICE_AGENT_RELAYS: relay }
			});
			let out = '';
			let err = '';
			child.stdout.on('data', (chunk) => (out += chunk));
			child.stderr.on('data', (chunk) => {
				err += chunk;
				const code = /app: (\d{6})/.exec(err)?.[1];
				if (code) onCode?.(code);
			});
			child.on('error', reject);
			child.on('close', (code) => resolve({ code, out: out ? JSON.parse(out) : null, err }));
			child.stdin.end(stdin);
		});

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

		// Paired once: the tool asks for two rights of the five on offer.
		await page.getByRole('link', { name: 'Verbindungen' }).click();
		await page.getByTestId('ucep-start').click();
		await expect(page.getByTestId('ucep-online')).toHaveAttribute('data-online', 'true');
		await page.getByTestId('create-invitation').click();
		const uri = await page.getByTestId('invitation-uri').inputValue();
		let shown = '';
		const pairing = agent(['pair', '--label', 'Agent E2E'], {
			stdin: `${uri}\n`,
			onCode: (code) => (shown = code)
		});
		await expect.poll(() => shown).toMatch(/^\d{6}$/);
		const asking = page.getByTestId('pending-pairing').filter({ hasText: 'Agent E2E' });
		await asking.getByTestId('pairing-code').fill(shown);
		await asking.getByTestId('approve-pairing').click();
		expect(await pairing).toMatchObject({
			code: 0,
			out: { paired: true, scopes: ['invoice:draft:create', 'invoice:document:read'] }
		});

		// Sent twice, there is one draft.
		const sent = await agent(['draft'], { stdin: JSON.stringify(proposal) });
		expect(sent).toMatchObject({ code: 0, out: { state: 'draft' } });
		const { documentId } = sent.out;
		expect((await agent(['draft'], { stdin: JSON.stringify(proposal) })).out).toEqual(sent.out);

		await page.getByRole('link', { name: 'Rechnungen', exact: true }).click();
		const rows = page.getByTestId('invoice-row').filter({ hasText: 'Beispiel Kunde GmbH' });
		await expect(rows).toHaveCount(1);
		await expect(rows).toContainText('Agent E2E');
		await rows.getByRole('link').first().click();
		await expect(page.getByTestId('customer-name')).toHaveValue('Beispiel Kunde GmbH');
		await expect(page.getByTestId('line-description')).toHaveValue('Beratung, November 2026');

		// The person issues it; then the tool learns the number.
		page.once('dialog', (dialog) => dialog.accept());
		await page.getByTestId('issue').click();
		await expect(page.getByTestId('payment-status')).toHaveAttribute('data-status', 'open');
		expect(await agent(['status', documentId])).toMatchObject({
			code: 0,
			out: { documentId, kind: 'invoice', state: 'issued', number: expect.any(String) }
		});

		// Ended in the app: the tool gets nothing any more.
		await page.getByRole('link', { name: 'Verbindungen' }).click();
		const grant = page.getByTestId('grant').filter({ hasText: 'Agent E2E' });
		await grant.getByTestId('unpair').click();
		await expect(grant).toHaveCount(0);
		const refused = await agent(['draft'], {
			stdin: JSON.stringify({ ...proposal, reference: { system: 'invoice-agent', id: 'other' } })
		});
		expect(refused).toMatchObject({ code: 1, out: null });
		expect(refused.err).toContain('Pair again');
	} finally {
		await rm(home, { recursive: true, force: true });
	}
});
