/**
 * Money for invoices, in integer units of the invoice's currency.
 *
 * Where the arithmetic happens: every sum and product below is a BigInt.
 * Strings are only what goes in and comes out — the form a record keeps an
 * amount in, because JSON has no BigInt — and they are parsed with
 * `toUnits`, which takes nothing but an optional sign and digits. No amount
 * is ever a float, so 0.1 + 0.2 cannot happen here.
 *
 * Floating-point euros drift (0.1 + 0.2), and an invoice whose lines do not add
 * up to its totals by one cent fails EN 16931's own consistency rules
 * (BR-CO-10, BR-CO-15) — and later the e-invoice validator. So every amount here
 * is an integer of the currency's smallest unit (cents, satoshi, wei; see
 * `currency.js`), computed as a BigInt and kept as a string, quantities are
 * scaled to ten-thousandths, and each figure is rounded exactly once: half away
 * from zero ("kaufmännisch"), the way German invoices are expected to round.
 */

import { VAT_CURRENCY, currencyOf } from './currency.js';
import { divRound, toUnits } from '@le-space/einvoice/totals';

/**
 * What an amount is in: a currency code, or — as an invoice gives it — the
 * code together with the decimals the invoice was written with.
 *
 * @typedef {string | { code: string, decimals: number }} MoneyUnit
 */

/**
 * The currency, with the decimals the record says rather than what the table
 * in `currency.js` says today. A record written with other decimals than the
 * table now has must still be read the way it was written; a factor of 10ⁿ
 * is not something to get wrong silently.
 *
 * @param {MoneyUnit} unit
 * @returns {{ code: string, decimals: number, kind: 'fiat' | 'crypto', symbol: string } | null}
 */
function resolve(unit) {
	if (typeof unit === 'string') return currencyOf(unit);
	const known = currencyOf(unit?.code);
	if (!known || !Number.isInteger(unit.decimals) || unit.decimals < 0 || unit.decimals > 36) {
		return null;
	}
	return { ...known, decimals: unit.decimals };
}

// The arithmetic an invoice's totals and its e-invoice share lives in
// @le-space/einvoice: the line net, the VAT per rate and the totals.
export { computeTotals, lineNet, toUnits, vatAmount } from '@le-space/einvoice/totals';
export { vatCategoryFor } from '@le-space/einvoice/tax-modes';

/** @param {unknown} value */
function units(value) {
	const amount = toUnits(value);
	if (amount === null) throw new Error('An amount must be a whole number of the smallest unit.');
	return amount;
}

/**
 * @typedef {import('./tax-modes.js').TaxMode} TaxMode
 * @typedef {{ quantity: number, unitPrice: string, vatRate: number }} PricedLine
 * @typedef {import('@le-space/einvoice/totals').VatBreakdown} VatBreakdown
 */

/**
 * A rate as it is typed or delivered ("0,0612", "95000.5"), as an exact
 * fraction, or null when it is not a positive decimal number.
 *
 * @param {unknown} text
 * @returns {{ numerator: bigint, scale: bigint } | null}
 */
export function parseRate(text) {
	const value = String(text ?? '')
		.trim()
		.replace(',', '.');
	const match = /^(\d+)(?:\.(\d+))?$/.exec(value);
	if (!match) return null;
	const fraction = match[2] ?? '';
	const numerator = BigInt(`${match[1]}${fraction}`);
	if (numerator === 0n) return null;
	return { numerator, scale: 10n ** BigInt(fraction.length) };
}

/**
 * An amount in euro cents, converted at `eurPerUnit` euros for one whole unit
 * of `currency` (one dollar, one NYM), rounded once.
 *
 * This is what an invoice in another currency has to add: Art. 230 of the VAT
 * Directive and §16 Abs. 6 UStG want the VAT in euros, at a stated rate.
 *
 * @param {string | number | bigint} amount in the smallest unit of `currency`
 * @param {MoneyUnit} currency
 * @param {string} eurPerUnit
 * @returns {string | null} euro cents, or null for an unknown currency or a rate that is none
 */
export function inEuroCents(amount, currency, eurPerUnit) {
	const from = resolve(currency);
	const rate = parseRate(eurPerUnit);
	const euro = currencyOf(VAT_CURRENCY);
	if (!from || !rate || !euro) return null;
	const numerator = units(amount) * rate.numerator * 10n ** BigInt(euro.decimals);
	return divRound(numerator, rate.scale * 10n ** BigInt(from.decimals)).toString();
}

const grouping = new Intl.NumberFormat('de-DE', { useGrouping: true });

/**
 * "1.234,56" — the number without a currency, German grouping and decimal
 * comma, as in the invoice's table. Fiat shows all its decimals; crypto drops
 * trailing zeros down to two, because "0,001500000000000000 ETH" helps nobody.
 *
 * @param {string | number | bigint} amount in the smallest unit
 * @param {MoneyUnit} [currency]
 */
export function formatAmount(amount, currency = 'EUR') {
	const { decimals, kind } = resolve(currency) ?? { decimals: 2, kind: 'fiat' };
	const value = units(amount);
	const negative = value < 0n;
	const abs = negative ? -value : value;
	const divisor = 10n ** BigInt(decimals);
	let fraction = decimals > 0 ? (abs % divisor).toString().padStart(decimals, '0') : '';
	if (kind === 'crypto') {
		fraction = fraction.replace(/0+$/, '').padEnd(Math.min(2, decimals), '0');
	}
	const whole = grouping.format(abs / divisor);
	return `${negative ? '-' : ''}${whole}${fraction ? `,${fraction}` : ''}`;
}

/**
 * "1.234,56 €", "0,0015 BTC" — the amount with its currency, for the figures
 * somebody looks for: the sums and the amount due.
 *
 * @param {string | number | bigint} amount in the smallest unit
 * @param {MoneyUnit} [currency]
 */
export function formatMoney(amount, currency = 'EUR') {
	const symbol = resolve(currency)?.symbol ?? String(currency);
	return `${formatAmount(amount, currency)} ${symbol}`;
}

/**
 * Parse what someone types into a price field, into the smallest unit.
 *
 * German input first: a comma is the decimal separator ("95,50") and dots group
 * thousands ("1.234,56"). For a fiat currency a lone dot followed by one or two
 * digits is read as a decimal point too ("95.5"), because that is what a pasted
 * English number means, and a dot followed by exactly three digits stays a
 * thousands separator ("1.234" is 1234 €). For crypto a lone dot is always the
 * decimal point: an amount copied from a wallet ("0.001") is written that way,
 * and reading it as a thousand would be a thousandfold mistake. More decimals
 * than the currency has is refused rather than rounded — a price should never
 * silently change on its way in.
 *
 * @param {string | number} input
 * @param {MoneyUnit} [currency]
 * @returns {string | null} the smallest unit, or null when the input is not a price
 */
export function parseAmount(input, currency = 'EUR') {
	const target = resolve(currency);
	if (!target) return null;
	const text = String(input)
		.replace(/\s/g, '')
		.replace(/€/g, '')
		.replace(new RegExp(`^${target.code}|${target.code}$`, 'i'), '')
		.replace(/^\+/, '');
	if (!/^-?[\d.,]+$/.test(text) || !/\d/.test(text)) return null;

	const negative = text.startsWith('-');
	const unsigned = negative ? text.slice(1) : text;
	const lastComma = unsigned.lastIndexOf(',');
	const lastDot = unsigned.lastIndexOf('.');

	let decimalAt = -1;
	if (lastComma >= 0 && lastDot >= 0) {
		decimalAt = Math.max(lastComma, lastDot);
	} else if (lastComma >= 0) {
		if (unsigned.indexOf(',') !== lastComma) return null;
		decimalAt = lastComma;
	} else if (lastDot >= 0 && unsigned.indexOf('.') === lastDot) {
		const decimals = unsigned.length - lastDot - 1;
		if (target.kind === 'crypto' || decimals === 1 || decimals === 2) decimalAt = lastDot;
	}

	const integerPart = (decimalAt >= 0 ? unsigned.slice(0, decimalAt) : unsigned).replace(
		/[.,]/g,
		''
	);
	const fractionPart = decimalAt >= 0 ? unsigned.slice(decimalAt + 1) : '';
	if (!/^\d*$/.test(fractionPart) || fractionPart.length > target.decimals) return null;
	if (!/^\d*$/.test(integerPart) || (integerPart === '' && fractionPart === '')) return null;

	const amount = BigInt(`${integerPart || '0'}${fractionPart.padEnd(target.decimals, '0')}`);
	return (negative ? -amount : amount).toString();
}

/**
 * Parse a quantity: "1,5" or "1.5" hours, at most four decimals.
 *
 * @param {string | number} input
 * @returns {number | null}
 */
export function parseQuantity(input) {
	const text = String(input).trim().replace(',', '.');
	if (!/^\d+(\.\d{1,4})?$/.test(text)) return null;
	return Number(text);
}
