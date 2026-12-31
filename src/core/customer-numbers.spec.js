// Which number a customer has, and which is free, read from the invoices.
// Made-up data throughout.
import { describe, expect, it } from 'vitest';
import {
	CUSTOMER_NUMBER_MAX,
	customerNumber,
	knownNumber,
	nextCustomerNumber,
	numberForCustomer,
	numberTakenBy,
	numberedCustomers,
	sameCustomer
} from './customer-numbers.js';

const CLOUD = {
	name: 'Wolkenfabrik Hosting GmbH',
	address: 'Musterstraße 1\n12345 Musterstadt',
	vatId: 'DE000000000'
};
const ERIKA = { name: 'Erika Mustermann', address: 'Beispielweg 2\n54321 Beispielstadt' };

/** @param {Record<string, any>} customer @param {string} [invoice] */
const entry = (customer, invoice = '') => ({ customer, number: customer.number, invoice });
/** @param {string[]} numbers newest first */
const having = (...numbers) =>
	numbers.map((number, i) => entry({ name: `Kunde ${i}`, address: `Weg ${i}`, number }));

describe('customerNumber', () => {
	it('trims, and takes what is none for none', () => {
		expect(customerNumber(' K-1001 ')).toBe('K-1001');
		for (const none of ['', '  ', undefined, null, 10042, 'a\nb']) {
			expect(customerNumber(none)).toBe('');
		}
		expect(customerNumber('9'.repeat(CUSTOMER_NUMBER_MAX))).toHaveLength(CUSTOMER_NUMBER_MAX);
		expect(customerNumber('9'.repeat(CUSTOMER_NUMBER_MAX + 1))).toBe('');
	});
});

describe('sameCustomer', () => {
	it('is sure of the same card, whatever it says by now', () => {
		const contact = { book: 'buch', ref: 'k2v8' };
		expect(
			sameCustomer(
				{ ...CLOUD, contact },
				{ name: 'Wolkenfabrik SE', vatId: 'DE111111111', contact }
			)
		).toBe('sure');
		expect(
			sameCustomer({ name: 'A', contact }, { name: 'B', contact: { ...contact, book: 'anderes' } })
		).toBeNull();
	});

	it('is sure of the same VAT ID, however it is typed, and of no other', () => {
		expect(sameCustomer(CLOUD, { name: 'Wolkenfabrik', vatId: 'de 000 000 000' })).toBe('sure');
		expect(sameCustomer(CLOUD, { ...CLOUD, vatId: 'DE111111111' })).toBeNull();
	});

	it('is sure of the same name at the same address, written in one line or in two', () => {
		expect(
			sameCustomer(CLOUD, {
				name: 'wolkenfabrik  hosting GmbH',
				address: 'Musterstraße 1, 12345 Musterstadt'
			})
		).toBe('sure');
	});

	it('takes the name alone for likely only', () => {
		expect(sameCustomer(ERIKA, { ...ERIKA, address: 'Neuer Weg 3\n54321 Beispielstadt' })).toBe(
			'maybe'
		);
		expect(sameCustomer(ERIKA, { name: ERIKA.name })).toBe('maybe');
	});

	it('never takes two without a name for one', () => {
		expect(sameCustomer({ name: '', address: '' }, { name: ' ', address: '' })).toBeNull();
		expect(sameCustomer(null, ERIKA)).toBeNull();
	});
});

describe('numberedCustomers', () => {
	it('reads issued invoices and drafts, and not the draft being written', () => {
		const customer = { ...ERIKA, number: ' 10042 ' };
		const read = numberedCustomers(
			[
				{ id: 'd', state: 'draft', customer: { ...CLOUD, number: '10043' } },
				{ id: 'c', state: 'draft', customer },
				{ id: 'b', state: 'issued', number: '2026-002', customer: CLOUD },
				{ id: 'a', state: 'issued', number: '2026-001', customer },
				{ id: 'e', state: 'issued', kind: 'eigenbeleg', number: 'EB-1' }
			],
			'd'
		);
		expect(read.map(({ number, invoice }) => [number, invoice])).toEqual([
			['10042', ''],
			['10042', '2026-001']
		]);
	});

	it('leaves out a Storno, which repeats a number that may have changed since', () => {
		const books = [
			{ id: 'c', state: 'issued', number: '3', cancels: '1', customer: { ...ERIKA, number: '7' } },
			{ id: 'b', state: 'issued', number: '2', customer: { ...ERIKA, number: '10042' } },
			{ id: 'a', state: 'issued', number: '1', customer: { ...ERIKA, number: '7' } }
		];
		expect(knownNumber(ERIKA, numberedCustomers(books))?.number).toBe('10042');
	});

	it('leaves out what an app proposed until it is issued', () => {
		const proposed = {
			id: 'p',
			proposal: { label: 'KI' },
			customer: { ...ERIKA, number: '999999' }
		};
		expect(numberedCustomers([{ ...proposed, state: 'draft' }])).toEqual([]);
		expect(numberedCustomers([{ ...proposed, state: 'issued', number: '2026-001' }])).toHaveLength(
			1
		);
	});
});

describe('knownNumber', () => {
	it('takes the newest invoice to the customer, a sure one before a likely one', () => {
		const books = [
			entry({ ...ERIKA, address: 'Neuer Weg 3', number: '3' }, '2026-003'),
			entry({ ...ERIKA, number: '2' }, '2026-002'),
			entry({ ...ERIKA, number: '1' }, '2026-001')
		];
		expect(knownNumber(ERIKA, books)).toMatchObject({
			number: '2',
			invoice: '2026-002',
			sure: true
		});
		expect(knownNumber({ name: ERIKA.name }, books)).toMatchObject({ number: '3', sure: false });
		expect(knownNumber(CLOUD, books)).toBeNull();
	});
});

describe('numberTakenBy', () => {
	const books = [
		entry({ ...CLOUD, number: 'K-7' }, '2026-002'),
		entry({ ...ERIKA, number: '8' }, '2026-001')
	];

	it('names who else has the number', () => {
		expect(numberTakenBy({ ...ERIKA, number: 'k-7' }, books)?.customer.name).toBe(CLOUD.name);
	});

	it('says nothing of a free number, and of one the customer had before', () => {
		expect(numberTakenBy({ ...ERIKA, number: '9' }, books)).toBeNull();
		expect(numberTakenBy({ ...ERIKA, number: '' }, books)).toBeNull();
		expect(numberTakenBy({ ...ERIKA, number: '8' }, books)).toBeNull();
		expect(numberTakenBy({ name: ERIKA.name, number: '8' }, books)).toBeNull();
	});
});

describe('nextCustomerNumber', () => {
	it.each([
		[['10042', '10041'], '10043'],
		[['10041', '10042', '10041'], '10043'],
		[['K-0099'], 'K-0100'],
		[['0009', '0008'], '0010'],
		[['999'], '1000'],
		[['2026/7'], '2026/8']
	])('counts on from %j to %s', (numbers, next) => {
		expect(nextCustomerNumber(having(...numbers))).toBe(next);
	});

	it('goes on in the series most customers have, of two the newer', () => {
		expect(nextCustomerNumber(having('7', 'K-1002', 'K-1001'))).toBe('K-1003');
		expect(nextCustomerNumber(having('7', 'K-1001'))).toBe('8');
	});

	it('leaves the first number to a person', () => {
		expect(nextCustomerNumber([])).toBeNull();
		expect(nextCustomerNumber(having('WOLKE'))).toBeNull();
	});

	it('never counts past what is exact or fits', () => {
		// The digits before the last fifteen stay as they are written.
		expect(nextCustomerNumber(having('1000000000000000005'))).toBe('1000000000000000006');
		expect(nextCustomerNumber(having('1999999999999999'))).toBeNull();
		expect(nextCustomerNumber(having(`K-${'9'.repeat(15)}`))).toBe(`K-1${'0'.repeat(15)}`);
		expect(nextCustomerNumber(having(`${'K'.repeat(CUSTOMER_NUMBER_MAX - 1)}9`))).toBeNull();
	});
});

describe('numberForCustomer', () => {
	const books = [
		entry({ ...CLOUD, number: '10001' }, '2026-001'),
		entry({ ...ERIKA, number: '10002' }, '2026-002')
	];
	const NEW = { name: 'Beispiel GmbH', address: 'Beispielallee 5\n12345 Musterstadt' };

	it('gives a customer their number, whatever stood there', () => {
		expect(numberForCustomer({ ...ERIKA, number: '' }, books)).toBe('10002');
		expect(numberForCustomer({ ...ERIKA, number: '10001' }, books, { card: '55' })).toBe('10002');
	});

	it('takes the card’s number for a customer the books do not know', () => {
		expect(numberForCustomer({ ...NEW, number: '10001' }, books, { card: ' 77 ' })).toBe('77');
		expect(numberForCustomer({ ...NEW, number: '' }, books, { card: 'x'.repeat(99) })).toBe('');
	});

	it('never hands the number of one customer to the next', () => {
		const other = { name: 'Andere AG', address: 'Weg 1' };
		expect(numberForCustomer({ ...NEW, number: '10003' }, books)).toBe('');
		expect(numberForCustomer({ ...NEW, number: '10003' }, books, { before: other })).toBe('');
	});

	it('leaves a number typed for this customer, or before there was one', () => {
		const typed = { ...NEW, number: '10003' };
		expect(numberForCustomer(typed, books, { before: { name: ' ' } })).toBe('10003');
		expect(numberForCustomer(typed, books, { before: { name: NEW.name } })).toBe('10003');
		// unless it is somebody else's
		expect(numberForCustomer({ ...NEW, number: '10001' }, books, { before: { name: '' } })).toBe(
			''
		);
	});

	it('sets none that is only likely', () => {
		expect(numberForCustomer({ name: ERIKA.name, address: 'Neuer Weg 3', number: '' }, books)).toBe(
			''
		);
	});
});
