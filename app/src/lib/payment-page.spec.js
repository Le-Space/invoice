// Whether a payment page was paid, asked of the fake payout service the e2e
// specs use, which checks signatures as the real one does. Every key, number,
// amount and transaction is made up.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PAYOUT_SERVICE, applyPayment } from '@le-space/invoice/payments';
import { emptyDraft, emptyLine, issue } from '@le-space/invoice/records';

import { startFakePayout } from '../../e2e/fake-payout.js';
import { alephAddressOf } from './aleph-signer.js';
import { paymentOf, today, updatePayments } from './invoices.js';
import {
	askPaymentPage,
	isAwaitingPaymentPage,
	paymentPageState,
	servicePaymentOf,
	shortTransaction,
	transactionUrl
} from './payment-page.js';
import { paymentPageRequest, payoutClient } from './payout.js';

/** A made-up key: 31 zero bytes and an 11. */
const KEY = Uint8Array.from({ length: 32 }, (_, i) => (i === 31 ? 11 : 0));
const TX = 'ab'.repeat(32);

/** @type {Awaited<ReturnType<typeof startFakePayout>>} */ let fake;
beforeAll(async () => {
	fake = await startFakePayout();
	fake.allow(alephAddressOf(KEY));
});
afterAll(async () => {
	await fake?.close();
});

/** A store with one record, as store/repository.js keeps it. @param {any} record */
function storeWith(record) {
	let kept = record;
	return /** @type {any} */ ({
		invoices: {
			get: async (/** @type {string} */ id) => (id === kept.id ? kept : null),
			put: async (/** @type {any} */ change) => (kept = { ...kept, ...change })
		},
		current: () => kept
	});
}

/** An issued invoice over 119.00 €, registered with the fake. @param {string} number */
async function registered(number) {
	const invoice = issue(
		{
			...emptyDraft({ issueDate: '2026-12-01' }),
			customer: { name: 'Stromwerk Test AG', address: 'Beispielweg 2\n54321 Beispielstadt' },
			lines: [emptyLine({ description: 'Serverbetrieb', unitPrice: '10000' })]
		},
		{
			number,
			issuer: { name: 'Wolkenfabrik Hosting UG', address: 'Musterstraße 1\n12345 Musterstadt' },
			issuedBy: 'did:key:z6MkExample'
		}
	);
	const client = payoutClient({ origin: fake.url, key: KEY });
	const request = /** @type {any} */ (paymentPageRequest(invoice, number));
	const paymentPage = await client.register(request);
	return { client, invoice: /** @type {any} */ ({ ...invoice, id: number, paymentPage }) };
}

describe('the payment page of an issued invoice', () => {
	it('keeps nothing until the service says it was paid, then the payment and its transaction', async () => {
		const { client, invoice } = await registered('2026-00001-001');
		const store = storeWith(invoice);
		const { token } = invoice.paymentPage;

		expect(await askPaymentPage(store, invoice, client)).toEqual({
			state: 'open',
			settledAt: null,
			transactions: []
		});
		fake.see(token, { txid: TX, sats: 150_000 });
		const seen = await askPaymentPage(store, invoice, client);
		expect(seen.transactions).toEqual([
			{ network: 'bitcoin', id: TX, units: '150000', confirmed: false }
		]);
		expect(store.current()).toEqual(invoice);

		fake.pay(token);
		const now = new Date();
		const page = await askPaymentPage(store, invoice, client, { now: () => now });
		expect(page.state).toBe('paid');
		const { payments, ...rest } = store.current();
		expect(rest).toEqual(invoice);
		expect(payments).toEqual([
			{
				paidOn: today(new Date(/** @type {string} */ (page.settledAt))),
				units: '11900',
				reference: { system: PAYOUT_SERVICE, id: TX },
				recordedAt: now.toISOString(),
				transactions: [{ network: 'bitcoin', id: TX, units: '150000' }]
			}
		]);
		expect(paymentOf(store.current(), '2999-01-01')).toMatchObject({
			status: 'paid',
			paid: 11900n
		});

		// Asked again, by another device or after a click: still one payment.
		await askPaymentPage(store, invoice, client);
		expect(store.current().payments).toHaveLength(1);
	});

	it('is asked while nobody told of the whole payment, and for a cancelled invoice only when opened', async () => {
		const { invoice } = await registered('2026-00001-002');
		const day = '2026-12-05';
		expect(isAwaitingPaymentPage(invoice, { day })).toBe(true);
		expect(isAwaitingPaymentPage({ ...invoice, state: 'draft' }, { day })).toBe(false);
		expect(isAwaitingPaymentPage({ ...invoice, paymentPage: undefined }, { day })).toBe(false);

		const reported = (/** @type {string} */ units, system = 'belege') => ({
			...invoice,
			payments: applyPayment([], { paidOn: day, units, reference: { system, id: 'A' } })
		});
		expect(isAwaitingPaymentPage(reported('5000'), { day })).toBe(true);
		expect(isAwaitingPaymentPage(reported('11900'), { day })).toBe(false);

		const cancelled = { ...invoice, cancelledBy: '2026-00001-003' };
		expect(isAwaitingPaymentPage(cancelled, { day })).toBe(false);
		expect(isAwaitingPaymentPage(cancelled, { day, cancelled: true })).toBe(true);
		const told = { ...reported('11900', PAYOUT_SERVICE), cancelledBy: '2026-00001-003' };
		expect(isAwaitingPaymentPage(told, { day, cancelled: true })).toBe(false);
		expect(servicePaymentOf(told)?.units).toBe('11900');
		expect(servicePaymentOf(invoice)).toBeNull();
	});

	it('takes no answer of another shape for a payment', () => {
		const good = { state: 'paid', settledAt: '2026-12-05T10:00:00.000Z', payments: [] };
		expect(paymentPageState(good).state).toBe('paid');
		expect(paymentPageState({ ...good, settledAt: 'soon' }).settledAt).toBeNull();
		for (const bad of [
			null,
			{},
			{ ...good, state: 'bezahlt' },
			{ ...good, payments: undefined },
			{ ...good, payments: [{ txid: 'javascript:alert(1)', sats: 1 }] },
			{ ...good, payments: [{ txid: TX, sats: 1.5 }] }
		]) {
			expect(() => paymentPageState(bad)).toThrow(/names no state/);
		}
	});

	it('loses no payment when two arrive at once', async () => {
		const { invoice } = await registered('2026-00001-004');
		const store = storeWith(invoice);
		const add = (/** @type {string} */ id) =>
			updatePayments(store, invoice.id, (payments) =>
				applyPayment(payments, {
					paidOn: '2026-12-05',
					units: '100',
					reference: { system: 'belege', id }
				})
			);
		await Promise.all([add('A'), add('B'), add('C')]);
		expect(store.current().payments).toHaveLength(3);
	});

	it('links a transaction to a public explorer', () => {
		expect(transactionUrl(TX)).toBe(`https://mempool.space/tx/${TX}`);
		expect(shortTransaction(TX)).toBe('abababab…abababab');
	});
});
