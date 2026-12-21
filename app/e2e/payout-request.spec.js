// Paying out on request (Le-Space/invoice#105), against the fake payout
// service (fake-payout.js), which checks signatures as the real one does and
// keeps who may ask apart from who may register invoices: the settings show
// what waits at the service, ask for the transfer without naming an amount,
// and say plainly what the service answered. Every key and amount is made up.
import { test, expect } from '@playwright/test';

import { startFakePayout } from './fake-payout.js';
import { addVirtualAuthenticator } from './webauthn.js';
import { unfold } from './fold.js';

/** The app's origin, as playwright.config.js serves it. */
const APP = `http://localhost:${Number(process.env.E2E_PORT || 4491)}`;

/** @type {Awaited<ReturnType<typeof startFakePayout>>} */ let payout;

test.beforeAll(async () => {
	// A limit for the day of 300,00 €, as the service's operator would set one.
	payout = await startFakePayout({ corsOrigins: [APP], maxDayCents: 30_000 });
});
test.afterAll(async () => {
	await payout?.close();
});

test('the settings show what waits at the payout service and ask for the transfer', async ({
	page
}) => {
	test.setTimeout(180_000);
	await addVirtualAuthenticator(page);
	await page.goto('/');
	await page.getByTestId('passkey-label').fill('E2E');
	await page.getByRole('button', { name: 'Passkey anlegen' }).click();
	await expect(page.getByTestId('own-did')).toBeVisible();

	await page.getByRole('link', { name: 'Einstellungen' }).click();
	await unfold(page, 'bitcoin-zahlung');
	const section = page.getByTestId('payout-settings');
	const box = section.getByTestId('payout-request-box');
	// Off until "Auch in Bitcoin zahlbar" is saved: nothing to ask a service for.
	await expect(section.getByTestId('payout-origin')).toBeVisible();
	await expect(box).toHaveCount(0);
	await section.getByTestId('payout-bitcoin').check();
	await section.getByTestId('payout-origin').fill(payout.url);
	const address = /** @type {string} */ (
		await section.getByTestId('payout-address').textContent()
	).trim();
	await page.getByTestId('save-settings').click();
	await expect(page.getByRole('status').first()).toContainText('Gespeichert');
	await expect(box).toBeVisible();
	// Nothing was asked yet: the app goes onto the network only when told.
	await expect(box.getByTestId('payout-waiting')).toHaveCount(0);
	await expect(box.getByTestId('payout-request')).toHaveCount(0);

	// A key that may register invoices may not ask for a payout: a right of its own.
	payout.allow(address);
	payout.sold(11_900);
	payout.sold(5_950);
	await box.getByTestId('payout-check').click();
	await expect(box.getByTestId('payout-request-error')).toContainText(
		'darf keine Auszahlung anfordern'
	);
	await expect(box.getByTestId('payout-waiting')).toHaveCount(0);

	// Let in by the operator: what waits, and from how many sales.
	payout.permit(address);
	await box.getByTestId('payout-check').click();
	await expect(box.getByTestId('payout-waiting')).toHaveText(
		'Beim Auszahlungsdienst warten 178,50 € aus 2 Bitcoin-Verkäufen auf die Überweisung.'
	);
	await expect(box.getByTestId('payout-request-error')).toHaveCount(0);
	await expect(box.getByTestId('payout-underway')).toHaveCount(0);

	// Another service typed in but not saved: the buttons would ask the saved
	// one, so they wait and the page says why.
	await section.getByTestId('payout-origin').fill('https://anderswo.example.org');
	await expect(box.getByTestId('payout-unsaved')).toContainText('erst speichern');
	await expect(box.getByTestId('payout-check')).toBeDisabled();
	await expect(box.getByTestId('payout-request')).toBeDisabled();
	await section.getByTestId('payout-origin').fill(`${payout.url}/`);
	await expect(box.getByTestId('payout-unsaved')).toHaveCount(0);
	await expect(box.getByTestId('payout-request')).toBeEnabled();

	// Declined at the confirmation: nothing is asked for.
	page.once('dialog', (dialog) => dialog.dismiss());
	await box.getByTestId('payout-request').click();
	expect(payout.withdrawals()).toEqual([]);

	// Asked for: one transfer of what waits, and the request carried no body.
	/** @type {string} */ let question = '';
	page.once('dialog', (dialog) => {
		question = dialog.message();
		return dialog.accept();
	});
	await box.getByTestId('payout-request').click();
	await expect(box.getByTestId('payout-asked')).toContainText(
		'Angefordert: 178,50 € aus 2 Bitcoin-Verkäufen.'
	);
	// The amount as the page writes it, with a non-breaking space before the sign.
	expect(question).toMatch(/178,50\s€/);
	await expect(box.getByTestId('payout-waiting')).toHaveText(
		'Beim Auszahlungsdienst wartet nichts auf die Überweisung.'
	);
	await expect(box.getByTestId('payout-underway')).toContainText('178,50 €');
	await expect(box.getByTestId('payout-request')).toBeDisabled();
	expect(payout.withdrawals()).toMatchObject([{ amountCents: 17_850, by: address }]);
	expect(payout.requests.at(-1)).toEqual({
		method: 'POST',
		path: '/v1/payout/withdrawals',
		body: null
	});

	// The bank sent it: the last transfer, with its fee.
	payout.settle(100);
	await box.getByTestId('payout-check').click();
	await expect(box.getByTestId('payout-last')).toContainText('Zuletzt überwiesen: 178,50 €');
	await expect(box.getByTestId('payout-last')).toContainText('Gebühr 1,00 €');
	await expect(box.getByTestId('payout-underway')).toHaveCount(0);
	await expect(box.getByTestId('payout-asked')).toHaveCount(0);

	// The service's limit for the day: what fits goes, the rest waits, and then nothing more today.
	payout.sold(10_000);
	payout.sold(9_000);
	await box.getByTestId('payout-check').click();
	await expect(box.getByTestId('payout-waiting')).toContainText('190,00 € aus 2 Bitcoin-Verkäufen');
	page.once('dialog', (dialog) => dialog.accept());
	await box.getByTestId('payout-request').click();
	await expect(box.getByTestId('payout-asked')).toContainText(
		'Angefordert: 100,00 € aus einem Bitcoin-Verkauf.'
	);
	await expect(box.getByTestId('payout-asked')).toContainText('Tageslimit');
	await expect(box.getByTestId('payout-waiting')).toContainText(
		'90,00 € aus einem Bitcoin-Verkauf'
	);
	page.once('dialog', (dialog) => dialog.accept());
	await box.getByTestId('payout-request').click();
	await expect(box.getByTestId('payout-limit')).toContainText('Tageslimit');
	expect(payout.withdrawals()).toHaveLength(2);

	// The emergency brake: said, and nothing to press.
	payout.stop();
	await box.getByTestId('payout-check').click();
	await expect(box.getByTestId('payout-stopped')).toContainText('angehalten');
	await expect(box.getByTestId('payout-request')).toBeDisabled();
	payout.stop(false);
	await box.getByTestId('payout-check').click();
	await expect(box.getByTestId('payout-request')).toBeEnabled();

	// A service that is away. A request without an answer may still have
	// arrived, so the page does not claim either; nothing counts as known.
	payout.down();
	page.once('dialog', (dialog) => dialog.accept());
	await box.getByTestId('payout-request').click();
	await expect(box.getByTestId('payout-request-error')).toContainText('hat nicht geantwortet');
	await expect(box.getByTestId('payout-waiting')).toHaveCount(0);
	await expect(box.getByTestId('payout-request')).toHaveCount(0);
	await box.getByTestId('payout-check').click();
	await expect(box.getByTestId('payout-request-error')).toContainText('nicht erreichbar');
	payout.up();
	expect(payout.withdrawals()).toHaveLength(2);
});
