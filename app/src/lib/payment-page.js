// Whether an invoice's payment page was paid: the payout service knows and tells
// nobody by itself, so the app asks it. What it confirmed is kept beside the
// invoice like a payment another app reported, with its transactions.

import { PAYOUT_SERVICE, applyPayment, fromPayoutService } from '@le-space/invoice/payments';

import { paymentOf, today, updatePayments } from './invoices.js';
import { PayoutError, paymentPageRequest } from './payout.js';

/**
 * @typedef {{ network: 'bitcoin', id: string, units: string, confirmed: boolean }} SeenTransaction
 * @typedef {{
 *   state: 'open' | 'review' | 'paid' | 'cancelled',
 *   settledAt: string | null,
 *   transactions: SeenTransaction[]
 * }} PaymentPageState
 */

const STATES = ['open', 'review', 'paid', 'cancelled'];
const TXID = /^[0-9a-f]{64}$/;

/**
 * The service's answer about one invoice, checked. An answer of another shape
 * counts as no answer: nothing is called paid on a guess.
 *
 * @param {any} answer
 * @returns {PaymentPageState}
 */
export function paymentPageState(answer) {
	const payments = answer?.payments;
	if (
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
		transactions: payments.map((p) => ({
			network: 'bitcoin',
			id: p.txid,
			units: String(p.sats),
			confirmed: Number(p.confirmations) > 0
		}))
	};
}

/** The payment the service confirmed for this invoice, as kept beside it. @param {any} invoice */
export const servicePaymentOf = (invoice) =>
	(Array.isArray(invoice?.payments) ? invoice.payments : []).find(fromPayoutService) ?? null;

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
export async function askPaymentPage(store, invoice, client, { now = () => new Date() } = {}) {
	const page = paymentPageState(await client.status(invoice.paymentPage.token));
	const amount = paymentPageRequest(invoice, invoice.number)?.amountCents;
	if (page.state !== 'paid' || !amount) return page;
	const at = now();
	await updatePayments(store, invoice.id, (payments) =>
		applyPayment(
			payments.filter((payment) => !fromPayoutService(payment)),
			{
				paidOn: today(page.settledAt ? new Date(page.settledAt) : at),
				units: String(amount),
				reference: {
					system: PAYOUT_SERVICE,
					id: page.transactions[0]?.id ?? invoice.paymentPage.token
				},
				recordedAt: at.toISOString(),
				transactions: page.transactions.map(({ network, id, units }) => ({ network, id, units }))
			}
		)
	);
	return page;
}

/** Where anybody can look a transaction up. @param {string} id */
export const transactionUrl = (id) => `https://mempool.space/tx/${id}`;

/** A transaction's id, short enough for a line. @param {string} id */
export const shortTransaction = (id) => `${id.slice(0, 8)}…${id.slice(-8)}`;
