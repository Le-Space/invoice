// Sharing an issued invoice: the share sheet gets the PDF and the XRechnung
// under the names the downloads use; where a browser cannot share files, the
// files are downloaded and a mail to the customer's invoice address opened.
// The share sheet and the mail client are stubbed in the page: nothing leaves.
import { test, expect } from '@playwright/test';
import { addVirtualAuthenticator } from './webauthn.js';
import { unfold } from './fold.js';

test('share an XRechnung invoice: share sheet, or download and mail', async ({ page }) => {
	await page.addInitScript(() => {
		const w = /** @type {any} */ (window);
		w.__shared = [];
		w.__mails = [];
		const noShare = sessionStorage.getItem('e2e-no-share') === '1';
		Object.defineProperty(navigator, 'canShare', {
			configurable: true,
			value: (/** @type {any} */ data) => !noShare && Array.isArray(data?.files)
		});
		Object.defineProperty(navigator, 'share', {
			configurable: true,
			value: async (/** @type {any} */ data) => {
				w.__shared.push({
					title: data.title,
					text: data.text,
					files: data.files.map((/** @type {File} */ f) => ({
						name: f.name,
						type: f.type,
						size: f.size
					}))
				});
			}
		});
		// A mailto link is recorded, not followed.
		const click = HTMLAnchorElement.prototype.click;
		HTMLAnchorElement.prototype.click = function () {
			if (this.href.startsWith('mailto:')) w.__mails.push(this.href);
			else click.call(this);
		};
	});
	await addVirtualAuthenticator(page);
	await page.goto('/');
	await page.getByTestId('passkey-label').fill('E2E');
	await page.getByRole('button', { name: 'Passkey anlegen' }).click();
	await expect(page.getByTestId('empty')).toBeVisible();

	// The issuer, made up.
	await page.getByRole('link', { name: 'Einstellungen' }).click();
	await page.getByTestId('issuer-name').fill('Wolkenfabrik Hosting GmbH');
	await page.getByTestId('issuer-address').fill('Musterstraße 1\n12345 Musterstadt');
	await unfold(page, 'xrechnung');
	await page.getByTestId('issuer-postcode').focus();
	await expect(page.getByTestId('issuer-postcode')).toHaveValue('12345');
	await page.getByTestId('issuer-contact').fill('Erika Mustermann');
	await page.getByLabel('USt-IdNr.').fill('DE123456789');
	await page.getByLabel('E-Mail').fill('rechnung@example.com');
	await page.getByLabel('Telefon').fill('+49 30 1234567');
	await page.getByLabel('IBAN').fill('DE79 0000 0000 1234 5678 90');
	await page.getByTestId('save-settings').click();
	await expect(page.getByRole('status')).toContainText('Gespeichert');

	// An invoice for a customer who gets an XRechnung, issued.
	await page.getByRole('link', { name: 'Rechnungen', exact: true }).click();
	await page.getByTestId('new-invoice').click();
	await expect(page.getByTestId('draft-editor')).toBeVisible();
	await page.getByTestId('customer-name').fill('Beispiel Kunde GmbH');
	await page.getByTestId('customer-address').fill('Kundenweg 7\n54321 Beispielstadt');
	await page.getByTestId('line-description').fill('Beratung');
	await page.getByTestId('line-price').fill('950');
	await page.getByTestId('e-invoice').selectOption('xrechnung');
	await page.getByTestId('customer-buyer-reference').fill('Bestellung 4711');
	await page.getByTestId('customer-email').fill('buchhaltung@example.org');
	await expect(page.getByTestId('problems')).toHaveCount(0);
	page.once('dialog', (dialog) => dialog.accept());
	await page.getByTestId('issue').click();
	await expect(page.getByTestId('issued-invoice')).toBeVisible();

	// The share sheet gets both files, under the downloads' names.
	const button = page.getByTestId('share-invoice');
	await expect(button).toHaveText('Teilen');
	await expect(button).toBeEnabled();
	await button.click();
	await expect.poll(() => page.evaluate(() => /** @type {any} */ (window).__shared.length)).toBe(1);
	const [shared] = await page.evaluate(() => /** @type {any} */ (window).__shared);
	expect(shared.title).toMatch(/^Rechnung \d{4}-\d{5}-001$/);
	expect(shared.text).toMatch(/^Rechnung \d{4}-\d{5}-001 von Wolkenfabrik Hosting GmbH$/);
	expect(shared.files.map((/** @type {any} */ f) => f.name)).toEqual([
		expect.stringMatching(/^Rechnung-\d{4}-\d{5}-001\.pdf$/),
		expect.stringMatching(/^Rechnung-\d{4}-\d{5}-001\.xml$/)
	]);
	expect(shared.files.map((/** @type {any} */ f) => f.type)).toEqual([
		'application/pdf',
		'application/xml'
	]);
	expect(shared.files.every((/** @type {any} */ f) => f.size > 0)).toBe(true);
	await expect(page.getByTestId('share-mailed')).toHaveCount(0);

	// A browser that cannot share files: the button mails instead.
	await page.evaluate(() => sessionStorage.setItem('e2e-no-share', '1'));
	const invoiceUrl = page.url();
	await page.reload();
	await page.getByRole('button', { name: 'Mit gespeichertem Passkey entsperren' }).click();
	await expect(page.getByTestId('own-did')).toBeVisible();
	if (page.url() !== invoiceUrl) await page.goto(invoiceUrl);
	await expect(page.getByTestId('issued-invoice')).toBeVisible();
	await expect(button).toHaveText('Per E-Mail senden');
	await expect(button).toBeEnabled();
	const downloads = [];
	page.on('download', (d) => downloads.push(d.suggestedFilename()));
	await button.click();
	await expect(page.getByTestId('share-mailed')).toBeVisible();
	await expect.poll(() => downloads.length).toBe(2);
	expect(downloads).toEqual([
		expect.stringMatching(/^Rechnung-\d{4}-\d{5}-001\.pdf$/),
		expect.stringMatching(/^Rechnung-\d{4}-\d{5}-001\.xml$/)
	]);
	const mails = await page.evaluate(() => /** @type {any} */ (window).__mails);
	expect(mails).toHaveLength(1);
	const mail = new URL(mails[0]);
	expect(mail.pathname).toBe('buchhaltung@example.org');
	expect(mail.searchParams.get('subject')).toMatch(/^Rechnung \d{4}-\d{5}-001$/);
	expect(mail.searchParams.get('body')).toContain('im Anhang');
	expect(await page.evaluate(() => /** @type {any} */ (window).__shared.length)).toBe(0);
});
