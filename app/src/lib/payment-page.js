// Whether an invoice's payment page was paid: the payout service knows and tells
// nobody by itself, so the app asks it. What it confirmed is kept beside the
// invoice like a payment another app reported, with its transactions.
//
// The other way round, the service does not know that an invoice was paid by
// bank transfer: the app tells it, so that the page closes and nobody pays a
// second time. Which pages these books had closed is kept in the sealed
// settings, not on the invoice, which is never rewritten.

import { networkOf } from '@le-space/invoice/networks';
import { PAYOUT_SERVICE, applyPayment, fromPayoutService } from '@le-space/invoice/payments';

import { paymentOf, today, updatePayments } from './invoices.js';
import { PayoutError, paymentPageRequest } from './payout.js';
import { getSetting, setSetting } from './store/settings.js';

/**
 * @typedef {{ network: string, asset?: string, id: string | null, units: string, confirmed: boolean }} SeenTransaction
 *   `id` is null while the service has sent a payment off and not seen it on the chain yet
 * @typedef {{
 *   state: 'open' | 'review' | 'paid' | 'cancelled',
 *   settledAt: string | null,
 *   transactions: SeenTransaction[],
 *   elsewhere?: true
 * }} PaymentPageState `elsewhere`: the service was told that the invoice was
 *   paid another way, and closed the page (`cancelled`) or has a person look
 *   at the bitcoin that are there as well (`review`)
 * @typedef {'paidElsewhere' | 'reopen'} PaymentPageStep
 */

/** The settings key under which a page these books had closed is kept, by the invoice's id. */
export const CLOSED_PAGE_PREFIX = 'payout/closed-page/';

const STATES = ['open', 'review', 'paid', 'cancelled'];
const TXID = /^[0-9a-f]{64}$/;
const HASH = /^0x[0-9a-f]{64}$/;
const UNITS = /^[1-9]\d*$/;

/**
 * What the service takes beside bitcoin, by the network and the asset it names
 * (`assetPayments`), as this app names them.
 */
const ASSETS = /** @type {Record<string, { network: string, asset: string }>} */ ({
	'eip155:8453/USDC': { network: 'base', asset: 'USDC' }
});

/**
 * The payments in another asset than bitcoin, checked. One that failed moved
 * nothing and is left out, as is one in an asset this app does not know yet:
 * that the page is paid is the service's word, not theirs.
 *
 * @param {any} payments
 * @returns {SeenTransaction[] | null} null when they have another shape
 */
function assetTransactions(payments) {
	if (!Array.isArray(payments)) return null;
	const seen = [];
	for (const p of payments) {
		const key = `${p?.network}/${p?.asset}`;
		if (!Object.hasOwn(ASSETS, key) || p.state === 'failed') continue;
		const id = p.txid ?? null;
		const units = String(p.units);
		if (!UNITS.test(units) || (id !== null && !HASH.test(id))) return null;
		seen.push({ ...ASSETS[key], id, units, confirmed: id !== null });
	}
	return seen;
}

/**
 * The service's answer about one invoice, checked. An answer of another shape
 * counts as no answer: nothing is called paid on a guess.
 *
 * @param {any} answer
 * @returns {PaymentPageState}
 */
export function paymentPageState(answer) {
	const payments = answer?.payments;
	const others = assetTransactions(answer?.assetPayments ?? []);
	if (
		!others ||
		!STATES.includes(answer?.state) ||
		!Array.isArray(payments) ||
		!payments.every((p) => TXID.test(p?.txid) && Number.isSafeInteger(p?.sats) && p.sats > 0)
	) {
		throw new PayoutError('UNREACHABLE', 'the answer names no state');
	}
	const settled = answer.state === 'paid' ? new Date(answer.settledAt ?? NaN) : null;
	return {
		state: answer.state,
		settledAt: settled && !Number.isNaN(settled.getTime()) ? settled.toISOString() : null,
		transactions: [
			...payments.map((p) => ({
				network: 'bitcoin',
				id: p.txid,
				units: String(p.sats),
				confirmed: Number(p.confirmations) > 0
			})),
			...others
		],
		...(answer.verdict === 'paid-elsewhere' ? { elsewhere: true } : {})
	};
}

/** The payment the service confirmed for this invoice, as kept beside it. @param {any} invoice */
export const servicePaymentOf = (invoice) =>
	(Array.isArray(invoice?.payments) ? invoice.payments : []).find(fromPayoutService) ?? null;

/**
 * What a payment the service confirmed was made in, or '' when its
 * transactions do not say, or say two things.
 *
 * @param {import('@le-space/invoice/payments').Payment | null} payment
 */
export function paidIn(payment) {
	const assets = new Set(
		(payment?.transactions ?? []).map((t) => t.asset ?? networkOf(t.network)?.name ?? '')
	);
	return assets.size === 1 ? [...assets][0] : '';
}

/**
 * Whether there is something to ask the service about an invoice: it has a
 * payment page, and nobody has told yet that it was paid. A cancelled one is
 * asked only when somebody opens it (`cancelled`), not with all the others.
 *
 * @param {any} invoice upgraded, with `cancelledBy` folded in
 * @param {{ cancelled?: boolean, day?: string }} [options]
 */
export function isAwaitingPaymentPage(invoice, { cancelled = false, day = today() } = {}) {
	if (invoice?.state !== 'issued' || !invoice.paymentPage?.token) return false;
	if (servicePaymentOf(invoice)) return false;
	if (invoice.cancelledBy) return cancelled;
	const payment = paymentOf(invoice, day);
	return payment !== null && payment.status !== 'paid';
}

/**
 * Ask the service about one invoice, and keep the payment once it says that
 * the page was paid: the amount the page asked for, on the day the service
 * settled it, named by its (first) transaction.
 *
 * @param {{ invoices: any }} store
 * @param {any} invoice issued, with `paymentPage`
 * @param {{ status: (token: string) => Promise<any> }} client of the service the page is at
 * @param {{ now?: () => Date }} [options]
 * @returns {Promise<PaymentPageState>}
 */
export async function askPaymentPage(store, invoice, client, options) {
	return keepAnswer(store, invoice, await client.status(invoice.paymentPage.token), options);
}

/**
 * What the service said about an invoice's page, checked; a payment it
 * confirms is kept.
 *
 * @param {{ invoices: any }} store
 * @param {any} invoice
 * @param {any} answer
 * @param {{ now?: () => Date }} [options]
 */
async function keepAnswer(store, invoice, answer, { now = () => new Date() } = {}) {
	const page = paymentPageState(answer);
	const amount = paymentPageRequest(invoice, invoice.number)?.amountCents;
	if (page.state !== 'paid' || !amount) return page;
	const at = now();
	const transactions = page.transactions.flatMap(({ network, asset, id, units }) =>
		id === null ? [] : [{ network, ...(asset ? { asset } : {}), id, units }]
	);
	await updatePayments(store, invoice.id, (payments) =>
		applyPayment(
			payments.filter((payment) => !fromPayoutService(payment)),
			{
				paidOn: today(page.settledAt ? new Date(page.settledAt) : at),
				units: String(amount),
				reference: {
					system: PAYOUT_SERVICE,
					id: transactions[0]?.id ?? invoice.paymentPage.token
				},
				recordedAt: at.toISOString(),
				transactions
			}
		)
	);
	return page;
}

/**
 * What the service has to be told about an invoice's page, after what other
 * apps reported or a person entered: nothing (null), that the invoice was paid another way
 * (`paidElsewhere`), or that this no longer holds (`reopen`). Only the whole
 * amount closes a page, and only a page these books had closed is opened
 * again: books restored from an older backup may not know the payment yet.
 *
 * @param {any} invoice upgraded, with `cancelledBy` folded in
 * @param {boolean} closed whether these books had the page closed
 * @param {string} [day]
 * @returns {PaymentPageStep | null}
 */
export function paymentPageStep(invoice, closed, day = today()) {
	if (invoice?.state !== 'issued' || !invoice.paymentPage?.token) return null;
	if (servicePaymentOf(invoice)) return null;
	const payment = paymentOf(invoice, day);
	if (!payment) return null;
	if (payment.status === 'paid') return closed ? null : 'paidElsewhere';
	return closed ? 'reopen' : null;
}

/**
 * Take one such step at the service, and keep what came of it. A page that is
 * not closed because bitcoin are there is asked about again later; `closed`
 * says how it stands after this.
 *
 * @param {{ invoices: any, settings: any }} store
 * @param {any} invoice issued, with `paymentPage`
 * @param {Pick<import('./payout.js').PayoutClient, PaymentPageStep>} client of the service the page is at
 * @param {PaymentPageStep} step
 * @param {{ now?: () => Date }} [options]
 * @returns {Promise<{ page: PaymentPageState, closed: boolean }>}
 */
export async function takePaymentPageStep(store, invoice, client, step, options = {}) {
	const answer = await client[step](invoice.paymentPage.token);
	const page = await keepAnswer(store, invoice, answer, options);
	const closed = step === 'paidElsewhere' && page.state === 'cancelled';
	const key = `${CLOSED_PAGE_PREFIX}${invoice.id}`;
	if (closed || (await getSetting(store.settings, key))) {
		const at = (options.now?.() ?? new Date()).toISOString();
		await setSetting(store.settings, key, closed ? { at } : null);
	}
	return { page, closed };
}

/**
 * The ids of the invoices whose pages these books had closed.
 *
 * @param {import('./store/repository.js').Collection} settings
 * @returns {Promise<Record<string, true>>}
 */
export async function closedPages(settings) {
	const records = await settings.list({
		where: (r) => typeof r.key === 'string' && r.key.startsWith(CLOSED_PAGE_PREFIX) && r.value
	});
	return Object.fromEntries(records.map((r) => [r.key.slice(CLOSED_PAGE_PREFIX.length), true]));
}

/** The public block explorers, by network. */
const EXPLORERS = /** @type {Record<string, string>} */ ({
	bitcoin: 'https://mempool.space/tx/',
	base: 'https://basescan.org/tx/'
});

/**
 * Where anybody can look a transaction up, or null for a network this app
 * knows no explorer for.
 *
 * @param {{ network: string, id: string }} transaction
 */
export const transactionUrl = ({ network, id }) =>
	Object.hasOwn(EXPLORERS, network) ? `${EXPLORERS[network]}${id}` : null;

/** A transaction's id, short enough for a line. @param {string} id */
export const shortTransaction = (id) => `${id.slice(0, 8)}…${id.slice(-8)}`;
