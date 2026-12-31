// An invoice with a payment page (Le-Space/invoice#88) that was paid by bank
// transfer: Belege reports the payment through the relay, or a person marks the
// invoice as paid, and the app has the page closed, so that nobody pays a second
// time. Against the fake payout
// service (fake-payout.js). Every name, address, number and amount is made up.
import { readFile } from 'node:fs/promises';

import { test, expect } from '@playwright/test';
import { createConsumer } from '@le-space/ucep';

import { startFakePayout } from './fake-payout.js';
import { addVirtualAuthenticator } from './webauthn.js';
import { unfold } from './fold.js';
import { relayAddr, startConsumerNode } from './relay.js';

const APP = `http://localhost:${Number(process.env.E2E_PORT || 4491)}`;

/** @type {Awaited<ReturnType<typeof startFakePayout>>} */ let payout;
/** @type {any[]} */ const nodes = [];

test.beforeAll(async () => {
	payout = await startFakePayout({ corsOrigins: [APP] });
});
test.afterAll(async () => {
	await Promise.all(nodes.map((node) => node.stop()));
	await payout?.close();
});

/** New books, payable in Bitcoin at the fake service. @param {import('@playwright/test').Page} page */
async function payableInBitcoin(page) {
	await addVirtualAuthenticator(page);
	await page.goto('/');
	await page.getByRole('button', { name: 'Passkey anlegen' }).click();
	await expect(page.getByTestId('own-did')).toBeVisible();
	await page.getByRole('link', { name: 'Einstellungen' }).click();
	await page.getByTestId('issuer-name').fill('Wolkenfabrik Hosting UG');
	await page.getByTestId('issuer-address').fill('Musterstraße 1\n12345 Musterstadt');
	await page.getByLabel('IBAN').fill('DE89370400440532013000');
	await unfold(page, 'bitcoin-zahlung');
	const section = page.getByTestId('payout-settings');
	await section.getByTestId('payout-bitcoin').check();
	await section.getByTestId('payout-origin').fill(payout.url);
	await expect(section.getByTestId('payout-address')).toHaveText(/^0x[0-9a-fA-F]{40}$/);
	payout.allow(/** @type {string} */ (await section.getByTestId('payout-address').textContent()));
	await page.getByTestId('save-settings').click();
	await expect(page.getByRole('status').first()).toContainText('Gespeichert');
}

/**
 * Belege, paired by invitation: what it calls to report a payment.
 *
 * @param {import('@playwright/test').Page} page
 */
async function pairBelege(page) {
	const relay = await relayAddr();
	await page.getByRole('link', { name: 'Verbindungen' }).click();
	await page.getByTestId('ucep-start').click();
	await expect(page.getByTestId('ucep-online')).toHaveAttribute('data-online', 'true');
	const provider = /** @type {string} */ (
		await page.getByTestId('ucep-peer-id').getAttribute('data-peer-id')
	);
	await page.getByTestId('create-invitation').click();
	const uri = await page.getByTestId('invitation-uri').inputValue();
	const node = await startConsumerNode(relay);
	nodes.push(node);
	const belege = createConsumer({ libp2p: node, label: 'Belege E2E' });
	await belege.start();
	let code = '';
	const paired = belege.pairWithInvitation(uri, {
		onCode: (/** @type {string} */ shown) => (code = shown)
	});
	const asking = page.getByTestId('pending-pairing').filter({ hasText: 'Belege E2E' });
	await expect(asking).toBeVisible();
	await expect.poll(() => code).toMatch(/^\d{6}$/);
	await asking.getByTestId('pairing-code').fill(code);
	await asking.getByTestId('approve-pairing').click();
	await paired;
	/** @param {string} number @param {string} id @param {string | null} value null: taken back */
	return async (number, id, value) => {
		const { invoices } = await belege.call(provider, 'invoice', 'list-issued', {});
		const invoice = invoices.find((/** @type {any} */ i) => i.number === number);
		return belege.call(provider, 'invoice', 'record-payment', {
			documentId: invoice.documentId,
			paidOn: value === null ? null : invoice.issuedOn,
			...(value === null ? {} : { amount: { value, currency: 'EUR' } }),
			reference: { system: 'belege', id }
		});
	};
}

/** A euro invoice over 119,00 €, issued. @param {import('@playwright/test').Page} page @param {string} customer */
async function issueInvoice(page, customer) {
	await page.getByRole('link', { name: 'Rechnungen', exact: true }).click();
	await page.getByTestId('new-invoice').click();
	await page.getByTestId('customer-name').fill(customer);
	await page.getByTestId('customer-address').fill('Beispielweg 2\n54321 Beispielstadt');
	await page.getByTestId('line-description').fill('Serverbetrieb');
	await page.getByTestId('line-price').fill('100');
	await expect(page.getByTestId('problems')).toHaveCount(0);
	page.once('dialog', (dialog) => dialog.accept());
	await page.getByTestId('issue').click();
	await expect(page.getByTestId('payment-page')).toBeVisible();
	const heading = /** @type {string} */ (await page.getByRole('heading').first().textContent());
	const number = /** @type {string} */ (/\d{4}-\d{5}-\d{3}/.exec(heading)?.[0]);
	const atService = () =>
		/** @type {any} */ (payout.invoices().find((invoice) => invoice.number === number));
	const told = () =>
		payout.requests
			.filter((r) => r.path.includes(atService().token))
			.map((r) => r.path.split('/').at(-1));
	return { number, atService, told };
}

test('an invoice paid by bank transfer: its payment page closes, and opens again when the payment is taken back', async ({
	page
}) => {
	test.setTimeout(240_000);
	await payableInBitcoin(page);
	const report = await pairBelege(page);
	const { number, atService, told } = await issueInvoice(page, 'Stromwerk Test AG');
	const badge = page.getByTestId('payment-status');
	const state = page.getByTestId('payment-page-state');
	const settle = page.getByTestId('payment-page-settle');
	const row = page.getByTestId('invoice-row').filter({ hasText: number });
	await expect(state).toHaveText('Hier ist noch nichts eingegangen.');

	// A part of it closes nothing.
	expect(await report(number, 'A', '50.00')).toMatchObject({ state: 'partially-paid' });
	await expect(badge).toHaveAttribute('data-status', 'partially-paid');
	await expect(page.getByTestId('payment-page-ask')).toBeVisible();

	// The rest, while the service is away: recorded all the same, and the
	// invoice and the list say that the page is still open.
	payout.down();
	expect(await report(number, 'B', '69.00')).toMatchObject({ state: 'paid' });
	await expect(badge).toHaveAttribute('data-status', 'paid');
	await expect(state).toContainText('ihre Bezahlseite ist noch offen');
	await expect(state).toContainText('war nicht erreichbar');
	await page.getByRole('link', { name: 'Rechnungen', exact: true }).click();
	await expect(row.getByTestId('payment-page-still-open')).toBeVisible();
	await row.getByRole('link', { name: number }).click();
	payout.up();
	expect(told()).toEqual([]);

	// A service from before this: the page stays open, and is not called cancelled.
	payout.outdated();
	await settle.click();
	await expect(state).toContainText('kann das noch nicht');
	expect(atService().state).toBe('open');
	payout.outdated(false);

	await settle.click();
	await expect(state).toContainText('darum ist ihre Bezahlseite geschlossen');
	await expect(settle).toHaveCount(0);
	expect(atService()).toMatchObject({ state: 'cancelled', verdict: 'paid-elsewhere' });
	expect(told()).toEqual(['paid-elsewhere']);

	// Belege takes the payment back: the page opens again, by itself.
	expect(await report(number, 'B', null)).toMatchObject({ state: 'partially-paid' });
	await expect.poll(() => atService().state).toBe('open');
	await expect(state).toHaveText('Hier ist noch nichts eingegangen.');
	// And reports it once more: closed, without a click.
	await report(number, 'B', '69.00');
	await expect(state).toContainText('darum ist ihre Bezahlseite geschlossen');
	expect(told()).toEqual(['paid-elsewhere', 'reopen', 'paid-elsewhere']);

	// The books know it after unlocking, and do not ask the service again.
	await page.goto('/');
	await page.getByRole('button', { name: 'Mit gespeichertem Passkey entsperren' }).click();
	await expect(row.getByTestId('payment-status')).toHaveText(/^bezahlt am \S+$/);
	await row.getByRole('link', { name: number }).click();
	await expect(state).toContainText('darum ist ihre Bezahlseite geschlossen');
	await expect(row.getByTestId('payment-page-still-open')).toHaveCount(0);
	expect(told()).toHaveLength(3);
});

test('bitcoin on their way when the bank transfer is reported: they stay in view', async ({
	page
}) => {
	test.setTimeout(240_000);
	await payableInBitcoin(page);
	const report = await pairBelege(page);
	const { number, atService } = await issueInvoice(page, 'Zweiter Kunde AG');
	const state = page.getByTestId('payment-page-state');
	const txid = 'cd'.repeat(32);
	payout.see(atService().token, { txid, sats: 150_000 });

	await report(number, 'C', '119.00');
	await expect(page.getByTestId('payment-status')).toHaveAttribute('data-status', 'paid');
	await expect(state).toContainText('noch nicht bestätigt');
	await expect(state).toContainText('gilt schon als bezahlt');
	await expect(state.getByTestId('payment-transaction')).toHaveAttribute(
		'href',
		`https://mempool.space/tx/${txid}`
	);
	expect(atService().state).toBe('open');

	// In a block: both reports are there, and the money counts once.
	payout.pay(atService().token);
	await page.getByTestId('payment-page-settle').click();
	await expect(state).toContainText(/Bezahlt am \d\d\.\d\d\.\d{4}\./);
	await expect(page.getByTestId('payment')).toHaveCount(2);
	await expect(page.getByTestId('payments-told-twice')).toBeVisible();
	await expect(page.getByTestId('paid-sum')).toContainText('119,00');

	// Another one, reported while the service is away and the app closed after
	// that: the next unlocking closes its page, without a click.
	const third = await issueInvoice(page, 'Dritter Kunde AG');
	payout.down();
	await report(third.number, 'D', '119.00');
	await expect(state).toContainText('ihre Bezahlseite ist noch offen');
	payout.up();
	await page.goto('/');
	await page.getByRole('button', { name: 'Mit gespeichertem Passkey entsperren' }).click();
	await expect.poll(() => third.atService().verdict).toBe('paid-elsewhere');
	const row = page.getByTestId('invoice-row').filter({ hasText: third.number });
	await expect(row.getByTestId('payment-status')).toHaveAttribute('data-status', 'paid');
	await expect(row.getByTestId('payment-page-still-open')).toHaveCount(0);
	expect(third.told()).toEqual(['paid-elsewhere']);
});

/** The invoice's PDF, as the button downloads it. @param {import('@playwright/test').Page} page */
async function pdfOf(page) {
	const download = page.waitForEvent('download');
	await page.getByTestId('download-pdf').click();
	return readFile(await (await download).path());
}

test('marked as paid by hand: the page closes, Belege adds nothing to it, and taking it back opens the page', async ({
	page
}) => {
	test.setTimeout(240_000);
	await payableInBitcoin(page);
	const report = await pairBelege(page);
	const { number, atService, told } = await issueInvoice(page, 'Vierter Kunde AG');
	const badge = page.getByTestId('payment-status');
	const state = page.getByTestId('payment-page-state');
	const mark = page.getByTestId('mark-paid');
	const day = page.getByTestId('mark-paid-on');
	const entry = page.getByTestId('payment').filter({ hasText: 'von Hand eingetragen' });
	const before = await pdfOf(page);

	// The day is today until another one is chosen, and none that is still to come.
	await mark.click();
	const today = await day.inputValue();
	expect(today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
	await expect(day).toHaveAttribute('max', today);
	await day.fill('2999-01-01');
	await page.getByTestId('mark-paid-save').click();
	await expect(page.getByTestId('mark-paid-form')).toBeVisible();
	await expect(badge).toHaveAttribute('data-status', 'open');

	await day.fill('2026-01-15');
	await page.getByTestId('mark-paid-save').click();
	await expect(badge).toHaveText('bezahlt am 15.01.2026');
	await expect(page.getByTestId('mark-paid-form')).toHaveCount(0);
	await expect(mark).toHaveCount(0);
	await expect(entry).toContainText('119,00');
	await expect(state).toContainText('darum ist ihre Bezahlseite geschlossen');
	expect(atService()).toMatchObject({ state: 'cancelled', verdict: 'paid-elsewhere' });
	expect((await pdfOf(page)).equals(before)).toBe(true);

	// Belege links the same transfer: counted once. Without the entry made by
	// hand the invoice is still paid, and its page stays closed.
	expect(await report(number, 'E', '119.00')).toMatchObject({
		state: 'paid',
		paid: { value: '119.00' }
	});
	await expect(page.getByTestId('payment')).toHaveCount(2);
	await expect(page.getByTestId('payments-told-twice')).toBeVisible();
	await expect(page.getByTestId('paid-sum')).toContainText('119,00');
	await page.getByTestId('mark-paid-undo').click();
	await expect(page.getByTestId('payment')).toHaveCount(1);
	await expect(entry).toHaveCount(0);
	await expect(badge).toHaveAttribute('data-status', 'paid');
	await expect(state).toContainText('darum ist ihre Bezahlseite geschlossen');
	expect(told()).toEqual(['paid-elsewhere']);

	// Belege takes it back too: open, and to be marked again.
	await report(number, 'E', null);
	await expect.poll(() => atService().state).toBe('open');
	await mark.click();
	await page.getByTestId('mark-paid-save').click();
	await expect(state).toContainText('darum ist ihre Bezahlseite geschlossen');
	await page.getByTestId('mark-paid-undo').click();
	await expect(badge).toHaveAttribute('data-status', 'open');
	await expect(state).toHaveText('Hier ist noch nichts eingegangen.');
	expect(told()).toEqual(['paid-elsewhere', 'reopen', 'paid-elsewhere', 'reopen']);

	// Cancelled: neither the invoice nor its Storno has the button.
	await page.getByTestId('cancel-invoice').click();
	page.once('dialog', (dialog) => dialog.accept());
	await page.getByTestId('issue').click();
	await expect(page.getByTestId('issued-invoice')).toBeVisible();
	await expect(page.getByTestId('download-pdf')).toBeVisible();
	await expect(mark).toHaveCount(0);
	await page.getByRole('link', { name: 'Rechnungen', exact: true }).click();
	await page.getByRole('link', { name: number, exact: true }).click();
	await expect(page.getByTestId('issued-invoice')).toContainText('Storniert durch');
	await expect(mark).toHaveCount(0);
});
