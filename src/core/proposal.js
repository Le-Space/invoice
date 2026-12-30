/**
 * An invoice another app proposes (Le-Space/ucep-spec, extensions/invoice.md,
 * `create-draft`, 0.5.0): typically a bookkeeping app with a payment that
 * came in without an invoice.
 *
 * What comes in is a proposal, never an invoice: it becomes a draft with this
 * app's own defaults (tax mode, payment terms, unit), and the person here
 * completes and issues it — the number, the issuer and the tax treatment are
 * theirs. A line tied to a crypto payment keeps the amount the other app
 * booked and states quantity, rate, source and day, as a line made from a
 * booking does (`crypto-lines.js`). An invoice that was already paid says so
 * (`paidOn`, `paidVia`, `paidReference` in `records.js`).
 *
 * The checks name the argument (`field`) and a short English reason, which go
 * back to the other app in INVALID_ARGUMENTS; nothing here is shown to the
 * person.
 */

import { INVOICE_CURRENCIES, currencyOf } from './currency.js';
import { RATE_SOURCES, lineFromTransaction, parseCryptoQuantity } from './crypto-lines.js';
import { parseLineText } from './line-text.js';
import { emptyDraft, emptyLine } from './records.js';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const DECIMAL = /^\d+(\.\d+)?$/;
const QUANTITY = /^\d+(\.\d{1,4})?$/;
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;
/** Lines one proposal may carry; an invoice with more is not a proposal from a booking. */
export const PROPOSAL_MAX_LINES = 100;

/** @param {unknown} value */
const text = (value) => (typeof value === 'string' ? value.trim() : '');

/** @param {unknown} day */
function isDay(day) {
	if (typeof day !== 'string' || !DAY.test(day)) return false;
	const date = new Date(`${day}T00:00:00Z`);
	return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === day;
}

/**
 * "12.50" in the smallest unit of `decimals`, or null.
 *
 * @param {unknown} value
 * @param {number} decimals
 */
function decimalUnits(value, decimals) {
	if (typeof value !== 'string' || !DECIMAL.test(value)) return null;
	const [whole, fraction = ''] = value.split('.');
	if (fraction.length > decimals) return null;
	return BigInt(`${whole}${fraction.padEnd(decimals, '0')}`).toString();
}

/**
 * What is wrong with the arguments of `create-draft`, first problem first.
 *
 * @param {any} args
 * @param {{ today: string }} context `today` as YYYY-MM-DD, which a payment cannot be after
 * @returns {{ field: string, code: string }[]}
 */
export function proposalProblems(args, { today }) {
	/** @type {{ field: string, code: string }[]} */
	const problems = [];
	const add = (/** @type {string} */ field, /** @type {string} */ code) =>
		problems.push({ field, code });
	if (!args || typeof args !== 'object') return [{ field: '', code: 'not an object' }];

	if (!text(args.customer?.name)) add('customer.name', 'required');
	for (const key of ['address', 'vatId', 'number', 'email']) {
		const value = args.customer?.[key];
		if (value !== undefined && typeof value !== 'string') add(`customer.${key}`, 'not a string');
	}
	if (args.customer?.country !== undefined && !/^[A-Za-z]{2}$/.test(text(args.customer.country))) {
		add('customer.country', 'not an ISO 3166-1 alpha-2 code');
	}

	const lines = Array.isArray(args.lines) ? args.lines : null;
	if (!lines || lines.length === 0) {
		add('lines', 'at least one line');
	} else if (lines.length > PROPOSAL_MAX_LINES) {
		add('lines', `at most ${PROPOSAL_MAX_LINES} lines`);
	} else {
		const code = text(lines[0]?.unitPrice?.currency);
		const currency = currencyOf(code);
		if (!currency || !INVOICE_CURRENCIES.includes(currency.code)) {
			add('lines[0].unitPrice.currency', 'not a currency this app invoices in');
		}
		lines.forEach((/** @type {any} */ line, /** @type {number} */ index) => {
			const at = `lines[${index}]`;
			if (!text(line?.description)) add(`${at}.description`, 'required');
			if (line?.quantity !== undefined) {
				if (typeof line.quantity !== 'string' || !QUANTITY.test(line.quantity)) {
					add(`${at}.quantity`, 'a positive decimal string, at most four decimals');
				} else if (Number(line.quantity) === 0) {
					add(`${at}.quantity`, 'a positive decimal string, at most four decimals');
				}
			}
			if (text(line?.unitPrice?.currency) !== code) {
				add(`${at}.unitPrice.currency`, 'every line in the same currency');
			} else if (currency && decimalUnits(line?.unitPrice?.value, currency.decimals) === null) {
				add(`${at}.unitPrice.value`, 'a non-negative decimal string');
			}
			if (line?.vatRate !== undefined && !DECIMAL.test(String(line.vatRate))) {
				add(`${at}.vatRate`, 'a decimal string');
			}
			if (line?.crypto !== undefined && line.crypto !== null) {
				const c = line.crypto;
				if (!/^[A-Za-z0-9.-]{1,12}$/.test(text(c.symbol))) add(`${at}.crypto.symbol`, 'required');
				if (typeof c.quantity !== 'string' || !parseCryptoQuantity(c.quantity)) {
					add(`${at}.crypto.quantity`, 'a positive decimal string');
				}
				if (typeof c.valuation?.rate !== 'string' || !DECIMAL.test(c.valuation.rate)) {
					add(`${at}.crypto.valuation.rate`, 'a decimal string');
				}
				if (!text(c.valuation?.source)) add(`${at}.crypto.valuation.source`, 'required');
				if (!INSTANT.test(text(c.valuation?.at))) {
					add(`${at}.crypto.valuation.at`, 'an ISO 8601 timestamp with offset');
				}
				if ((c.valuation?.rateCurrency ?? 'EUR') !== 'EUR') {
					add(`${at}.crypto.valuation.rateCurrency`, 'EUR');
				}
				if (line.quantity !== undefined && Number(line.quantity) !== 1) {
					add(`${at}.quantity`, 'a line tied to a payment is one unit at the booked amount');
				}
			}
		});
	}

	if (args.prices !== undefined && args.prices !== 'net' && args.prices !== 'gross') {
		add('prices', '"net" or "gross"');
	}
	if (args.deliveryDate !== undefined && !isDay(args.deliveryDate)) {
		add('deliveryDate', 'a day, YYYY-MM-DD');
	}
	if (args.paid !== undefined && args.paid !== null) {
		if (!isDay(args.paid.on)) add('paid.on', 'a day, YYYY-MM-DD');
		else if (args.paid.on > today) add('paid.on', 'not after today');
		if (!text(args.paid.via)) add('paid.via', 'required');
		if (args.paid.reference !== undefined && typeof args.paid.reference !== 'string') {
			add('paid.reference', 'not a string');
		}
	}
	if (args.notes !== undefined && typeof args.notes !== 'string') add('notes', 'not a string');
	if (
		args.reference !== undefined &&
		(!text(args.reference?.system) || !text(args.reference?.id))
	) {
		add('reference', 'system and id');
	}
	return problems;
}

/**
 * The net price whose VAT at `rate` brings it to exactly `gross`, both in the
 * smallest unit; where no net does (rounding skips a value now and then), the
 * one nearest below, so the invoice never confirms more than came in.
 *
 * @param {bigint} gross
 * @param {number} rate percent
 */
export function netForGross(gross, rate) {
	if (rate <= 0) return gross;
	const bp = BigInt(Math.round(rate * 100));
	const vat = (/** @type {bigint} */ net) => (net * bp * 2n + 10_000n) / 20_000n;
	const guess = (gross * 10_000n) / (10_000n + bp);
	let best = guess;
	for (let net = guess - 2n; net <= guess + 2n; net += 1n) {
		if (net < 0n) continue;
		const total = net + vat(net);
		if (total === gross) return net;
		if (total < gross && net > best) best = net;
	}
	return best;
}

/** A rate source as Belege names it ("coingecko:history"), by the name the invoice prints. */
function rateSource(/** @type {string} */ source) {
	const head = source.split(':')[0];
	return Object.hasOwn(RATE_SOURCES, head) ? head : source;
}

/**
 * The draft a proposal becomes, or the line that cannot be priced.
 *
 * @param {any} args the arguments of `create-draft`, without problems
 * @param {{
 *   settings?: any,
 *   today: string,
 *   proposal: { label: string, did?: string | null, peerId?: string, at: string },
 *   labels: { subtitle: string, transaction: string }
 * }} context the settings the draft starts from; who proposed it; the words of a crypto line
 * @returns {{ draft: any } | { field: string, code: string }}
 */
export function draftFromProposal(args, { settings, today, proposal, labels }) {
	const currency = /** @type {{ code: string, decimals: number }} */ (
		currencyOf(text(args.lines[0].unitPrice.currency))
	);
	const customer = args.customer ?? {};
	const base = emptyDraft({
		taxMode: settings?.taxMode ?? 'standard',
		currency: currency.code,
		issueDate: today,
		customer: {
			name: text(customer.name),
			address: text(customer.address),
			vatId: text(customer.vatId),
			number: text(customer.number),
			email: text(customer.email),
			country: text(customer.country).toUpperCase(),
			// The format new invoices go out in, as for a draft made by hand.
			eInvoice: settings?.eInvoice ?? 'pdf'
		}
	});
	const unit = { code: currency.code, decimals: currency.decimals };
	const unitName = settings?.defaultUnit ?? '';
	// Amounts that include VAT (what came in): the net under this app's tax
	// treatment. Only standard taxation adds VAT; every other mode charges none.
	const gross = args.prices === 'gross';
	const vatAdded = (settings?.taxMode ?? 'standard') === 'standard';
	/** @type {bigint} */
	let received = 0n;

	/** @type {any[]} */
	const lines = [];
	for (const [index, line] of args.lines.entries()) {
		const rate = Number(line.vatRate);
		const vatRate = [0, 7, 19].includes(rate) ? rate : 19;
		const stated = BigInt(
			/** @type {string} */ (decimalUnits(line.unitPrice.value, currency.decimals))
		);
		const quantity = line.quantity === undefined ? 1 : Number(line.quantity);
		received += BigInt(Math.round(Number(stated) * quantity));
		const price = (gross && vatAdded ? netForGross(stated, vatRate) : stated).toString();
		if (line.crypto) {
			const coins = /** @type {{ units: string, decimals: number }} */ (
				parseCryptoQuantity(line.crypto.quantity)
			);
			const made = lineFromTransaction(
				{
					asset: text(line.crypto.symbol).toUpperCase(),
					quantity: coins.units,
					decimals: coins.decimals,
					valuation: {
						rate: line.crypto.valuation.rate,
						currency: 'EUR',
						source: rateSource(text(line.crypto.valuation.source)),
						at: text(line.crypto.valuation.at)
					},
					// What the other app booked, so the invoice and its books agree.
					amountCents: Number(price),
					...(text(line.crypto.txRef) ? { chainTxRef: text(line.crypto.txRef) } : {})
				},
				unit,
				{ description: text(line.description), vatRate, unit: unitName, labels }
			);
			if ('problem' in made) return { field: `lines[${index}].crypto`, code: made.problem };
			lines.push(made.line);
		} else {
			lines.push(
				emptyLine({
					// One text on the wire: its first line is what the line is, the rest
					// explains it, as in the editor (line-text.js).
					...parseLineText(line.description),
					quantity,
					unit: unitName,
					unitPrice: price,
					vatRate
				})
			);
		}
	}

	const paid = args.paid ?? null;
	return {
		draft: {
			...base,
			paymentTermsDays: settings?.paymentTermsDays ?? base.paymentTermsDays,
			lines,
			deliveryDate: isDay(args.deliveryDate) ? args.deliveryDate : (paid?.on ?? today),
			notes: text(args.notes),
			paidOn: paid ? paid.on : '',
			paidVia: paid ? text(paid.via) : '',
			paidReference: paid ? text(paid.reference) : '',
			// What came in, when the proposal said so (gross prices): the editor
			// warns while the total says something else (`draftWarnings`).
			...(paid && gross ? { paidAmount: received.toString() } : {}),
			// Who proposed it, kept with the draft and frozen with the invoice;
			// the reference is what `list-issued` names its payment by.
			proposal: {
				label: proposal.label,
				...(proposal.did ? { did: proposal.did } : {}),
				...(proposal.peerId ? { peerId: proposal.peerId } : {}),
				at: proposal.at,
				...(args.reference
					? { reference: { system: text(args.reference.system), id: text(args.reference.id) } }
					: {})
			}
		}
	};
}
