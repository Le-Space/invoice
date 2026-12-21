// The settings page as a whole: four chapters with a jump menu to them and to
// their boxes, and one form whose every field "Speichern" keeps, also across
// a lock. Its bar stays on the screen, says when something is not saved yet,
// and nothing typed is lost by leaving unasked. The boxes not everybody needs
// are folded while nothing is in them. Every name, address and number is
// made up.
import { test, expect } from '@playwright/test';
import { addVirtualAuthenticator } from './webauthn.js';
import { unfold } from './fold.js';

/** The boxes that fold, by their anchor, and a field of each. */
const FOLDING = /** @type {const} */ ({
	handelsregister: 'issuer-managing-director',
	xrechnung: 'issuer-contact',
	krypto: 'crypto-eth',
	'bitcoin-zahlung': 'payout-bitcoin'
});
const BOXES = /** @type {(keyof typeof FOLDING)[]} */ (Object.keys(FOLDING));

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

	for (const id of BOXES) await unfold(page, id);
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

	// With something in them, the boxes that fold are open by themselves.
	for (const field of Object.values(FOLDING)) await expect(form.getByTestId(field)).toBeVisible();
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

test('changes nobody saved are shown, are not lost by leaving unasked, and can be dropped', async ({
	page
}) => {
	await openSettings(page);
	const bar = page.getByTestId('save-bar');
	const name = page.getByTestId('issuer-name');

	// Nothing typed yet: nothing to save, nothing to drop.
	await expect(bar.getByRole('status')).toHaveText('Keine Änderungen');
	await expect(bar.getByTestId('discard-settings')).toHaveCount(0);

	// The bar is on the screen wherever the form is read, and says what is open.
	await name.fill('Wolkenfabrik Hosting GmbH');
	await expect(bar.getByRole('status')).toHaveText('Ungespeicherte Änderungen');
	await page.getByTestId('settings-nav').getByRole('link', { name: 'Einheiten' }).click();
	await expect(page).toHaveURL(/#einheiten$/);
	await expect(bar).toBeInViewport();
	await expect(page.getByTestId('save-settings')).toBeInViewport();

	// Leaving asks; "no" stays, and what was typed is still there.
	/** @type {string[]} */
	const asked = [];
	page.once('dialog', (dialog) => {
		asked.push(dialog.message());
		dialog.dismiss();
	});
	await page.getByRole('link', { name: 'Rechnungen', exact: true }).click();
	await expect.poll(() => asked).toHaveLength(1);
	expect(asked[0]).toContain('ungespeicherte Änderungen');
	await expect(page).toHaveURL(/\/einstellungen/);
	await expect(name).toHaveValue('Wolkenfabrik Hosting GmbH');

	// "Verwerfen" asks too, and takes the form back to what is kept.
	page.once('dialog', (dialog) => dialog.accept());
	await bar.getByTestId('discard-settings').click();
	await expect(name).toHaveValue('');
	await expect(bar.getByRole('status')).toHaveText('Keine Änderungen');

	// Saved, the page lets go without a question.
	await name.fill('Wolkenfabrik Hosting GmbH');
	await page.getByTestId('save-settings').click();
	await expect(bar.getByRole('status')).toHaveText('Gespeichert');
	await expect(bar.getByTestId('discard-settings')).toHaveCount(0);
	await page.getByRole('link', { name: 'Rechnungen', exact: true }).click();
	await expect(page.getByTestId('empty')).toBeVisible();
	expect(asked).toHaveLength(1);

	// Typed again and left with "yes": the change is gone, the saved name stays.
	await page.getByRole('link', { name: 'Einstellungen', exact: true }).click();
	await expect(name).toHaveValue('Wolkenfabrik Hosting GmbH');
	await name.fill('Anders GmbH');
	page.once('dialog', (dialog) => dialog.accept());
	await page.getByRole('link', { name: 'Rechnungen', exact: true }).click();
	await expect(page.getByTestId('empty')).toBeVisible();
	await page.getByRole('link', { name: 'Einstellungen', exact: true }).click();
	await expect(name).toHaveValue('Wolkenfabrik Hosting GmbH');
});

test('the boxes not everybody needs are folded while empty and open once something is in them', async ({
	page
}) => {
	await openSettings(page);
	const form = page.getByTestId('settings');
	const ETH = '0x0000000000000000000000000000000000000001';

	// Nothing in them: one line each that says so, and no field to tab into.
	for (const id of BOXES) {
		await expect(form.locator(`#${id}`).getByTestId('fold-state')).toContainText(
			id === 'bitcoin-zahlung' ? 'aus' : 'leer'
		);
		await expect(form.getByTestId(FOLDING[id])).toBeHidden();
	}
	// The boxes everybody needs do not fold.
	await expect(form.getByLabel('IBAN', { exact: true })).toBeVisible();

	// A click on the heading opens a box, another folds it again.
	const register = form.locator('#handelsregister');
	await register.locator('summary').click();
	await expect(form.getByTestId(FOLDING.handelsregister)).toBeVisible();
	await expect(register.getByTestId('fold-state')).toHaveCount(0);
	await register.locator('summary').click();
	await expect(form.getByTestId(FOLDING.handelsregister)).toBeHidden();

	// The jump menu opens the box it jumps to.
	await page.getByTestId('settings-nav').getByRole('link', { name: 'Krypto-Adressen' }).click();
	await expect(page).toHaveURL(/#krypto$/);
	await expect(form.getByTestId('crypto-eth')).toBeInViewport();
	await form.getByTestId('crypto-eth').fill(ETH);
	// Folded with something in it, the line says that instead.
	await form.locator('#krypto summary').click();
	await expect(form.locator('#krypto').getByTestId('fold-state')).toContainText('ausgefüllt');

	// An address with a post code is no filling of the XRechnung box: the box
	// reads post code, city and country from it by itself.
	await form.getByTestId('issuer-name').fill('Wolkenfabrik Hosting GmbH');
	await form.getByTestId('issuer-address').fill('Musterstraße 1\n12345 Musterstadt');
	await page.getByTestId('save-settings').click();
	await expect(page.getByTestId('save-bar').getByRole('status')).toHaveText('Gespeichert');

	// Read again: what has something in it is open, the rest stays one line.
	await page.getByTestId('lock').click();
	await page.getByTestId('passkey-unlock').click();
	await expect(page.getByTestId('own-did')).toBeVisible();
	await page.getByRole('link', { name: 'Einstellungen', exact: true }).click();
	await expect(form.getByTestId('crypto-eth')).toBeVisible();
	await expect(form.getByTestId('crypto-eth')).toHaveValue(ETH);
	for (const id of /** @type {const} */ (['handelsregister', 'xrechnung', 'bitcoin-zahlung'])) {
		await expect(form.getByTestId(FOLDING[id])).toBeHidden();
	}

	// An address that names a folded box opens it: when only the anchor
	// changes, and on arriving from another page.
	await page.goto('/einstellungen#handelsregister');
	await expect(form.getByTestId(FOLDING.handelsregister)).toBeVisible();
	await page.getByRole('link', { name: 'Rechnungen', exact: true }).click();
	await expect(page.getByTestId('empty')).toBeVisible();
	await page.goto('/einstellungen#bitcoin-zahlung');
	await page.getByTestId('passkey-unlock').click();
	await expect(form.getByTestId(FOLDING['bitcoin-zahlung'])).toBeVisible();
	await expect(form.getByTestId(FOLDING.handelsregister)).toBeHidden();

	await unfold(page, 'xrechnung');
	await expect(form.getByTestId('issuer-postcode')).toHaveValue('12345');
	// Opening a box is no change to save.
	await expect(page.getByTestId('save-bar').getByRole('status')).toHaveText('Keine Änderungen');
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
