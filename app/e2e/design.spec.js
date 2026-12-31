// The look of an invoice, its numbers and its format, set once and used by the
// next draft: the classic layout with a logo, a number range that goes on from
// another program's, and ZUGFeRD to start with. Everything is made up.
import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { readFacturXml } from '@le-space/invoice/facturx';
import { addVirtualAuthenticator } from './webauthn.js';
import { unfold } from './fold.js';

const YEAR = new Date().getFullYear();

/** A logo: an SVG, which the app has to turn into a PNG. */
const LOGO = {
	name: 'logo.svg',
	mimeType: 'image/svg+xml',
	buffer: Buffer.from(
		'<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="300"><circle cx="150" cy="150" r="120" fill="#2c7d58"/></svg>'
	)
};

test('the classic layout with a logo, a number range that goes on, and ZUGFeRD', async ({
	page
}) => {
	await addVirtualAuthenticator(page);
	await page.goto('/');
	await page.getByTestId('passkey-label').fill('E2E');
	await page.getByRole('button', { name: 'Passkey anlegen' }).click();
	await expect(page.getByTestId('empty')).toBeVisible();

	await page.getByRole('link', { name: 'Einstellungen' }).click();
	await page.getByTestId('issuer-name').fill('Wolkenfabrik Hosting GmbH');
	await page.getByTestId('issuer-address').fill('Musterstraße 1\n12345 Musterstadt');
	await page.getByLabel('USt-IdNr.').fill('DE123456789');
	await page.getByLabel('IBAN').fill('DE79 0000 0000 1234 5678 90');
	await unfold(page, 'xrechnung');
	await page.getByTestId('issuer-postcode').focus();
	await expect(page.getByTestId('issuer-country')).toHaveValue('DE');

	// The numbers: the passkey's own to start with, then on from 2026-006.
	const next = page.getByTestId('next-number');
	const numbers = page.getByTestId('number-preview');
	await expect(next).toHaveValue(new RegExp(`^${YEAR}-\\d{5}-001$`));
	await expect(page.getByTestId('series-default')).toHaveCount(0);
	await next.fill(`${YEAR}-`);
	await expect(page.getByTestId('next-number-problem')).toBeVisible();
	await next.fill(`${YEAR}-006`);
	await expect(page.getByTestId('next-number-problem')).toHaveCount(0);
	await expect(numbers).toContainText(`${YEAR}-006, ${YEAR}-007, ${YEAR}-008`);
	await expect(numbers).toContainText(`${YEAR + 1}-001`);
	await expect(page.getByTestId('series')).toHaveValue('{YYYY}-{NNN}');
	await expect(page.getByTestId('series-shared')).toBeVisible();
	// A pattern whose numbers would repeat is said, and not kept.
	await page.getByTestId('series').fill('{NNN}');
	await expect(page.getByTestId('series-problem')).toBeVisible();
	await expect(next).toHaveValue(`${YEAR}-006`);
	await next.fill(`${YEAR}-006`);

	// The look: every change shows in the example before anything is saved.
	await page.getByTestId('sample-toggle').click();
	const sample = page.getByTestId('sample');
	await expect(sample.getByTestId('invoice-preview')).not.toHaveAttribute('data-layout', 'classic');
	await page.getByTestId('layout-classic').check();
	await expect(sample.getByTestId('invoice-preview')).toHaveAttribute('data-layout', 'classic');
	await expect(sample.getByTestId('preview-header')).toContainText('USt.-IdNr.: DE123456789');
	await expect(sample.getByTestId('preview-number')).toHaveText(`${YEAR}-006`);
	await expect(sample.getByTestId('preview-logo')).toHaveCount(0);
	await page.getByTestId('logo-choose').setInputFiles({
		name: 'logo.png',
		mimeType: 'image/png',
		buffer: Buffer.from('not an image')
	});
	await expect(page.getByTestId('logo-failed')).toBeVisible();
	await page.getByTestId('logo-choose').setInputFiles(LOGO);
	await expect(page.getByTestId('logo-failed')).toHaveCount(0);
	const logo = sample.getByTestId('preview-logo');
	await expect(logo).toHaveAttribute('src', /^data:image\/png;base64,/);
	// Kept small: 1200 pixels wide become 600.
	expect(await logo.evaluate((img) => /** @type {HTMLImageElement} */ (img).naturalWidth)).toBe(
		600
	);
	const [example] = await Promise.all([
		page.waitForEvent('download'),
		page.getByTestId('sample-pdf').click()
	]);
	expect((await readFile(await example.path())).subarray(0, 5).toString()).toBe('%PDF-');

	// The words: a payment block of one's own, in the example at once.
	await page
		.getByTestId('template-editor')
		.fill('## Zahlung\n\nBitte **{{betrag}}** bis {{faellig}} überweisen. Vielen Dank!');
	await expect(page.getByTestId('template-payment')).toContainText('Vielen Dank!');
	await expect(page.getByTestId('template-warnings')).toHaveCount(0);
	await expect(sample.getByTestId('preview-payment')).toContainText('Vielen Dank!');
	await page.getByTestId('layout-letter').check();
	await expect(page.getByTestId('template-warnings')).toContainText('Klassisch');
	await page.getByTestId('layout-classic').check();

	await page.getByTestId('default-format').selectOption('zugferd');
	await page.getByTestId('save-settings').click();
	await expect(page.getByRole('status')).toContainText('Gespeichert');

	// The settings are read back as they were kept.
	await page.reload();
	await page.getByRole('button', { name: 'Mit gespeichertem Passkey entsperren' }).click();
	await page.getByRole('link', { name: 'Einstellungen' }).click();
	await expect(page.getByTestId('next-number')).toHaveValue(`${YEAR}-006`);
	await expect(page.getByTestId('layout-classic')).toBeChecked();
	await expect(page.getByTestId('logo')).toBeVisible();

	// A draft starts with all of it.
	await page.getByRole('link', { name: 'Rechnungen', exact: true }).click();
	await page.getByTestId('new-invoice').click();
	await expect(page.getByTestId('draft-editor')).toBeVisible();
	await expect(page.getByTestId('e-invoice')).toHaveValue('zugferd');
	await page.getByTestId('customer-name').fill('Beispiel Kunde GmbH');
	await page.getByTestId('customer-address').fill('Kundenweg 7\n54321 Beispielstadt');
	await page.getByTestId('customer-address').blur();
	await expect(page.getByTestId('customer-postcode')).toHaveValue('54321');
	const text = page.getByTestId('line-description');
	await text.pressSequentially('Wartung\nServerraum Musterstadt\n- Updates eingespielt');
	await expect(text).toHaveValue('Wartung\nServerraum Musterstadt\n- Updates eingespielt');
	await page.getByTestId('line-price').fill('100');
	const day = `${YEAR}-03-05`;
	await page.getByTestId('delivery-date').fill(day);
	await page.getByTestId('delivery-from').fill(`${YEAR}-03-09`);
	await expect(
		page.getByTestId('problems').locator('[data-code="invoice.problem.deliveryFrom"]')
	).toBeVisible();
	await page.getByTestId('delivery-from').fill(`${YEAR}-03-02`);
	await expect(page.getByTestId('problems')).toHaveCount(0);

	page.once('dialog', (dialog) => dialog.accept());
	await page.getByTestId('issue').click();
	await expect(page.getByTestId('issued-invoice')).toBeVisible();
	await expect(page.getByTestId('issued-invoice')).toContainText(`${YEAR}-006`);
	const [download] = await Promise.all([
		page.waitForEvent('download'),
		page.getByTestId('download-pdf').click()
	]);
	const xml = String(await readFacturXml(await readFile(await download.path())));
	expect(xml).toContain(`<ram:ID>${YEAR}-006</ram:ID>`);
	expect(xml).toContain('Updates eingespielt');
	expect(xml).toContain(`Leistungszeitraum: 02.03.${YEAR} bis 05.03.${YEAR}`);

	// The next number follows, and the one given out cannot be chosen again.
	await page.getByRole('link', { name: 'Einstellungen' }).click();
	await expect(page.getByTestId('next-number')).toHaveValue(`${YEAR}-007`);
	await page.getByTestId('next-number').fill(`${YEAR}-006`);
	await expect(page.getByTestId('next-number-problem')).toContainText('schon vergeben');
});
