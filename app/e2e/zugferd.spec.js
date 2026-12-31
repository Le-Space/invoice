// An invoice that goes out as ZUGFeRD / Factur-X: checked by EN 16931, by the
// rules of the XRechnung for a public body, and one PDF to download with the XML inside it. veraPDF and KoSIT
// check the file itself in CI (scripts/zugferd.sh); this checks the way to it.
import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { readFacturXml } from '@le-space/invoice/facturx';
import { addVirtualAuthenticator } from './webauthn.js';
import { unfold } from './fold.js';

test('a ZUGFeRD invoice: one PDF with the XML inside, and the Storno keeps the format', async ({
	page
}) => {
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
	await expect(page.getByTestId('issuer-country')).toHaveValue('DE');
	// Typed in one line after all: the XML names the street all the same.
	await page.getByTestId('issuer-address').fill('Musterstraße 1, 12345 Musterstadt, Deutschland');
	await page.getByTestId('issuer-contact').fill('Erika Mustermann');
	await page.getByLabel('USt-IdNr.').fill('DE123456789');
	await page.getByLabel('E-Mail').fill('rechnung@example.com');
	await page.getByLabel('Telefon').fill('+49 30 1234567');
	await page.getByLabel('IBAN').fill('DE79 0000 0000 1234 5678 90');
	await page.getByTestId('save-settings').click();
	await expect(page.getByRole('status')).toContainText('Gespeichert');

	// A draft for a customer who gets ZUGFeRD: a company needs no buyer reference.
	await page.getByRole('link', { name: 'Rechnungen', exact: true }).click();
	await page.getByTestId('new-invoice').click();
	await expect(page.getByTestId('draft-editor')).toBeVisible();
	await page.getByTestId('customer-name').fill('Beispiel Kunde GmbH');
	await page.getByTestId('customer-address').fill('Kundenweg 7\n54321 Beispielstadt');
	await page.getByTestId('line-description').fill('Beratung');
	await page.getByTestId('line-price').fill('950');
	await page.getByTestId('e-invoice').selectOption('zugferd');
	await expect(page.getByTestId('customer-postcode')).toHaveValue('54321');
	const problems = page.getByTestId('problems');
	await expect(problems).toHaveCount(0);
	await expect(page.getByTestId('e-invoice-hint')).toContainText('freiwillig');
	// A public body's Leitweg-ID brings the rules of the XRechnung.
	await page.getByTestId('customer-buyer-reference').fill('04011000-12345-67');
	await expect(problems.locator('[data-code="invoice.problem.xr.customerEmail"]')).toBeVisible();
	await expect(page.getByTestId('issue')).toBeDisabled();
	await page.getByTestId('customer-buyer-reference').fill('Bestellung 4711');
	await page.getByTestId('customer-email').fill('buchhaltung@example.org');
	await expect(problems).toHaveCount(0);

	page.once('dialog', (dialog) => dialog.accept());
	await page.getByTestId('issue').click();
	await expect(page.getByTestId('issued-invoice')).toBeVisible();

	// The whole invoice is there to read, without a download.
	const view = page.getByTestId('issued-view').getByTestId('invoice-preview');
	await expect(view).toContainText(/Rechnung Nr\. \d{4}-\d{5}-001/);
	await expect(view).toContainText('Kundenweg 7');
	await expect(view).toContainText('Beratung');
	await expect(view.getByTestId('preview-due')).toContainText('1.130,50');
	await expect(view.getByTestId('preview-draft-mark')).toHaveCount(0);

	// One file: the XML is inside the PDF, not beside it.
	await expect(page.getByTestId('download-xml')).toHaveCount(0);
	await expect(page.getByTestId('download-pdf')).toHaveText('ZUGFeRD-PDF herunterladen');
	const [download] = await Promise.all([
		page.waitForEvent('download'),
		page.getByTestId('download-pdf').click()
	]);
	expect(download.suggestedFilename()).toMatch(/^Rechnung-\d{4}-\d{5}-001\.pdf$/);
	const xml = await readFacturXml(new Uint8Array(await readFile(await download.path())));
	expect(xml).toContain('<ram:ID>urn:cen.eu:en16931:2017</ram:ID>');
	expect(xml).toContain('<ram:BuyerReference>Bestellung 4711</ram:BuyerReference>');
	// 950,00 € + 19 % = 1.130,50 €
	expect(xml).toContain('<ram:DuePayableAmount>1130.50</ram:DuePayableAmount>');
	expect(xml).toContain('<ram:LineOne>Musterstraße 1</ram:LineOne>');
	expect(xml).toContain('<ram:LineOne>Kundenweg 7</ram:LineOne>');

	// The Storno keeps the customer's format.
	await page.getByTestId('cancel-invoice').click();
	await expect(page.getByTestId('draft-editor')).toBeVisible();
	await expect(page.getByTestId('e-invoice')).toHaveValue('zugferd');
});
