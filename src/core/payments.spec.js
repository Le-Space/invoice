import { describe, expect, it } from 'vitest';
import {
	BY_HAND,
	PAYOUT_SERVICE,
	applyPayment,
	decimalToUnits,
	dueOn,
	fromHand,
	isDay,
	paidUnits,
	paymentState,
	paymentStatus,
	toldTwice,
	unitsToDecimal
} from './payments.js';

const ref = (/** @type {string} */ id) => ({ system: 'belege', id });

describe('payments on an issued invoice', () => {
	it('read and write decimal strings in whole units, never floats', () => {
		expect(decimalToUnits('119.00', 2)).toBe('11900');
		expect(decimalToUnits('119', 2)).toBe('11900');
		expect(decimalToUnits('0.1', 2)).toBe('10');
		expect(decimalToUnits('12.500000', 6)).toBe('12500000');
		for (const bad of ['119.001', '-1.00', '1,00', '1e3', ' 1', '', '.5']) {
			expect(decimalToUnits(bad, 2)).toBeNull();
		}
		expect(decimalToUnits(119, 2)).toBeNull();
		expect(unitsToDecimal('11900', 2)).toBe('119.00');
		expect(unitsToDecimal('5', 2)).toBe('0.05');
		expect(unitsToDecimal(-11900n, 2)).toBe('-119.00');
		expect(unitsToDecimal('14875000', 6)).toBe('14.875000');
		expect(unitsToDecimal('7', 0)).toBe('7');
	});

	it('know a day when they see one', () => {
		expect(isDay('2026-09-12')).toBe(true);
		expect(isDay('2026-02-30')).toBe(false);
		expect(isDay('2026-9-12')).toBe(false);
		expect(isDay(null)).toBe(false);
	});

	it('add, replace and remove a payment by its reference', () => {
		let payments = applyPayment([], { paidOn: '2026-09-12', units: '5000', reference: ref('A') });
		payments = applyPayment(payments, { paidOn: '2026-09-10', units: '2000', reference: ref('B') });
		expect(payments.map((p) => p.reference.id)).toEqual(['B', 'A']);
		expect(paidUnits(payments)).toBe(7000n);

		payments = applyPayment(payments, { paidOn: '2026-09-13', units: '6000', reference: ref('A') });
		expect(payments).toHaveLength(2);
		expect(paidUnits(payments)).toBe(8000n);

		payments = applyPayment(payments, { paidOn: null, reference: ref('B') });
		expect(payments).toEqual([
			{ paidOn: '2026-09-13', units: '6000', reference: { system: 'belege', id: 'A' } }
		]);
		// Another system's reference with the same id is another payment.
		payments = applyPayment(payments, {
			paidOn: '2026-09-14',
			units: '1',
			reference: { system: 'other', id: 'A' }
		});
		expect(payments).toHaveLength(2);
	});

	it('say whether an invoice is open, part paid, paid or overpaid', () => {
		expect(paymentState('11900', '0')).toBe('open');
		expect(paymentState('11900', '5000')).toBe('partially-paid');
		expect(paymentState('11900', '11900')).toBe('paid');
		expect(paymentState('11900', '12000')).toBe('overpaid');
	});

	it('tell the screens paid, part paid, overdue or open', () => {
		const invoice = { issueDate: '2026-09-01', paymentTermsDays: 14, payments: [] };
		expect(dueOn(invoice)).toBe('2026-09-15');
		expect(dueOn({ issueDate: '2026-09-01' })).toBe('');
		expect(paymentStatus(invoice, '11900', '2026-09-15')).toEqual({
			status: 'open',
			paidOn: null
		});
		expect(paymentStatus(invoice, '11900', '2026-09-16').status).toBe('overdue');

		const part = {
			...invoice,
			payments: [{ paidOn: '2026-09-05', units: '5000', reference: ref('A') }]
		};
		expect(paymentStatus(part, '11900', '2026-09-10').status).toBe('partially-paid');
		expect(paymentStatus(part, '11900', '2026-09-20').status).toBe('overdue');

		const paid = {
			...invoice,
			payments: [...part.payments, { paidOn: '2026-09-20', units: '6900', reference: ref('B') }]
		};
		expect(paymentStatus(paid, '11900', '2026-10-01')).toEqual({
			status: 'paid',
			paidOn: '2026-09-20'
		});
		// Paid on the day the money was enough, whatever came after it.
		const over = {
			...invoice,
			payments: [...paid.payments, { paidOn: '2026-09-25', units: '100', reference: ref('C') }]
		};
		expect(paymentStatus(over, '11900', '2026-10-01').paidOn).toBe('2026-09-20');
	});

	it('count money the payout service and another app both told of only once', () => {
		const transactions = [
			{ network: /** @type {const} */ ('bitcoin'), id: 'ab'.repeat(32), units: '150000' }
		];
		const service = applyPayment([], {
			paidOn: '2026-09-05',
			units: '11900',
			reference: { system: PAYOUT_SERVICE, id: 'ab'.repeat(32) },
			transactions
		});
		expect(service[0].transactions).toEqual(transactions);
		expect(paidUnits(service)).toBe(11900n);
		expect(toldTwice(service)).toBe(false);

		// The euros arrive days later, less the costs, and Belege links them.
		const both = applyPayment(service, {
			paidOn: '2026-09-09',
			units: '11850',
			reference: ref('A')
		});
		expect(paidUnits(both)).toBe(11900n);
		expect(toldTwice(both)).toBe(true);
		const invoice = { issueDate: '2026-09-01', paymentTermsDays: 14, payments: both };
		expect(paymentStatus(invoice, '11900', '2026-10-01')).toEqual({
			status: 'paid',
			paidOn: '2026-09-05'
		});

		// Several payments of one app still add up, and the larger side counts.
		const more = applyPayment(both, { paidOn: '2026-09-10', units: '100', reference: ref('B') });
		expect(paidUnits(more)).toBe(11950n);
		expect(toldTwice([])).toBe(false);
		expect(toldTwice([{ paidOn: '2026-09-09', units: '1', reference: ref('A') }])).toBe(false);
	});

	it('count an entry made by hand once beside what the others tell', () => {
		// A part reported, and then the person marks the invoice as paid.
		const part = applyPayment([], { paidOn: '2026-09-05', units: '5000', reference: ref('A') });
		const marked = applyPayment(part, {
			paidOn: '2026-09-08',
			units: '11900',
			reference: BY_HAND,
			recordedAt: '2026-09-09T10:00:00.000Z'
		});
		expect(marked.map(fromHand)).toEqual([false, true]);
		expect(paidUnits(marked)).toBe(11900n);
		expect(toldTwice(marked)).toBe(true);
		const invoice = { issueDate: '2026-09-01', paymentTermsDays: 14, payments: marked };
		expect(paymentStatus(invoice, '11900', '2026-10-01')).toEqual({
			status: 'paid',
			paidOn: '2026-09-08'
		});

		// The rest is reported too, and the payment page was paid as well: three
		// sources, and still the largest counts.
		const all = [
			{ paidOn: '2026-09-08', units: '6900', reference: ref('B') },
			{
				paidOn: '2026-09-09',
				units: '11900',
				reference: { system: PAYOUT_SERVICE, id: 'ab'.repeat(32) }
			}
		].reduce(applyPayment, marked);
		expect(all).toHaveLength(4);
		expect(paidUnits(all)).toBe(11900n);

		// One entry: a second one replaces it, and taking it back leaves the others.
		const moved = applyPayment(all, { paidOn: '2026-09-07', units: '11900', reference: BY_HAND });
		expect(moved.filter(fromHand)).toEqual([
			{ paidOn: '2026-09-07', units: '11900', reference: { system: 'by-hand', id: 'paid' } }
		]);
		expect(applyPayment(marked, { paidOn: null, reference: BY_HAND })).toEqual(part);
		expect(toldTwice([moved.find(fromHand)])).toBe(false);
	});
});
