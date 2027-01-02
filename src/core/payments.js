/**
 * What an issued invoice was paid, as another app — Belege, which holds the
 * bank statements — reported it (Le-Space/ucep-spec, extensions/invoice.md,
 * `record-payment`).
 *
 * The payments live next to the invoice, never in it: an issued invoice is not
 * rewritten, and a payment changes nothing it says. Each payment is named by
 * the reporting app's own reference (`system` + `id`), so reporting the same
 * payment again replaces it and a payment the app unlinked goes away.
 *
 * Two sources are no app: the payout service, which the app asks whether an
 * invoice's payment page was paid (`PAYOUT_SERVICE`), and the person, who
 * marks an invoice as paid by hand (`BY_HAND`).
 *
 * Amounts are integers of the invoice's smallest unit in strings, as on the
 * invoice (`money.js`); only what goes over the wire is a decimal string.
 */

import { dueDay } from './document.js';
import { invoiceTotals, paidAtIssue } from './records.js';

/**
 * @typedef {{ system: string, id: string }} PaymentReference
 * @typedef {{ network: string, asset?: string, id: string, units: string }} PaymentTransaction
 *   where the money moved on a chain: `network` as in `networks.js`, `asset` what
 *   it was unless that is the chain's own, `units` in its smallest unit
 * @typedef {{
 *   paidOn: string,
 *   units: string,
 *   reference: PaymentReference,
 *   recordedAt?: string,
 *   recordedBy?: { label?: string, did?: string },
 *   transactions?: PaymentTransaction[]
 * }} Payment
 * @typedef {'open' | 'partially-paid' | 'paid' | 'overpaid'} PaymentState
 */

/**
 * The reference system of a payment the payout service confirmed: the invoice's
 * payment page was paid. No paired app may report under this name.
 */
export const PAYOUT_SERVICE = 'payout-service';

/**
 * How the one entry a person makes by hand is named: the invoice is paid, all
 * of it. No paired app may report under this system either.
 */
export const BY_HAND = Object.freeze({ system: 'by-hand', id: 'paid' });

const DECIMAL = /^\d+(\.\d+)?$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * "119.00" in the smallest unit of `decimals` ("11900"), or null when it is
 * not a plain non-negative decimal string or has more decimals than that.
 *
 * @param {unknown} value
 * @param {number} decimals
 * @returns {string | null}
 */
export function decimalToUnits(value, decimals) {
	if (typeof value !== 'string' || !DECIMAL.test(value)) return null;
	const [whole, fraction = ''] = value.split('.');
	if (fraction.length > decimals) return null;
	return BigInt(`${whole}${fraction.padEnd(decimals, '0')}`).toString();
}

/**
 * "11900" with two decimals as "119.00": a decimal string with every decimal
 * of the currency, a point and no grouping.
 *
 * @param {string | bigint} units
 * @param {number} decimals
 */
export function unitsToDecimal(units, decimals) {
	const value = BigInt(units);
	const negative = value < 0n;
	const digits = (negative ? -value : value).toString().padStart(decimals + 1, '0');
	const whole = digits.slice(0, digits.length - decimals);
	const fraction = decimals > 0 ? `.${digits.slice(digits.length - decimals)}` : '';
	return `${negative ? '-' : ''}${whole}${fraction}`;
}

/**
 * Whether `day` is a calendar day written as YYYY-MM-DD.
 *
 * @param {unknown} day
 */
export function isDay(day) {
	if (typeof day !== 'string' || !DAY.test(day)) return false;
	const date = new Date(`${day}T00:00:00Z`);
	return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === day;
}

/** @param {PaymentReference} a @param {PaymentReference} b */
function sameReference(a, b) {
	return a?.system === b?.system && a?.id === b?.id;
}

/**
 * The payments after one was reported: a new reference is added, a known one
 * replaced, and one reported with `paidOn: null` removed. Sorted by the day
 * paid, so the list reads the same however it came about.
 *
 * @param {Payment[] | undefined} payments
 * @param {{ reference: PaymentReference, paidOn: string | null } & Partial<Omit<Payment, 'paidOn'>>} report
 * @returns {Payment[]}
 */
export function applyPayment(payments, report) {
	const others = (payments ?? []).filter((p) => !sameReference(p.reference, report.reference));
	if (report.paidOn === null) return others;
	/** @type {Payment} */
	const payment = {
		paidOn: report.paidOn,
		units: String(report.units),
		reference: { system: report.reference.system, id: report.reference.id },
		...(report.recordedAt ? { recordedAt: report.recordedAt } : {}),
		...(report.recordedBy ? { recordedBy: report.recordedBy } : {}),
		...(report.transactions?.length ? { transactions: report.transactions } : {})
	};
	return [...others, payment].sort((a, b) =>
		a.paidOn === b.paidOn ? 0 : a.paidOn < b.paidOn ? -1 : 1
	);
}

/** @param {Payment} payment */
export const fromPayoutService = (payment) => payment.reference?.system === PAYOUT_SERVICE;

/** @param {Payment} payment */
export const fromHand = (payment) => payment.reference?.system === BY_HAND.system;

/**
 * What each source told, in the smallest unit: the payout service, the person,
 * and the other apps together. A source that told nothing is not in the list.
 *
 * @param {Payment[] | undefined} payments
 * @returns {bigint[]}
 */
function sumsBySource(payments) {
	const all = payments ?? [];
	return [
		all.filter(fromPayoutService),
		all.filter(fromHand),
		all.filter((p) => !fromPayoutService(p) && !fromHand(p))
	]
		.filter((some) => some.length > 0)
		.map((some) => some.reduce((s, p) => s + BigInt(p.units), 0n));
}

/**
 * What the payments come to, in the smallest unit.
 *
 * The same money can be told more than once: the payout service says the
 * payment page was paid, a person marks the invoice as paid, and the
 * bookkeeping app reports the same payment from the wallet or the bank
 * statement. None names the other, so they are not added up: the largest
 * counts.
 *
 * @param {Payment[] | undefined} payments
 */
export function paidUnits(payments) {
	return sumsBySource(payments).reduce((most, sum) => (sum > most ? sum : most), 0n);
}

/**
 * Whether more than one source told of a payment, so that `paidUnits` left
 * something out. Most often it is the same payment; it can also be a customer
 * who paid twice.
 *
 * @param {Payment[] | undefined} payments
 */
export function toldTwice(payments) {
	return sumsBySource(payments).length > 1;
}

/**
 * @param {string | bigint} total what the customer owes, smallest unit
 * @param {string | bigint} paid
 * @returns {PaymentState}
 */
export function paymentState(total, paid) {
	const owed = BigInt(total);
	const got = BigInt(paid);
	if (got === 0n) return 'open';
	if (got < owed) return 'partially-paid';
	return got === owed ? 'paid' : 'overpaid';
}

/** How the payment an invoice was written after is named among the others. */
export const PAID_AT_ISSUE = Object.freeze({ system: 'invoice', id: 'paid-at-issue' });

/**
 * Every payment of an issued invoice: the one it was written after, if it
 * says it was already paid (all of its gross, on the day it names), then the
 * payments other apps reported.
 *
 * @param {any} invoice
 * @returns {Payment[]}
 */
export function settledPayments(invoice) {
	const reported = Array.isArray(invoice?.payments) ? invoice.payments : [];
	const paid = paidAtIssue(invoice);
	if (!paid) return reported;
	// Proposed by another app with its own reference (`create-draft`): named by
	// that, so the other app recognises its booking.
	const reference = invoice.proposal?.reference ?? PAID_AT_ISSUE;
	return [{ paidOn: paid.on, units: invoiceTotals(invoice).gross, reference }, ...reported];
}

/**
 * The day an issued invoice is due, or '' when it cannot be said.
 *
 * @param {{ issueDate?: string, paymentTermsDays?: number }} invoice
 */
export function dueOn(invoice) {
	if (paidAtIssue(invoice)) return '';
	const days = Number(invoice?.paymentTermsDays);
	if (!isDay(invoice?.issueDate) || !Number.isFinite(days) || days < 0) return '';
	return dueDay(/** @type {string} */ (invoice.issueDate), days);
}

/**
 * What the screens say about an issued invoice's payment: `paid` (with the day
 * the payments first came to the total), `partially-paid`, `overdue` (the due day has passed and
 * it is not fully paid) or `open`. Overpaid counts as paid here; the figures
 * say by how much.
 *
 * `total` is the gross: an invoice already paid when it was written counts
 * that payment among the others (`settledPayments`).
 *
 * @param {{ issueDate?: string, paymentTermsDays?: number, payments?: Payment[], paidOn?: string }} invoice
 * @param {string | bigint} total
 * @param {string} today YYYY-MM-DD
 * @returns {{ status: 'paid' | 'partially-paid' | 'overdue' | 'open', paidOn: string | null }}
 */
export function paymentStatus(invoice, total, today) {
	const payments = settledPayments(invoice);
	const state = paymentState(total, paidUnits(payments));
	if (state === 'paid' || state === 'overpaid') {
		const covered = payments.findIndex((_, i) => {
			const soFar = paymentState(total, paidUnits(payments.slice(0, i + 1)));
			return soFar === 'paid' || soFar === 'overpaid';
		});
		return { status: 'paid', paidOn: payments[covered]?.paidOn ?? null };
	}
	const due = dueOn(invoice);
	if (due && today > due) return { status: 'overdue', paidOn: null };
	return { status: state === 'partially-paid' ? 'partially-paid' : 'open', paidOn: null };
}
