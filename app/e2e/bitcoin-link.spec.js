// "Auch in Bitcoin zahlbar" (Le-Space/invoice#88), against a fake payout
// service (fake-payout.js) that checks signatures as the real one does: a
// euro invoice is registered when it is issued, its link is frozen into it and
// printed with a code of its own, a Storno closes its page, and a service that
// cannot be reached costs an invoice its link and nothing else. Every name,
// address, number and amount is made up.
import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';

import { startFakePayout } from './fake-payout.js';
import { addVirtualAuthenticator } from './webauthn.js';
import { unfold } from './fold.js';

/** The app's origin, as playwright.config.js serves it: the fake allows it, as the real one allows rechnung.le-space.de. */
const APP = `http://localhost:${Number(process.env.E2E_PORT || 4491)}`;

/** @type {Awaited<ReturnType<typeof startFakePayout>>} */ let payout;

test.beforeAll(async () => {
	payout = await startFakePayout({ corsOrigins: [APP] });
});
test.afterAll(async () => {
	await payout?.close();
});

/** The URIs the PDF's first page links to. @param {string} path */
async function linksOf(path) {
	const { PDFDocument, PDFDict, PDFName, PDFString } = await import('pdf-lib');
	const pdf = await PDFDocument.load(await readFile(path));
	const annots = pdf.getPages()[0].node.Annots();
	return (annots?.asArray() ?? []).map((ref) => {
		const annot = /** @type {any} */ (pdf.context.lookup(ref, PDFDict));
		const action = annot.lookup(PDFName.of('A'), PDFDict);
		return /** @type {any} */ (action.lookup(PDFName.of('URI'), PDFString)).decodeText();
	});
}

/**
 * A euro draft for a customer, ready to issue.
 *
 * @param {import('@playwright/test').Page} page
 * @param {string} customer
 */
async function euroDraft(page, customer) {
	await page.getByRole('link', { name: 'Rechnungen', exact: true }).click();
	await page.getByTestId('new-invoice').click();
	await expect(page.getByTestId('draft-editor')).toBeVisible();
	await expect(page.getByTestId('currency')).toHaveValue('EUR');
	await page.getByTestId('customer-name').fill(customer);
	await page.getByTestId('customer-address').fill('Beispielweg 2\n54321 Beispielstadt');
	await page.getByTestId('line-description').fill('Serverbetrieb');
	await page.getByTestId('line-price').fill('100');
	await expect(page.getByTestId('problems')).toHaveCount(0);
}

/** @param {import('@playwright/test').Page} page */
async function issue(page) {
	page.once('dialog', (dialog) => dialog.accept());
	await page.getByTestId('issue').click();
	await expect(page.getByTestId('issued-invoice')).toBeVisible();
	const heading = /** @type {string} */ (await page.getByRole('heading').first().textContent());
	return /** @type {string} */ (/\d{4}-\d{5}-\d{3}/.exec(heading)?.[0]);
}

/** @param {import('@playwright/test').Page} page */
async function downloadPdf(page) {
	const [download] = await Promise.all([
		page.waitForEvent('download'),
		page.getByTestId('download-pdf').click()
	]);
	return download.path();
}

/**
 * New books whose invoices are payable in Bitcoin, at the fake service.
 *
 * @param {import('@playwright/test').Page} page
 */
async function payableInBitcoin(page) {
	await addVirtualAuthenticator(page);
	await page.goto('/');
	await page.getByTestId('passkey-label').fill('E2E');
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

test('a euro invoice payable in Bitcoin: registered, linked, printed, and closed by its Storno', async ({
	page
}) => {
	test.setTimeout(180_000);
	await addVirtualAuthenticator(page);
	await page.goto('/');
	await page.getByTestId('passkey-label').fill('E2E');
	await page.getByRole('button', { name: 'Passkey anlegen' }).click();
	await expect(page.getByTestId('own-did')).toBeVisible();

	// The issuer with a bank account, for the GiroCode, and the switch on.
	await page.getByRole('link', { name: 'Einstellungen' }).click();
	await page.getByTestId('issuer-name').fill('Wolkenfabrik Hosting UG');
	await page.getByTestId('issuer-address').fill('Musterstraße 1\n12345 Musterstadt');
	await page.getByLabel('IBAN').fill('DE89370400440532013000');
	await unfold(page, 'bitcoin-zahlung');
	const section = page.getByTestId('payout-settings');
	await expect(section.getByTestId('payout-origin')).toHaveValue('https://credits.le-space.de');
	await section.getByTestId('payout-bitcoin').check();
	await section.getByTestId('payout-origin').fill('credits.example.org');
	await expect(section.getByTestId('payout-origin-invalid')).toBeVisible();
	await section.getByTestId('payout-origin').fill(payout.url);
	await expect(section.getByTestId('payout-origin-invalid')).toHaveCount(0);
	// The key the books sign with: what the operator allows.
	await expect(section.getByTestId('payout-address')).toHaveText(/^0x[0-9a-fA-F]{40}$/);
	const address = /** @type {string} */ (
		await section.getByTestId('payout-address').textContent()
	).trim();
	payout.allow(address);
	await page.getByTestId('save-settings').click();
	await expect(page.getByRole('status').first()).toContainText('Gespeichert');

	// The draft's preview says issuing adds the link.
	await euroDraft(page, 'Stromwerk Test AG');
	await page.getByTestId('preview-toggle').click();
	await expect(page.getByTestId('preview-pay-page')).toHaveText(
		'Sie können auch in Bitcoin zahlen:'
	);
	await expect(page.getByTestId('invoice-preview')).toContainText('setzt das Ausstellen ein');

	// Issued: registered with number, amount and due date, and nothing else.
	const number = await issue(page);
	await expect(page.getByTestId('payout-warning')).toHaveCount(0);
	const registered = payout.invoices();
	expect(registered).toHaveLength(1);
	expect(registered[0]).toMatchObject({
		number,
		amountCents: 11900,
		state: 'open',
		issuer: address
	});
	const sent = payout.requests[0].body;
	expect(Object.keys(sent).sort()).toEqual([
		'amountCents',
		'currency',
		'dueDate',
		'number',
		'token'
	]);
	expect(JSON.stringify(sent)).not.toContain('Stromwerk');
	const url = `${payout.url}/zahlen/${registered[0].token}`;
	await expect(page.getByTestId('payment-page')).toHaveAttribute('href', url);

	// The PDF links to the page; the code beside the GiroCode is drawn with it
	// (src/core/pdf.spec.js measures it).
	expect(await linksOf(await downloadPdf(page))).toContain(url);

	// Frozen: after a reload the invoice still carries it.
	await page.reload();
	await page.getByRole('button', { name: 'Mit gespeichertem Passkey entsperren' }).click();
	await expect(page.getByTestId('payment-page')).toHaveAttribute('href', url);

	// The Storno closes the page, without a word.
	await page.getByTestId('cancel-invoice').click();
	await expect(page.getByTestId('draft-editor')).toBeVisible();
	await page.getByTestId('preview-toggle').click();
	await expect(page.getByTestId('preview-pay-page')).toHaveCount(0);
	await issue(page);
	await expect(page.getByTestId('payout-warning')).toHaveCount(0);
	await expect(page.getByTestId('payment-page')).toHaveCount(0);
	await expect.poll(() => payout.invoices()[0].state).toBe('cancelled');
	expect(payout.invoices()).toHaveLength(1);
});

test('a payout service that cannot be reached: issued without the link, with a warning', async ({
	page
}) => {
	test.setTimeout(180_000);
	await payableInBitcoin(page);

	const before = payout.invoices().length;
	payout.down();
	try {
		await euroDraft(page, 'Erster Kunde AG');
		await issue(page);
		const warning = page.getByTestId('payout-warning');
		await expect(warning).toHaveAttribute('data-code', 'UNREACHABLE');
		await expect(warning).toContainText('Ohne Bitcoin-Link ausgestellt');
		await expect(warning).toContainText('Die Überweisung funktioniert wie immer.');
		await expect(page.getByTestId('payment-page')).toHaveCount(0);
		expect(await linksOf(await downloadPdf(page))).toEqual([]);
	} finally {
		payout.up();
	}
	expect(payout.invoices()).toHaveLength(before);
});

test('a paid payment page: the invoice says so, with its transaction, also after a Storno', async ({
	page
}) => {
	test.setTimeout(180_000);
	await payableInBitcoin(page);
	await euroDraft(page, 'Zweiter Kunde AG');
	const number = await issue(page);
	const { token } = /** @type {any} */ (payout.invoices().find((i) => i.number === number));
	const state = page.getByTestId('payment-page-state');
	await expect(state).toHaveText('Hier ist noch nichts eingegangen.');

	// On its way: shown when asked, and not called paid.
	const txid = 'cd'.repeat(32);
	const explorer = `https://mempool.space/tx/${txid}`;
	payout.see(token, { txid, sats: 150_000 });
	await page.getByTestId('payment-page-ask').click();
	await expect(state).toContainText('noch nicht bestätigt');
	await expect(state.getByTestId('payment-transaction')).toHaveAttribute('href', explorer);
	await expect(page.getByTestId('payment-status')).toHaveAttribute('data-status', 'open');

	// Paid while the app is closed: the list says so once the books are open.
	payout.pay(token);
	await page.goto('/');
	await page.getByRole('button', { name: 'Mit gespeichertem Passkey entsperren' }).click();
	const row = page.getByTestId('invoice-row').filter({ hasText: number });
	await expect(row.getByTestId('payment-status')).toHaveText(/^bezahlt am \S+ in Bitcoin$/);

	await row.getByRole('link', { name: number }).click();
	await expect(state).toContainText(/Bezahlt am \d\d\.\d\d\.\d{4}\./);
	await expect(page.getByTestId('payment')).toHaveCount(1);
	await expect(page.getByTestId('payment')).toContainText('119,00');
	await expect(page.getByTestId('payments').getByTestId('payment-transaction')).toHaveAttribute(
		'href',
		explorer
	);
	await expect(page.getByTestId('open-sum')).toContainText('0,00');
	await expect(page.getByTestId('payment-page-ask')).toHaveCount(0);

	// Cancelled after it was paid: nothing left to close, and what comes next.
	await page.getByTestId('cancel-invoice').click();
	await expect(page.getByTestId('draft-editor')).toBeVisible();
	await issue(page);
	await expect(page.getByTestId('payout-warning')).toHaveAttribute('data-code', 'PAID');
	await page.getByRole('link', { name: 'Rechnungen', exact: true }).click();
	await row.first().getByRole('link', { name: number }).click();
	await expect(page.getByTestId('cancelled-by')).toBeVisible();
	await expect(state).toContainText('Erstattung geht in Euro');
	await expect(page.getByTestId('payment-page-close')).toHaveCount(0);
});

test('a payment page paid in USDC: the invoice says so, and links the transaction on Base', async ({
	page
}) => {
	test.setTimeout(180_000);
	await payableInBitcoin(page);
	await euroDraft(page, 'Dritter Kunde AG');
	const number = await issue(page);
	const { token } = /** @type {any} */ (payout.invoices().find((i) => i.number === number));
	const state = page.getByTestId('payment-page-state');
	await expect(state).toHaveText('Hier ist noch nichts eingegangen.');

	// Sent off, and not seen on the chain yet: no transaction to link, and not called paid.
	payout.usdc(token);
	await page.getByTestId('payment-page-ask').click();
	await expect(state).toContainText('noch nicht bestätigt');
	await expect(state.getByTestId('payment-transaction')).toHaveCount(0);
	await expect(page.getByTestId('payment-status')).toHaveAttribute('data-status', 'open');

	const txid = `0x${'cd'.repeat(32)}`;
	payout.usdc(token, { txid });
	await page.getByTestId('payment-page-ask').click();
	await expect(state).toContainText(/Bezahlt am \d\d\.\d\d\.\d{4}\./);
	const payment = page.getByTestId('payment');
	await expect(payment).toHaveCount(1);
	await expect(payment).toContainText('119,00');
	await expect(payment).toContainText('in USDC, bestätigt vom Auszahlungsdienst');
	await expect(payment.getByTestId('payment-transaction')).toHaveAttribute(
		'href',
		`https://basescan.org/tx/${txid}`
	);

	await page.getByRole('link', { name: 'Rechnungen', exact: true }).click();
	const row = page.getByTestId('invoice-row').filter({ hasText: number });
	await expect(row.getByTestId('payment-status')).toHaveText(/^bezahlt am \S+ in USDC$/);
});
