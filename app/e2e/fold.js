// The settings fold the boxes not everybody needs while nothing is in them:
// Handelsregister, XRechnung, Krypto-Adressen and Zahlung in Bitcoin. A spec
// that types into one opens it first, as a person would.

/**
 * Open a box of the settings by its anchor; an open one stays open.
 *
 * @param {import('@playwright/test').Page} page
 * @param {'handelsregister' | 'xrechnung' | 'krypto' | 'bitcoin-zahlung'} id
 */
export async function unfold(page, id) {
	const box = page.locator(`details#${id}`);
	await box.waitFor();
	const open = await box.evaluate((el) => /** @type {HTMLDetailsElement} */ (el).open);
	if (!open) await box.locator('summary').click();
}
