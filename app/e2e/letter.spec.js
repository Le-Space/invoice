// The letter and the preview: a template written in the settings shows how it
// reads before anything is issued, a draft shows the whole invoice as issuing
// it would, and its PDF says on its face that it is a draft.
import { test, expect } from '@playwright/test';
import { addVirtualAuthenticator } from './webauthn.js';
import { unfold } from './fold.js';

test('a letter written in the settings, seen in the preview of a draft and its PDF', async ({
	page
}) => {
	await addVirtualAuthenticator(page);
	await page.goto('/');
	await page.getByTestId('passkey-label').fill('E2E');
	await page.getByRole('button', { name: 'Passkey anlegen' }).click();
	await expect(page.getByTestId('empty')).toBeVisible();

	// Made-up issuer.
	await page.getByRole('link', { name: 'Einstellungen' }).click();
	await page.getByTestId('issuer-name').fill('Wolkenfabrik Hosting UG');
	await page.getByTestId('issuer-address').fill('Musterstraße 1\n12345 Musterstadt');

	// No letter yet: the preview says the invoice starts with its lines.
	const editor = page.getByTestId('template-editor');
	const preview = page.getByTestId('template-preview');
	await expect(editor).toHaveValue('');
	await expect(preview).toContainText('Noch kein Anschreiben');

	// The suggestion signs with the managing director, who is not filled in yet.
	await page.getByTestId('template-reset').click();
	await expect(preview).toContainText('vielen Dank für Ihren Auftrag');
	await expect(page.getByTestId('template-warnings')).toContainText('aussteller.geschaeftsfuehrer');
	await unfold(page, 'handelsregister');
	await page.getByTestId('issuer-managing-director').fill('Erika Mustermann');
	await expect(preview).toContainText('Erika Mustermann');
	await expect(page.getByTestId('template-warnings')).toHaveCount(0);

	// A typo in a placeholder, and the customer's name from the example invoice.
	await editor.fill(
		'## Anschreiben\n\nGuten Tag {{kunde.name}},\n\nhier ist **{{kunde.nmae}}**.\n\n## Schluss\n\nViele Grüße\n{{aussteller.name}}'
	);
	await expect(preview).toContainText('Guten Tag Beispielkunde GmbH,');
	await expect(page.getByTestId('template-warnings')).toContainText('kunde.nmae');
	await editor.fill(
		'## Anschreiben\n\nGuten Tag {{kunde.name}},\n\nanbei die Rechnung {{nummer}}.\n\n## Schluss\n\nViele Grüße\n{{aussteller.name}}'
	);
	await expect(page.getByTestId('template-warnings')).toHaveCount(0);
	await expect(preview).toContainText('Viele Grüße');
	await page.getByTestId('save-settings').click();
	await expect(page.getByRole('status')).toContainText('Gespeichert');

	// A draft, previewed: the letter with the customer's name, no number yet.
	await page.getByRole('link', { name: 'Rechnungen', exact: true }).click();
	await page.getByTestId('new-invoice').click();
	await expect(page.getByTestId('draft-editor')).toBeVisible();
	await page.getByTestId('customer-name').fill('Stromwerk Test AG');
	await page.getByTestId('customer-address').fill('Beispielweg 2\n54321 Beispielstadt');
	await page.getByTestId('line-description').fill('Serverbetrieb');
	await page.getByTestId('line-price').fill('100');

	await expect(page.getByTestId('invoice-preview')).toHaveCount(0);
	await page.getByTestId('preview-toggle').click();
	const invoice = page.getByTestId('invoice-preview');
	await expect(invoice).toBeVisible();
	await expect(page.getByTestId('preview-draft-mark')).toHaveText(
		'Entwurf – keine gültige Rechnung'
	);
	await expect(page.getByTestId('preview-intro')).toContainText('Guten Tag Stromwerk Test AG,');
	// The number comes with issuing; until then its placeholder stays as written.
	await expect(page.getByTestId('preview-intro')).toContainText('{{nummer}}');
	await expect(page.getByTestId('preview-closing')).toContainText('Wolkenfabrik Hosting UG');
	await expect(invoice).toContainText('Serverbetrieb');
	// 100 € + 19 % = 119 €
	await expect(page.getByTestId('preview-due')).toContainText('119,00');

	// The preview follows what is typed.
	await page.getByTestId('line-price').fill('200');
	await expect(page.getByTestId('preview-due')).toContainText('238,00');

	const [download] = await Promise.all([
		page.waitForEvent('download'),
		page.getByTestId('preview-pdf').click()
	]);
	expect(download.suggestedFilename()).toBe('Rechnung-Entwurf.pdf');
	const { readFile } = await import('node:fs/promises');
	const bytes = await readFile(/** @type {string} */ (await download.path()));
	expect(bytes.subarray(0, 5).toString()).toBe('%PDF-');

	// Nothing of it was issued.
	await expect(page.getByTestId('issue')).toBeEnabled();
	await expect(page.getByTestId('issued-invoice')).toHaveCount(0);
});
