// The card this app adds (added-card.js), against the spec's vectors for
// `add` (Le-Space/ucep-spec test-vectors/contacts-add-v1.json, copied byte for
// byte at e53ccc6): every card the vectors accept passes, every one they
// refuse is refused at the pointer they name, with their reason; and the
// specs' address book (fake-address-book.spec-helpers.js) answers the
// vectors' sequences as the spec says. Made-up data.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
	addAnswerOf,
	addArgsOf,
	cardOfTyped,
	isEmailAddress,
	newCardId,
	typedFieldOf
} from './added-card.js';
import { COUNTRY_CODES, countryChoices, isCountryCode } from './countries.js';
import { EXTRA_KEYS, customerFromCard } from './cards.js';
import { fakeAddressBook } from './fake-address-book.spec-helpers.js';

const read = (/** @type {string} */ name) =>
	JSON.parse(readFileSync(new URL(name, import.meta.url), 'utf8'));
const vectors = read('./contacts-add-v1.json');
const templates = read('./form-templates-v1.json');
const LABELS = { vatId: 'USt-IdNr.', buyerReference: 'Käuferreferenz' };

describe('the spec’s vectors for add', () => {
	it('are the version this app is written after', () => {
		expect(vectors.version).toBe('contacts-add-v1');
		expect(vectors.cards.length).toBeGreaterThan(50);
	});

	for (const vector of vectors.cards.filter((/** @type {any} */ v) => v.expected === 'accepted')) {
		it(`accepts ${vector.name}`, () => {
			const result = addArgsOf(vector.args);
			expect(result).toMatchObject({ ok: true, id: vector.args.id });
		});
	}

	for (const vector of vectors.cards.filter((/** @type {any} */ v) => v.expected === 'refused')) {
		it(`refuses ${vector.name} (${vector.rule}) at ${vector.at || 'the whole'}`, () => {
			const result = addArgsOf(vector.args);
			expect(result).toEqual({
				ok: false,
				field: vector.at,
				...(vector.reason ? { reason: vector.reason } : {})
			});
		});
	}

	it('gives back what passes trimmed and in NFC, empty strings left out', () => {
		const result = addArgsOf({
			id: 'c-1',
			card: {
				givenName: '  Max ',
				familyName: 'Müller',
				organization: '   ',
				addresses: [{ label: 'work', city: ' Musterstadt ', street: '' }],
				emails: [],
				extras: [{ key: 'vat-id', value: ' DE000000000 ', label: '' }]
			}
		});
		expect(result).toEqual({
			ok: true,
			id: 'c-1',
			card: {
				givenName: 'Max',
				familyName: 'Müller',
				addresses: [{ label: 'work', city: 'Musterstadt' }],
				emails: [],
				phones: [],
				extras: [{ key: 'vat-id', value: 'DE000000000' }]
			}
		});
	});

	it('knows the e-mail addresses of HTML’s rule', () => {
		expect(isEmailAddress('rechnung@beispiel.example')).toBe(true);
		expect(isEmailAddress('rechnung@localhost')).toBe(true);
		expect(isEmailAddress('rechnung@')).toBe(false);
		expect(isEmailAddress('rechnung beispiel@example.org')).toBe(false);
	});
});

describe('the specs’ address book, on the vectors’ sequences', () => {
	const grant = { grantId: 'grant-1', label: 'Le Space Rechnungen' };
	/** @param {any} fake @param {any} args */
	const add = (fake, args) =>
		fake.commands.add.handler({ argsJson: args, grant, peerId: '12D3KooWRechnung' });

	for (const sequence of vectors.sequences) {
		it(`answers ${sequence.name}`, async () => {
			// no network: the commands alone, as the address book runs them
			const fake = fakeAddressBook({
				libp2p: /** @type {any} */ ({}),
				perHour: { add: sequence.limitPerHour }
			});
			/** @type {(string | undefined)[]} */
			const refs = [];
			for (const step of sequence.steps) {
				const expected = step.expected;
				if (expected.refused) {
					await expect(add(fake, step.args)).rejects.toMatchObject({
						code: expected.refused === 'too-many-cards' ? 'RATE_LIMITED' : 'INVALID_ARGUMENTS',
						data: { reason: expected.refused }
					});
					refs.push(undefined);
					continue;
				}
				const { ref } = await add(fake, step.args);
				if (expected.added) expect(refs).not.toContain(ref);
				else expect(ref).toBe(refs[expected.sameAs]);
				refs.push(ref);
			}
			expect(fake.added()).toHaveLength(sequence.cards);
		});
	}

	for (const vector of vectors.cards.filter((/** @type {any} */ v) => v.cardName)) {
		it(`names the card of ${vector.name} from its parts`, async () => {
			const fake = fakeAddressBook({ libp2p: /** @type {any} */ ({}) });
			const { ref } = await add(fake, vector.args);
			expect(fake.added().find((it) => it.card.ref === ref)?.card.name).toBe(vector.cardName);
		});
	}
});

describe('the countries', () => {
	it('are the spec’s: officially assigned, and XK', () => {
		const { officiallyAssigned, alsoAccepted } = templates.countries;
		expect([...COUNTRY_CODES].sort()).toEqual([...officiallyAssigned, ...alsoAccepted].sort());
		expect(isCountryCode('XK')).toBe(true);
		expect(isCountryCode('de')).toBe(false);
		expect(isCountryCode('XX')).toBe(false);
	});

	it('are offered by name, the home country first', () => {
		const choices = countryChoices('de', 'DE');
		expect(choices[0]).toEqual({ code: 'DE', name: 'Deutschland' });
		expect(choices).toHaveLength(COUNTRY_CODES.length);
		expect(choices.find((it) => it.code === 'AT')?.name).toBe('Österreich');
	});
});

describe('a customer typed in the draft', () => {
	const typed = {
		givenName: 'Max',
		familyName: 'Mustermann',
		organization: 'Muster & Co. KG',
		street: 'Beispielweg 7',
		postalCode: '54321',
		city: 'Beispielhausen',
		country: 'DE',
		email: 'max.mustermann@example.org',
		vatId: 'DE000000000',
		buyerReference: '991-00000-00'
	};

	it('makes a card the address book takes, with the extra fields the search reads back', () => {
		const card = cardOfTyped(typed, LABELS);
		const result = addArgsOf({ id: newCardId(), card });
		expect(result.ok).toBe(true);
		expect(card).toEqual({
			givenName: 'Max',
			familyName: 'Mustermann',
			organization: 'Muster & Co. KG',
			addresses: [
				{
					label: 'work',
					street: 'Beispielweg 7',
					postalCode: '54321',
					city: 'Beispielhausen',
					country: 'DE'
				}
			],
			emails: [{ label: 'work', value: 'max.mustermann@example.org' }],
			extras: [
				{ key: EXTRA_KEYS.vatId, label: 'USt-IdNr.', value: 'DE000000000' },
				{ key: EXTRA_KEYS.buyerReference, label: 'Käuferreferenz', value: '991-00000-00' }
			]
		});
	});

	it('leaves out what was not typed', () => {
		expect(cardOfTyped({ organization: 'Beispiel GmbH', country: '' }, LABELS)).toEqual({
			organization: 'Beispiel GmbH',
			addresses: [],
			emails: [],
			extras: []
		});
	});

	it('fills the draft’s customer as a card from the address book would, without a ref yet', () => {
		const result = addArgsOf({ id: 'c-1', card: cardOfTyped(typed, LABELS) });
		if (!result.ok) throw new Error('refused');
		const customer = customerFromCard(result.card, { book: '12D3KooWBuch', homeCountry: 'DE' });
		expect(customer).toEqual({
			name: 'Muster & Co. KG',
			address: 'Max Mustermann\nBeispielweg 7\n54321 Beispielhausen',
			vatId: 'DE000000000',
			email: 'max.mustermann@example.org',
			buyerReference: '991-00000-00',
			postcode: '54321',
			city: 'Beispielhausen',
			country: 'DE'
		});
	});

	it('names the field a refusal points at', () => {
		const card = cardOfTyped({ ...typed, email: 'max@', vatId: 'x'.repeat(201) }, LABELS);
		const at = (/** @type {string} */ field) => typedFieldOf(card, field);
		expect(at('/card')).toBe('name');
		expect(at('/card/familyName')).toBe('familyName');
		expect(at('/card/addresses/0/postalCode')).toBe('postalCode');
		expect(at('/card/addresses/0/country')).toBe('country');
		expect(at('/card/addresses/0/street')).toBe('street');
		expect(at('/card/emails/0/value')).toBe('email');
		expect(at('/card/extras/0/value')).toBe('vatId');
		expect(at('/card/extras/1/value')).toBe('buyerReference');
		const refused = addArgsOf({ id: 'c-1', card });
		expect(refused).toEqual({ ok: false, field: '/card/emails/0/value', reason: 'card-invalid' });
	});

	it('needs a name or an organization', () => {
		const result = addArgsOf({ id: 'c-1', card: cardOfTyped({ city: 'Musterstadt' }, LABELS) });
		expect(result).toEqual({ ok: false, field: '/card', reason: 'card-invalid' });
	});

	it('gets an id of its own each time, within the spec’s rule', () => {
		const ids = new Set(Array.from({ length: 50 }, () => newCardId()));
		expect(ids.size).toBe(50);
		for (const id of ids) expect(id).toMatch(/^[A-Za-z0-9_-]{22}$/);
	});
});

describe('the answer to add', () => {
	it('is the new card’s ref', () => {
		expect(addAnswerOf({ ref: 'q4w9e2r7t1' })).toBe('q4w9e2r7t1');
		expect(addAnswerOf({ ref: 'q4w9e2r7t1', later: true })).toBe('q4w9e2r7t1');
	});

	it('is refused without a ref in the spec’s form', () => {
		for (const answer of [null, {}, { ref: '' }, { ref: 'a/b' }, { ref: 'x'.repeat(65) }, 'ref']) {
			expect(() => addAnswerOf(answer)).toThrow(/\/ref/);
		}
	});
});
