// The customer's number in the draft (src/core/customer-numbers.js): the first
// is typed, the invoice prints it, the next customer is offered the next free
// one, the same customer has theirs again, and it never goes to another.
// Made-up data. That a card brings a number is in contacts.spec.js.
import { test, expect } from '@playwright/test';
import { addVirtualAuthenticator } from './webauthn.js';

test('a customer keeps their number, and a new one is offered the next', async ({ page }) => {
	await addVirtualAuthenticator(page);
	await page.goto('/');
	await page.getByTestId('passkey-label').fill('E2E');
	await page.getByRole('button', { name: 'Passkey anlegen' }).click();
	await expect(page.getByTestId('empty')).toBeVisible();

	await page.getByRole('link', { name: 'Einstellungen' }).click();
	await page.getByTestId('issuer-name').fill('Wolkenfabrik Hosting GmbH');
	await page.getByTestId('issuer-address').fill('Musterstraße 1\n12345 Musterstadt');
	await page.getByTestId('save-settings').click();
	await expect(page.getByRole('status')).toContainText('Gespeichert');

	const name = page.getByTestId('customer-name');
	const address = page.getByTestId('customer-address');
	const number = page.getByTestId('customer-number');
	const hint = page.getByTestId('customer-number-hint');
	const take = page.getByTestId('customer-number-take');
	const toList = () => page.getByRole('link', { name: 'Rechnungen', exact: true }).click();
	const newDraft = async () => {
		await toList();
		await page.getByTestId('new-invoice').click();
		await expect(page.getByTestId('draft-editor')).toBeVisible();
	};

	// No number yet: the first is the person's to choose, and none is needed.
	await newDraft();
	await expect(hint).toContainText('Trag eine erste ein');
	await name.fill('Beispiel Kunde GmbH');
	await address.fill('Kundenweg 7\n54321 Beispielstadt');
	await page.getByTestId('line-description').fill('Beratung');
	await page.getByTestId('line-price').fill('950');
	await expect(page.getByTestId('problems')).toHaveCount(0);
	await number.fill(' 10001 ');
	await number.blur();
	await expect(number).toHaveValue('10001');
	page.once('dialog', (dialog) => dialog.accept());
	await page.getByTestId('issue').click();
	const issued = page.getByTestId('issued-view');
	await expect(issued).toContainText('Kundennr.');
	await expect(issued).toContainText('10001');

	// A new customer: the next free number is offered, and set only on a click.
	await newDraft();
	await expect(take).toHaveCount(0);
	await name.fill('Muster & Co. KG');
	await address.fill('Beispielallee 5\n12345 Musterstadt');
	await expect(take).toHaveText('10002 übernehmen');
	await expect(number).toHaveValue('');
	// One that is taken is said to be, with the free one still at hand.
	await number.fill('10001');
	await expect(page.getByTestId('customer-number-taken')).toHaveText(
		'Die Nummer 10001 hat schon Beispiel Kunde GmbH.'
	);
	await take.click();
	await expect(number).toHaveValue('10002');
	await expect(page.getByTestId('customer-number-taken')).toHaveCount(0);
	// Chosen, it stays while the name is still being corrected.
	await name.fill('Muster & Compagnie KG');
	await name.blur();
	await expect(number).toHaveValue('10002');
	await page.getByRole('button', { name: 'Speichern' }).click();

	// The first customer again: likely by the name, sure with the address.
	await newDraft();
	await name.fill('beispiel kunde GmbH');
	await name.blur();
	await expect(number).toHaveValue('');
	await expect(hint).toContainText(/Beispiel Kunde GmbH hat auf Rechnung \S+ die Nummer 10001\./);
	await address.fill('Kundenweg 7, 54321 Beispielstadt');
	await address.blur();
	await expect(number).toHaveValue('10001');
	await expect(hint).toContainText(/Diese Nummer hat der Kunde schon auf Rechnung \S+\./);
	// Another customer in the same draft does not take it along; the saved draft counts.
	await name.fill('Erika Mustermann');
	await name.blur();
	await expect(number).toHaveValue('');
	await expect(take).toHaveText('10003 übernehmen');

	// A Storno goes to the customer it takes back, number and all.
	await toList();
	await page
		.getByTestId('invoice-row')
		.filter({ hasText: 'Beispiel Kunde GmbH' })
		.getByRole('link')
		.click();
	await page.getByTestId('cancel-invoice').click();
	await expect(page.getByTestId('draft-editor')).toBeVisible();
	await expect(number).toHaveValue('10001');
	await expect(hint).toBeEmpty();
});
