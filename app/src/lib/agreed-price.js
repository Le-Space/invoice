/**
 * What a line's price was agreed in: the invoice's own currency, or crypto.
 *
 * Every line of the editor is added the same way and says in "Preis in" what
 * its price was agreed in. A line in crypto keeps what was typed in `crypto`
 * and is priced in euros by `cryptoLine` (@le-space/invoice/crypto-lines);
 * the invoice itself stays in euros either way.
 */

import { PRICE_ASSETS } from '@le-space/invoice/crypto-lines';

/** The invoice's own currency, as the choice "Preis in" knows it. */
export const INVOICE_CURRENCY = '';
/** Crypto that is not in the list: its symbol is typed. */
export const OTHER = 'other';

/** @typedef {import('@le-space/invoice/records').InvoiceLine} InvoiceLine */
/** @typedef {Pick<InvoiceLine, 'quantity' | 'unit' | 'unitPrice' | 'subtitle' | 'details'>} Before */

/**
 * The choice a stored line stands for. One another app proposed has a `source`
 * and nothing typed (`crypto`); it names its asset too.
 *
 * @param {InvoiceLine} line
 */
export function agreedIn(line) {
	const made = line.crypto ?? line.source;
	if (!made) return INVOICE_CURRENCY;
	const asset = String(made.asset ?? '')
		.trim()
		.toUpperCase();
	return PRICE_ASSETS.includes(asset) ? asset : OTHER;
}

/**
 * The line's price was agreed in crypto. Another asset keeps the amount and
 * the day; the rate and the transaction were the old one's and go.
 *
 * @param {InvoiceLine} line changed in place
 * @param {string} choice one of `PRICE_ASSETS`, or `OTHER`
 * @param {{ unit: string, day: string }} options the unit of such a line, and the rate's day
 * @returns {Before | null} what the line said in the invoice's currency, for
 *   `agreeInCurrency`; null when it was in crypto already
 */
export function agreeInCrypto(line, choice, { unit, day }) {
	const typed = line.crypto;
	/** @type {Before | null} */
	const before = typed
		? null
		: {
				quantity: line.quantity,
				unit: line.unit,
				unitPrice: line.unitPrice,
				subtitle: line.subtitle,
				details: [...(line.details ?? [])]
			};
	line.crypto = {
		asset: choice === OTHER ? '' : choice,
		quantity: typed?.quantity ?? '',
		rate: '',
		rateSource: typed?.rateSource ?? 'coingecko',
		rateAt: typed?.rateAt ?? day,
		hash: ''
	};
	if (before) Object.assign(line, { quantity: 1, unit });
	return before;
}

/**
 * The line's price is in the invoice's currency after all: as it was before,
 * or, when nobody remembers (the draft was opened again), at the price the
 * crypto came to.
 *
 * @param {InvoiceLine} line changed in place
 * @param {Before | null | undefined} before
 */
export function agreeInCurrency(line, before) {
	delete line.crypto;
	delete line.source;
	Object.assign(line, { subtitle: '', details: [], ...(before ?? {}) });
}
