/**
 * How an invoice is presented: in which language, and in which layout.
 *
 * Both are frozen when the invoice is issued (`issue` in records.js). The
 * words of an invoice come from the catalogues and its drawing from
 * `pdf.js`, and neither may change what an invoice that went out says: its
 * PDF is the same bytes every time it is drawn, so the SHA-256 and CID that
 * UCEP's get-pdf names for it hold. An invoice issued before either was
 * frozen is German and drawn in layout 1, as it was then.
 */

/** The languages an invoice can be written in. */
export const INVOICE_LANGUAGES = /** @type {const} */ (['de', 'en']);

/**
 * The layout a new invoice is drawn in unless the settings choose another.
 * 1: the first one (header with every company detail, delivery date under the
 * lines, bank details in the foot); no new invoice is drawn in it. 2, the
 * letter: details in an information block beside the address, a slim header,
 * the foot in columns, the account in the payment block. 3, the classic
 * (`CLASSIC`): no letter, the number large beside the address, the lines
 * between rules and without a position, every company detail in the header
 * and the foot.
 */
export const LAYOUT = 2;

/** The classic layout: one page with the figures, and a letter only if there is one. */
export const CLASSIC = 3;

/** The layouts a new invoice can be drawn in, as the settings offer them. */
export const LAYOUTS = Object.freeze([CLASSIC, LAYOUT]);

/**
 * The layout chosen for new invoices, or the default where the settings name
 * none a new invoice can have.
 *
 * @param {unknown} value
 * @returns {number}
 */
export function layoutChoice(value) {
	return LAYOUTS.includes(/** @type {number} */ (value)) ? /** @type {number} */ (value) : LAYOUT;
}

/** Where the reader understands German without being asked. */
const GERMAN_SPEAKING = new Set(['DE', 'AT', 'CH', 'LI']);

/**
 * The language an invoice is written in: the one chosen for it, else German
 * for a customer in a German-speaking country (or one whose country nobody
 * entered) and English for every other.
 *
 * @param {any} invoice
 * @returns {'de' | 'en'}
 */
export function invoiceLanguage(invoice) {
	const chosen = invoice?.language;
	if (chosen === 'de' || chosen === 'en') return chosen;
	// Issued before an invoice had a language: written in German.
	if (invoice?.state === 'issued') return 'de';
	const country = String(invoice?.customer?.country ?? '')
		.trim()
		.toUpperCase();
	return country === '' || GERMAN_SPEAKING.has(country) ? 'de' : 'en';
}

/**
 * The locale an invoice's dates are written in.
 *
 * @param {'de' | 'en'} language
 */
export function localeOf(language) {
	return language === 'en' ? 'en-GB' : 'de-DE';
}

/**
 * The layout an invoice is drawn in: a draft in the one its preview was given
 * (the settings'), an issued invoice in the one it was issued with.
 *
 * @param {any} invoice
 * @returns {number}
 */
export function layoutOf(invoice) {
	if (invoice?.state !== 'issued') return layoutChoice(invoice?.layout);
	const frozen = Number(invoice.layout);
	if (!Number.isInteger(frozen) || frozen < 1) return 1;
	// One this build does not know was issued by a newer one: the default.
	return frozen > CLASSIC ? LAYOUT : frozen;
}
