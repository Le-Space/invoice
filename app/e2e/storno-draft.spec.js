// "Stornieren" opens the new draft only once the books have it. Until then the
// page showed the invoice just cancelled as if it were the draft, and what
// somebody changed in it was gone when the draft came.
import { test, expect } from '@playwright/test';
import { addVirtualAuthenticator } from './webauthn.js';

test('a Storno opens as its own draft, and keeps what is changed in it at once', async ({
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
	await page.getByTestId('save-settings').click();
	await expect(page.getByRole('status')).toContainText('Gespeichert');

	await page.getByRole('link', { name: 'Rechnungen', exact: true }).click();
	await page.getByTestId('new-invoice').click();
	await page.getByTestId('customer-name').fill('Beispiel Kunde GmbH');
	await page.getByTestId('customer-address').fill('Kundenweg 7\n54321 Beispielstadt');
	await page.getByTestId('line-description').fill('Beratung');
	await page.getByTestId('line-price').fill('950');
	page.once('dialog', (dialog) => dialog.accept());
	await page.getByTestId('issue').click();
	await expect(page.getByTestId('issued-invoice')).toBeVisible();
	const issuedAt = page.url();

	// A slow computer: the pages hear of a change in the books (session.svelte.js
	// waits 50 ms) three seconds late.
	await page.evaluate(() => {
		const real = window.setTimeout;
		window.setTimeout = /** @type {any} */ (
			(/** @type {any} */ run, /** @type {number} */ ms, /** @type {any[]} */ ...rest) =>
				real(run, ms === 50 ? 3000 : ms, ...rest)
		);
	});
	await page.getByTestId('cancel-invoice').click();
	await expect(page).not.toHaveURL(issuedAt);
	await page.getByTestId('e-invoice').selectOption('xrechnung');
	// The Storno, not the invoice it takes back.
	expect(await page.getByTestId('line-quantity').inputValue()).toBe('-1');
	await expect(page.getByTestId('customer-buyer-reference')).toBeVisible();
	await page.waitForTimeout(4000);
	await expect(page.getByTestId('e-invoice')).toHaveValue('xrechnung');
});
