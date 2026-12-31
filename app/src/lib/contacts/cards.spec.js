// The address book's answers as this app reads them, and a card as it
// becomes a draft's customer. Made-up data throughout.
import { describe, expect, it } from 'vitest';
import { emptyDraft } from '@le-space/invoice/records';
import {
	ContactsAnswerError,
	EXTRA_KEYS,
	cardOf,
	countryName,
	customerFromCard,
	customerNumberOf,
	fillCustomer,
	matchLine,
	searchAnswerOf,
	searchQuery
} from './cards.js';
import { CARDS } from './fake-address-book.spec-helpers.js';

const BOOK = '12D3KooWExampleAddressBookPeer';

describe('searchQuery', () => {
	it('sends 2 to 100 characters, trimmed, in NFC', () => {
		expect(searchQuery('  mu ')).toBe('mu');
		expect(searchQuery('m')).toBeNull();
		expect(searchQuery('   ')).toBeNull();
		expect(searchQuery('x'.repeat(100))).toBe('x'.repeat(100));
		expect(searchQuery('x'.repeat(101))).toBeNull();
		// "ü" as u + combining diaeresis is one character in NFC
		expect(searchQuery('mü')).toBe('mü');
	});

	it('counts characters, not UTF-16 units', () => {
		expect(searchQuery('😀')).toBeNull();
		expect(searchQuery('😀😀')).toBe('😀😀');
	});

	it('sends no control characters and nothing that is not a string', () => {
		expect(searchQuery('mu\nster')).toBeNull();
		expect(searchQuery(/** @type {any} */ (42))).toBeNull();
	});
});

describe('searchAnswerOf', () => {
	it('takes matches with ref, name, organization and city, and nothing else of a card', () => {
		const answer = searchAnswerOf({
			cards: [
				{
					ref: 'k2v8d3f1q9',
					name: 'Erika Mustermann',
					organization: 'Beispiel GmbH',
					city: 'Musterstadt',
					emails: ['x']
				},
				{ ref: 'p7c0x4m2n5', organization: 'Muster & Co. KG' }
			],
			more: true
		});
		expect(answer).toEqual({
			cards: [
				{
					ref: 'k2v8d3f1q9',
					name: 'Erika Mustermann',
					organization: 'Beispiel GmbH',
					city: 'Musterstadt'
				},
				{ ref: 'p7c0x4m2n5', organization: 'Muster & Co. KG' }
			],
			more: true
		});
	});

	it('reads a missing `more` as false and no matches as an empty list', () => {
		expect(searchAnswerOf({ cards: [] })).toEqual({ cards: [], more: false });
	});

	it.each([
		['no object', null],
		['no list', { cards: 'x' }],
		[
			'more than ten',
			{ cards: Array.from({ length: 11 }, (_, i) => ({ ref: `r${i}`, name: 'A' })) }
		],
		['a bad ref', { cards: [{ ref: 'has space', name: 'A' }] }],
		['a ref over 64 characters', { cards: [{ ref: 'a'.repeat(65), name: 'A' }] }],
		[
			'a ref twice',
			{
				cards: [
					{ ref: 'a', name: 'A' },
					{ ref: 'a', name: 'B' }
				]
			}
		],
		['neither name nor organization', { cards: [{ ref: 'a', city: 'Musterstadt' }] }],
		['a name over 200 characters', { cards: [{ ref: 'a', name: 'x'.repeat(201) }] }],
		['a control character', { cards: [{ ref: 'a', name: 'Erika\u0007' }] }],
		['a name that is no string', { cards: [{ ref: 'a', name: 7 }] }],
		['`more` that is no boolean', { cards: [], more: 'yes' }]
	])('refuses an answer with %s', (_, answer) => {
		expect(() => searchAnswerOf(answer)).toThrow(ContactsAnswerError);
	});

	it('refuses more matches than asked for', () => {
		expect(() =>
			searchAnswerOf(
				{
					cards: [
						{ ref: 'a', name: 'A' },
						{ ref: 'b', name: 'B' }
					]
				},
				1
			)
		).toThrow(ContactsAnswerError);
	});
});

describe('cardOf', () => {
	it('takes a card in the spec’s form', () => {
		const card = cardOf(structuredClone(CARDS[0]));
		expect(card.ref).toBe('k2v8d3f1q9');
		expect(card.addresses[1]).toEqual({
			label: 'work',
			street: 'Musterstraße 1',
			postalCode: '12345',
			city: 'Musterstadt',
			country: 'DE'
		});
		expect(card.extras.map((it) => it.key)).toEqual([EXTRA_KEYS.vatId, EXTRA_KEYS.buyerReference]);
	});

	it('treats an unknown label as other and leaves out unknown members', () => {
		const card = cardOf({
			ref: 'a',
			organization: 'Beispiel GmbH',
			addresses: [{ label: 'office', city: 'Musterstadt', planet: 'Erde' }],
			emails: [{ label: 'billing', value: 'rechnung@beispiel.example' }],
			phones: [],
			extras: [],
			birthday: '1970-01-01'
		});
		expect(card).toEqual({
			ref: 'a',
			organization: 'Beispiel GmbH',
			addresses: [{ label: 'other', city: 'Musterstadt' }],
			emails: [{ label: 'other', value: 'rechnung@beispiel.example' }],
			phones: [],
			extras: []
		});
	});

	it('counts a country that is no ISO code as absent, so the person is asked', () => {
		const card = cardOf({
			ref: 'a',
			name: 'Erika Mustermann',
			addresses: [{ label: 'work', city: 'Musterstadt', country: 'Deutschland' }],
			emails: [],
			phones: [],
			extras: []
		});
		expect(card.addresses[0]).toEqual({ label: 'work', city: 'Musterstadt' });
	});

	it.each([
		['no ref', { name: 'A', addresses: [], emails: [], phones: [], extras: [] }],
		[
			'no name or organization',
			{ ref: 'a', title: 'Einkauf', addresses: [], emails: [], phones: [], extras: [] }
		],
		['no list of addresses', { ref: 'a', name: 'A', emails: [], phones: [], extras: [] }],
		[
			'six addresses',
			{
				ref: 'a',
				name: 'A',
				addresses: Array(6).fill({ label: 'work', city: 'X' }),
				emails: [],
				phones: [],
				extras: []
			}
		],
		[
			'eleven extras',
			{
				ref: 'a',
				name: 'A',
				addresses: [],
				emails: [],
				phones: [],
				extras: Array(11).fill({ key: 'k', value: 'v' })
			}
		],
		[
			'an e-mail without value',
			{ ref: 'a', name: 'A', addresses: [], emails: [{ label: 'work' }], phones: [], extras: [] }
		],
		[
			'a postal code over 20 characters',
			{
				ref: 'a',
				name: 'A',
				addresses: [{ label: 'work', postalCode: '1'.repeat(21) }],
				emails: [],
				phones: [],
				extras: []
			}
		],
		[
			'an extra without key',
			{ ref: 'a', name: 'A', addresses: [], emails: [], phones: [], extras: [{ value: 'v' }] }
		]
	])('refuses a card with %s', (_, answer) => {
		expect(() => cardOf(answer)).toThrow(ContactsAnswerError);
	});
});

describe('customerFromCard', () => {
	it('fills an organization’s customer from its work address and extra fields', () => {
		expect(customerFromCard(cardOf(structuredClone(CARDS[0])), { book: BOOK })).toEqual({
			name: 'Beispiel GmbH',
			address: 'Erika Mustermann\nMusterstraße 1\n12345 Musterstadt',
			vatId: 'DE000000000',
			email: 'rechnung@beispiel.example',
			buyerReference: 'PO-0000-01',
			postcode: '12345',
			city: 'Musterstadt',
			country: 'DE',
			contact: { book: BOOK, ref: 'k2v8d3f1q9' }
		});
	});

	it('names the country in the address when it is not the issuer’s', () => {
		const customer = customerFromCard(cardOf(structuredClone(CARDS[2])), { book: BOOK });
		expect(customer.name).toBe('Jean Müller');
		expect(customer.address).toBe(`1 rue de l’Exemple\n75000 Paris\n${countryName('FR')}`);
		expect(customer.country).toBe('FR');
		// the issuer in France: no country line
		expect(
			customerFromCard(cardOf(structuredClone(CARDS[2])), { book: BOOK, homeCountry: 'FR' }).address
		).toBe('1 rue de l’Exemple\n75000 Paris');
	});

	it('leaves the country empty when the card does not say, and the rest empty when it has none', () => {
		const customer = customerFromCard(cardOf(structuredClone(CARDS[1])), { book: BOOK });
		expect(customer).toMatchObject({
			name: 'Muster & Co. KG',
			address: 'Beispielweg 7\n54321 Beispielhausen',
			country: '',
			email: '',
			vatId: '',
			buyerReference: ''
		});
	});

	it('makes the name from its parts when the card has no full name', () => {
		const card = cardOf({
			ref: 'a',
			givenName: 'Max',
			familyName: 'Mustermann',
			addresses: [],
			emails: [],
			phones: [],
			extras: []
		});
		expect(customerFromCard(card, { book: BOOK })).toMatchObject({
			name: 'Max Mustermann',
			address: ''
		});
	});
});

describe('fillCustomer', () => {
	it('replaces what the card says, keeps the customer number and format, and keeps the card’s ref', () => {
		const draft = emptyDraft({
			customer: {
				number: 'K-0042',
				eInvoice: 'xrechnung',
				name: 'Vorher AG',
				vatId: 'DE111111111',
				buyerReference: 'alt'
			}
		});
		const customer = fillCustomer(draft.customer, cardOf(structuredClone(CARDS[2])), {
			book: BOOK
		});
		expect(customer).toMatchObject({
			number: 'K-0042',
			eInvoice: 'xrechnung',
			name: 'Jean Müller',
			// nothing of the customer before stays behind
			vatId: '',
			buyerReference: '',
			contact: { book: BOOK, ref: 'f3j6w1z8b0' }
		});
	});
});

describe('customerNumberOf', () => {
	/** @param {string} value @param {string} [key] */
	const card = (value, key = 'customer-number') => ({ extras: [{ key, value }] });

	it('reads the number a card carries, and none that is no number', () => {
		expect(customerNumberOf(card('10042'))).toBe('10042');
		expect(customerNumberOf(card('10042', 'vat-id'))).toBe('');
		expect(customerNumberOf(card('x'.repeat(200)))).toBe('');
		expect(customerNumberOf({ extras: [] })).toBe('');
	});
});

describe('matchLine', () => {
	it('shows name, organization and city of a match', () => {
		expect(
			matchLine({
				ref: 'a',
				name: 'Erika Mustermann',
				organization: 'Beispiel GmbH',
				city: 'Musterstadt'
			})
		).toBe('Erika Mustermann · Beispiel GmbH · Musterstadt');
		expect(matchLine({ ref: 'b', organization: 'Muster & Co. KG' })).toBe('Muster & Co. KG');
	});
});
