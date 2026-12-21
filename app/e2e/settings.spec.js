// The settings page as a whole: four chapters with a jump menu to them and to
// their boxes, and one form whose every field "Speichern" keeps, also across
// a lock. Every name, address and number is made up.
import { test, expect } from '@playwright/test';
import { addVirtualAuthenticator } from './webauthn.js';

/** The form's text fields that have a test id, and what is typed into each. */
const BY_TEST_ID = {
	'issuer-name': 'Wolkenfabrik Hosting GmbH',
	'issuer-address': 'Musterstraße 1\n12345 Musterstadt',
	'issuer-managing-director': 'Erika Mustermann',
	'issuer-contact': 'Max Beispiel',
	'crypto-btc': 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4',
	'crypto-eth': '0x0000000000000000000000000000000000000001',
	'payout-origin': 'https://payout.example.com',
	'template-editor': '## Anschreiben\n\nGuten Tag,\n\nanbei die Rechnung {{nummer}}.'
};

/** Post code, city and country of the XRechnung: read from the address first, then typed over. */
const POSTAL = {
	'issuer-postcode': '54321',
	'issuer-city': 'Beispielstadt',
	'issuer-country': 'AT'
};

/** The ones a label names. */
const BY_LABEL = {
	Steuernummer: '00/000/00000',
	'USt-IdNr.': 'DE000000000',
	'E-Mail': 'rechnung@example.com',
	Telefon: '+49 30 0000000',
	Webseite: 'https://example.com',
	Registergericht: 'Amtsgericht Musterstadt',
	Registernummer: 'HRB 00000',
	'Name der Bank': 'Musterbank',
	IBAN: 'DE00 0000 0000 0000 0000 00',
	BIC: 'XXXXDEXXXXX',
	'Zahlungsziel (Tage)': '21'
};

/** @param {import('@playwright/test').Page} page */
async function openSettings(page) {
	await addVirtualAuthenticator(page);
	await page.goto('/');
	await page.getByTestId('passkey-label').fill('E2E');
	await page.getByRole('button', { name: 'Passkey anlegen' }).click();
	await expect(page.getByTestId('own-did')).toBeVisible();
	await page.getByRole('link', { name: 'Einstellungen', exact: true }).click();
	await expect(page.getByTestId('issuer-name')).toBeVisible();
}

test('every field of the settings is kept by "Speichern" and is back after a lock', async ({
	page
}) => {
	await openSettings(page);
	const form = page.getByTestId('settings');

	for (const [id, value] of Object.entries(BY_TEST_ID)) await form.getByTestId(id).fill(value);
	// Entering the post code reads it, the city and the country from the address.
	await form.getByTestId('issuer-postcode').focus();
	await expect(form.getByTestId('issuer-postcode')).toHaveValue('12345');
	await expect(form.getByTestId('issuer-city')).toHaveValue('Musterstadt');
	await expect(form.getByTestId('issuer-country')).toHaveValue('DE');
	for (const [id, value] of Object.entries(POSTAL)) await form.getByTestId(id).fill(value);
	for (const [name, value] of Object.entries(BY_LABEL)) {
		await form.getByLabel(name, { exact: true }).fill(value);
	}
	await form.getByLabel('Besteuerung').selectOption('kleinunternehmer');
	await form.getByTestId('payout-bitcoin').check();
	await form.getByTestId('unit-new').fill('Lizenz');
	await form.getByTestId('unit-add').click();
	await form.getByTestId('default-unit').selectOption('Lizenz');
	await form.getByTestId('crypto-unit').selectOption('Stunde');

	await page.getByTestId('save-settings').click();
	await expect(page.getByRole('status').first()).toContainText('Gespeichert');

	// Locked and opened again: the form is read from the sealed settings.
	await page.getByTestId('lock').click();
	await page.getByTestId('passkey-unlock').click();
	await expect(page.getByTestId('own-did')).toBeVisible();
	await page.getByRole('link', { name: 'Einstellungen', exact: true }).click();

	for (const [id, value] of Object.entries({ ...BY_TEST_ID, ...POSTAL })) {
		await expect(form.getByTestId(id), id).toHaveValue(value);
	}
	for (const [name, value] of Object.entries(BY_LABEL)) {
		await expect(form.getByLabel(name, { exact: true }), name).toHaveValue(value);
	}
	await expect(form.getByLabel('Besteuerung')).toHaveValue('kleinunternehmer');
	await expect(form.getByTestId('payout-bitcoin')).toBeChecked();
	await expect(form.getByTestId('unit')).toContainText([
		'Stück',
		'Stunde',
		'Tag',
		'Monat',
		'Pauschale',
		'Lizenz'
	]);
	await expect(form.getByTestId('default-unit')).toHaveValue('Lizenz');
	await expect(form.getByTestId('crypto-unit')).toHaveValue('Stunde');
});

test('the jump menu lists the chapters and their boxes and marks where the page is', async ({
	page
}) => {
	await openSettings(page);
	const nav = page.getByTestId('settings-nav');

	// A wide screen: every chapter and every box, beside the page.
	for (const name of ['Unternehmen', 'Zahlung', 'Neue Rechnungen', 'Schlüssel & Sicherung']) {
		await expect(nav.getByRole('link', { name, exact: true })).toBeVisible();
	}
	await expect(nav.getByRole('link', { name: 'Aussteller' })).toHaveAttribute(
		'aria-current',
		'location'
	);
	await nav.getByRole('link', { name: 'Vorlage für die Texte' }).click();
	await expect(page).toHaveURL(/#textvorlage$/);
	await expect(page.getByTestId('template-editor')).toBeInViewport();
	await expect(nav.getByRole('link', { name: 'Vorlage für die Texte' })).toHaveAttribute(
		'aria-current',
		'location'
	);
	await expect(nav.getByRole('link', { name: 'Aussteller' })).not.toHaveAttribute('aria-current');

	// The keys and the backup are a chapter of their own, at the end.
	await nav.getByRole('link', { name: 'Sicherung', exact: true }).click();
	await expect(page.getByTestId('backup')).toBeInViewport();

	// A phone: the chapters as a row that stays at the top of the screen.
	await page.setViewportSize({ width: 390, height: 844 });
	await expect(nav.getByRole('link', { name: 'Aussteller' })).toBeHidden();
	await nav.getByRole('link', { name: 'Zahlung', exact: true }).click();
	await expect(page).toHaveURL(/#zahlung$/);
	await expect(page.getByRole('heading', { name: 'Zahlung', exact: true })).toBeInViewport();
	await expect(nav).toBeInViewport();
	await expect(nav.getByRole('link', { name: 'Zahlung', exact: true })).toHaveAttribute(
		'aria-current',
		'location'
	);
});
