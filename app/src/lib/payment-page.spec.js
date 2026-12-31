// Whether a payment page was paid, asked of the fake payout service the e2e
// specs use, which checks signatures as the real one does. Every key, number,
// amount and transaction is made up.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PAYOUT_SERVICE, applyPayment } from '@le-space/invoice/payments';
import { emptyDraft, emptyLine, issue } from '@le-space/invoice/records';

import { startFakePayout } from '../../e2e/fake-payout.js';
import { alephAddressOf } from './aleph-signer.js';
import { markPaid, paymentOf, takeBackMark, today, updatePayments } from './invoices.js';
import {
	askPaymentPage,
	closedPages,
	isAwaitingPaymentPage,
	paymentPageState,
	paymentPageStep,
	servicePaymentOf,
	shortTransaction,
	takePaymentPageStep,
	transactionUrl
} from './payment-page.js';
import { paymentPageRequest, payoutClient } from './payout.js';
import { memoryCollection } from './store/memory-collection.spec-helpers.js';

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
		settings: memoryCollection(),
		current: () => kept
	});
}

/** The invoice with what another app reported. @param {any} invoice @param {string} units @param {string} [system] */
const reported = (invoice, units, system = 'belege') => ({
	...invoice,
	payments: applyPayment([], {
		paidOn: '2026-12-05',
		units,
		reference: { system, id: 'A' }
	})
});

/** The invoice as the fake service keeps it. @param {any} invoice */
const atService = (invoice) =>
	/** @type {any} */ (fake.invoices().find((i) => i.token === invoice.paymentPage.token));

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

describe('an invoice paid another way', () => {
	const day = '2026-12-06';

	it('only the whole amount, told by somebody else than the service, closes its page', async () => {
		const { invoice } = await registered('2026-00002-001');
		expect(paymentPageStep(invoice, false, day)).toBeNull();
		expect(paymentPageStep(reported(invoice, '11899'), false, day)).toBeNull();
		const paid = reported(invoice, '11900');
		expect(paymentPageStep(paid, false, day)).toBe('paidElsewhere');
		expect(paymentPageStep(reported(invoice, '12000'), false, day)).toBe('paidElsewhere');
		// Done already, nothing to close, or closed by its Storno.
		expect(paymentPageStep(paid, true, day)).toBeNull();
		expect(paymentPageStep({ ...paid, paymentPage: undefined }, false, day)).toBeNull();
		expect(paymentPageStep({ ...paid, cancelledBy: '2026-00002-009' }, false, day)).toBeNull();
		// Paid on the page itself.
		expect(paymentPageStep(reported(invoice, '11900', PAYOUT_SERVICE), false, day)).toBeNull();
		// Taken back: only a page these books had closed opens again.
		expect(paymentPageStep(invoice, true, day)).toBe('reopen');
		expect(paymentPageStep(reported(invoice, '5000'), true, day)).toBe('reopen');
	});

	it('closes the page and remembers it, and opens it again when the payment is taken back', async () => {
		const { client, invoice } = await registered('2026-00002-002');
		const paid = reported(invoice, '11900');
		const store = storeWith(paid);

		const done = await takePaymentPageStep(store, paid, client, 'paidElsewhere');
		expect(done).toMatchObject({ closed: true, page: { state: 'cancelled', elsewhere: true } });
		expect(atService(invoice)).toMatchObject({ state: 'cancelled', verdict: 'paid-elsewhere' });
		expect(await closedPages(store.settings)).toEqual({ [invoice.id]: true });
		// Neither the invoice nor its payments were touched.
		expect(store.current()).toEqual(paid);

		const again = await takePaymentPageStep(store, invoice, client, 'reopen');
		expect(again).toMatchObject({ closed: false, page: { state: 'open' } });
		expect(again.page.elsewhere).toBeUndefined();
		expect(await closedPages(store.settings)).toEqual({});
		expect(atService(invoice)).toMatchObject({ state: 'open', verdict: null });

		await takePaymentPageStep(store, paid, client, 'paidElsewhere');
		expect(await closedPages(store.settings)).toEqual({ [invoice.id]: true });
		expect(await store.settings.list()).toHaveLength(1);
	});

	it('marked as paid by hand: closed, and open again when the mark is taken back', async () => {
		const { client, invoice } = await registered('2026-00002-012');
		const store = storeWith(invoice);
		const marked = await markPaid(store, invoice, '2026-12-05', {
			now: new Date('2026-12-06T12:00:00Z')
		});
		expect(paymentPageStep(marked, false, day)).toBe('paidElsewhere');
		await takePaymentPageStep(store, marked, client, 'paidElsewhere');
		expect(atService(invoice)).toMatchObject({ state: 'cancelled', verdict: 'paid-elsewhere' });

		// Belege reports the transfer too: with the mark gone, it still is paid.
		await updatePayments(store, invoice.id, (payments) =>
			applyPayment(payments, {
				paidOn: '2026-12-05',
				units: '11900',
				reference: { system: 'belege', id: 'A' }
			})
		);
		expect(paymentPageStep(await takeBackMark(store, invoice.id), true, day)).toBeNull();
		await updatePayments(store, invoice.id, () => []);
		expect(paymentPageStep(store.current(), true, day)).toBe('reopen');
		await takePaymentPageStep(store, store.current(), client, 'reopen');
		expect(atService(invoice)).toMatchObject({ state: 'open', verdict: null });
	});

	it('bitcoin that are there stay in view: the page counts as not closed, and is asked again', async () => {
		const { client, invoice } = await registered('2026-00002-003');
		const { token } = invoice.paymentPage;
		const paid = reported(invoice, '11900');
		const store = storeWith(paid);
		fake.see(token, { txid: TX, sats: 150_000 });
		const seen = await takePaymentPageStep(store, paid, client, 'paidElsewhere');
		expect(seen).toMatchObject({ closed: false, page: { state: 'open' } });
		expect(seen.page.transactions).toHaveLength(1);

		fake.review(token);
		const review = await takePaymentPageStep(store, paid, client, 'paidElsewhere');
		expect(review).toMatchObject({ closed: false, page: { state: 'review', elsewhere: true } });
		expect(await closedPages(store.settings)).toEqual({});

		// In a block meanwhile: kept beside the other report, and not added to it.
		fake.pay(token);
		await takePaymentPageStep(store, paid, client, 'paidElsewhere');
		expect(store.current().payments).toHaveLength(2);
		expect(paymentOf(store.current(), day)).toMatchObject({ status: 'paid', paid: 11900n });
		expect(paymentPageStep(store.current(), false, day)).toBeNull();
	});

	it('a service that is away, or from before this, changes nothing and is not told to cancel', async () => {
		const { invoice } = await registered('2026-00002-004');
		const client = payoutClient({ origin: fake.url, key: KEY, timeoutMs: 2000 });
		const paid = reported(invoice, '11900');
		const store = storeWith(paid);
		fake.down();
		try {
			await expect(takePaymentPageStep(store, paid, client, 'paidElsewhere')).rejects.toMatchObject(
				{ code: 'UNREACHABLE' }
			);
		} finally {
			fake.up();
		}
		fake.outdated();
		try {
			await expect(takePaymentPageStep(store, paid, client, 'paidElsewhere')).rejects.toMatchObject(
				{ code: 'NOT_FOUND' }
			);
			// What such a service still knows.
			expect((await askPaymentPage(store, paid, client)).state).toBe('open');
		} finally {
			fake.outdated(false);
		}
		expect(await closedPages(store.settings)).toEqual({});
		expect(store.current()).toEqual(paid);
	});

	it('a page closed this way reads as closed for app versions that do not know the verdict', () => {
		const answer = { state: 'cancelled', verdict: 'paid-elsewhere', settledAt: null, payments: [] };
		expect(paymentPageState(answer)).toMatchObject({ state: 'cancelled', elsewhere: true });
		expect(paymentPageState({ ...answer, verdict: null }).elsewhere).toBeUndefined();
	});
});
