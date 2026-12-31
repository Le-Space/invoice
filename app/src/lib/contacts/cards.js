// The invoice app as a consumer of the UCEP extension `contacts` 0.2.0
// (Le-Space/ucep-spec, extensions/contacts.md): what it asks an address book
// for, how it checks the answers, and how a card becomes the customer of a
// draft. Pure: no network, no store.
//
// Every answer is untrusted input (ucep.md §12): a search answer or a card
// that breaks the extension's limits is refused as a whole, never repaired.
// A member the extension does not list is left out, so a newer address book
// still works; a label it does not know counts as `other`, and a country that
// is no ISO 3166-1 alpha-2 code counts as absent.

import { customerNumber } from '@le-space/invoice/customer-numbers';

export const EXTENSION_ID = 'contacts';
/** The version of the extension this consumer is written after. */
export const EXTENSION_VERSION = '0.2.0';
/**
 * The oldest version that has what this consumer calls: `search`, `get` and
 * `form-link` are there since 0.1.0, so an address book on 0.1.0 or any later
 * 0.x serves them (ucep.md §3). `add` came with 0.2.0 (added-card.js).
 */
export const NEEDED_VERSION = '0.1.0';

export const SCOPES = Object.freeze({
	search: 'contacts:card:search',
	read: 'contacts:card:read',
	create: 'contacts:card:create',
	formLink: 'contacts:form-link:create'
});

/**
 * What pairing asks for: searching in the draft, reading the card picked,
 * adding the card of a customer typed in the draft (added-card.js), and
 * one-time form links for a new customer (form-link.js). Nothing else. An
 * address book may grant fewer; an app paired before it asked for these pairs
 * again, and the new grant replaces the old one (extensions/contacts.md,
 * "Pairing again replaces the grant").
 * @type {readonly string[]}
 */
export const REQUESTED_SCOPES = Object.freeze([
	SCOPES.search,
	SCOPES.read,
	SCOPES.create,
	SCOPES.formLink
]);

/** The limits of the spec's "Limits" this consumer reads by, in code points. */
export const LIMITS = Object.freeze({
	queryMin: 2,
	queryMax: 100,
	results: 10,
	name: 200,
	givenName: 100,
	familyName: 100,
	organization: 100,
	title: 100,
	street: 200,
	postalCode: 20,
	city: 100,
	region: 100,
	email: 254,
	phone: 40,
	entries: 5,
	extras: 10,
	extraKey: 40,
	extraLabel: 60,
	extraValue: 200
});

/**
 * The extra fields a card carries for an invoice, by the key a form template
 * gives them (extensions/contacts.md, "Extra fields"). The billing template
 * of Le-Space/invoice#90 asks for them under these keys.
 */
export const EXTRA_KEYS = Object.freeze({
	vatId: 'vat-id',
	buyerReference: 'buyer-reference'
});

/** The extra field an address book may keep the customer's number in. */
export const CUSTOMER_NUMBER_KEY = 'customer-number';

/** The spec's pause before a search, after the last key. */
export const SEARCH_PAUSE_MS = 250;

const REF = /^[A-Za-z0-9_-]{1,64}$/;
const COUNTRY = /^[A-Z]{2}$/;
const CONTROL = /[\p{Cc}\u2028\u2029]/u;
const ADDRESS_LABELS = ['work', 'home', 'other'];
const EMAIL_LABELS = ['work', 'home', 'other'];
const PHONE_LABELS = ['work', 'mobile', 'home', 'other'];

/** An answer that breaks the extension's rules. */
export class ContactsAnswerError extends Error {
	/** @param {string} where */
	constructor(where) {
		super(`the address book answered something contacts 0.2.0 does not allow: ${where}`);
		this.name = 'ContactsAnswerError';
		this.where = where;
	}
}

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/** @param {string} value */
const codePoints = (value) => [...value].length;

/**
 * The query as `search` takes it, or null when it is too short or too long to
 * be sent (2 to 100 characters, trimmed, no control characters).
 *
 * @param {unknown} text what the person typed
 * @returns {string | null}
 */
export function searchQuery(text) {
	if (typeof text !== 'string') return null;
	const query = text.normalize('NFC').trim();
	if (CONTROL.test(query)) return null;
	const length = codePoints(query);
	return length >= LIMITS.queryMin && length <= LIMITS.queryMax ? query : null;
}

/**
 * An optional string of an answer: absent, or a string within `max` code
 * points without control characters. Empty counts as absent.
 *
 * @param {Record<string, unknown>} record
 * @param {string} key
 * @param {number} max
 * @param {string} where for the error
 * @returns {string | undefined}
 */
function optionalText(record, key, max, where) {
	const value = record[key];
	if (value === undefined || value === null) return undefined;
	if (typeof value !== 'string') throw new ContactsAnswerError(`${where}/${key}`);
	const text = value.normalize('NFC').trim();
	if (CONTROL.test(text) || codePoints(text) > max)
		throw new ContactsAnswerError(`${where}/${key}`);
	return text || undefined;
}

/**
 * @param {unknown} ref
 * @param {string} where
 */
function refOf(ref, where) {
	if (typeof ref !== 'string' || !REF.test(ref)) throw new ContactsAnswerError(`${where}/ref`);
	return ref;
}

/**
 * @typedef {{ ref: string, name?: string, organization?: string, city?: string }} Match
 * @typedef {{ cards: Match[], more: boolean }} SearchAnswer
 */

/**
 * A `search` answer, checked: at most `limit` matches, each with a `ref` and
 * a name or an organization, and nothing else of a card.
 *
 * @param {unknown} answer
 * @param {number} [limit]
 * @returns {SearchAnswer}
 */
export function searchAnswerOf(answer, limit = LIMITS.results) {
	if (!isRecord(answer) || !Array.isArray(answer.cards)) throw new ContactsAnswerError('/cards');
	if (answer.cards.length > limit) throw new ContactsAnswerError('/cards');
	if (answer.more !== undefined && typeof answer.more !== 'boolean') {
		throw new ContactsAnswerError('/more');
	}
	const seen = new Set();
	const cards = answer.cards.map((raw, i) => {
		const where = `/cards/${i}`;
		if (!isRecord(raw)) throw new ContactsAnswerError(where);
		const ref = refOf(raw.ref, where);
		if (seen.has(ref)) throw new ContactsAnswerError(`${where}/ref`);
		seen.add(ref);
		const name = optionalText(raw, 'name', LIMITS.name, where);
		const organization = optionalText(raw, 'organization', LIMITS.organization, where);
		const city = optionalText(raw, 'city', LIMITS.city, where);
		if (!name && !organization) throw new ContactsAnswerError(where);
		return /** @type {Match} */ ({
			ref,
			...(name ? { name } : {}),
			...(organization ? { organization } : {}),
			...(city ? { city } : {})
		});
	});
	return { cards, more: answer.more === true };
}

/**
 * @typedef {{ label: string, street?: string, postalCode?: string, city?: string, region?: string, country?: string }} Address
 * @typedef {{ label: string, value: string }} Entry
 * @typedef {{ key: string, value: string, label?: string }} Extra
 * @typedef {{
 *   ref: string, name?: string, givenName?: string, familyName?: string,
 *   organization?: string, title?: string,
 *   addresses: Address[], emails: Entry[], phones: Entry[], extras: Extra[],
 *   truncated?: boolean
 * }} Card
 */

/**
 * @param {unknown} list
 * @param {string} where
 * @param {number} max
 * @returns {unknown[]}
 */
function listOf(list, where, max) {
	if (!Array.isArray(list) || list.length > max) throw new ContactsAnswerError(where);
	return list;
}

/** @param {unknown} label @param {string[]} known */
const labelOf = (label, known) =>
	typeof label === 'string' && known.includes(label) ? label : 'other';

/**
 * A card as `get` answers it, checked (extensions/contacts.md, "The card").
 *
 * @param {unknown} answer
 * @returns {Card}
 */
export function cardOf(answer) {
	if (!isRecord(answer)) throw new ContactsAnswerError('');
	const ref = refOf(answer.ref, '');
	const name = optionalText(answer, 'name', LIMITS.name, '');
	const givenName = optionalText(answer, 'givenName', LIMITS.givenName, '');
	const familyName = optionalText(answer, 'familyName', LIMITS.familyName, '');
	const organization = optionalText(answer, 'organization', LIMITS.organization, '');
	const title = optionalText(answer, 'title', LIMITS.title, '');
	if (!name && !givenName && !familyName && !organization) throw new ContactsAnswerError('');

	const addresses = listOf(answer.addresses, '/addresses', LIMITS.entries).map((raw, i) => {
		const where = `/addresses/${i}`;
		if (!isRecord(raw)) throw new ContactsAnswerError(where);
		/** @type {Address} */
		const address = { label: labelOf(raw.label, ADDRESS_LABELS) };
		for (const field of /** @type {const} */ (['street', 'postalCode', 'city', 'region'])) {
			const value = optionalText(raw, field, LIMITS[field], where);
			if (value) address[field] = value;
		}
		const country = typeof raw.country === 'string' ? raw.country.trim() : '';
		if (COUNTRY.test(country)) address.country = country;
		return address;
	});
	/** @param {string} kind @param {number} max @param {string[]} labels */
	const entries = (kind, max, labels) =>
		listOf(answer[kind], `/${kind}`, LIMITS.entries).map((raw, i) => {
			const where = `/${kind}/${i}`;
			if (!isRecord(raw)) throw new ContactsAnswerError(where);
			const value = optionalText(raw, 'value', max, where);
			if (!value) throw new ContactsAnswerError(`${where}/value`);
			return { label: labelOf(raw.label, labels), value };
		});
	const emails = entries('emails', LIMITS.email, EMAIL_LABELS);
	const phones = entries('phones', LIMITS.phone, PHONE_LABELS);
	const extras = listOf(answer.extras, '/extras', LIMITS.extras).map((raw, i) => {
		const where = `/extras/${i}`;
		if (!isRecord(raw)) throw new ContactsAnswerError(where);
		const key = optionalText(raw, 'key', LIMITS.extraKey, where);
		const value = optionalText(raw, 'value', LIMITS.extraValue, where);
		if (!key || !value) throw new ContactsAnswerError(where);
		const label = optionalText(raw, 'label', LIMITS.extraLabel, where);
		return /** @type {Extra} */ ({ key, value, ...(label ? { label } : {}) });
	});
	if (answer.truncated !== undefined && typeof answer.truncated !== 'boolean') {
		throw new ContactsAnswerError('/truncated');
	}
	return {
		ref,
		...(name ? { name } : {}),
		...(givenName ? { givenName } : {}),
		...(familyName ? { familyName } : {}),
		...(organization ? { organization } : {}),
		...(title ? { title } : {}),
		addresses,
		emails,
		phones,
		extras,
		...(answer.truncated === true ? { truncated: true } : {})
	};
}

/** What one match shows in the list: name, organization, city. @param {Match} match */
export const matchLine = (match) =>
	[match.name, match.organization, match.city].filter(Boolean).join(' · ');

/**
 * The card's name: as it shows it, else made from its parts.
 * @param {{ name?: string, givenName?: string, familyName?: string }} card
 */
const personOf = (card) =>
	card.name || [card.givenName, card.familyName].filter(Boolean).join(' ') || '';

/**
 * The first entry labelled `work`, else the first: an invoice goes to the
 * business address. @template {{ label: string }} T @param {T[]} list
 */
const workFirst = (list) => list.find((entry) => entry.label === 'work') ?? list[0];

/**
 * The name of a country in the app's language, or the code where the browser
 * does not know it.
 *
 * @param {string} code
 * @param {string} [locale]
 */
export function countryName(code, locale = 'de') {
	try {
		return new Intl.DisplayNames([locale], { type: 'region' }).of(code) ?? code;
	} catch {
		return code;
	}
}

/**
 * The customer of a draft, from a card: the organization as the name where
 * there is one, with the person on the first line of the address; the
 * address the PDF prints, and its post code, city and country on their own
 * for an XRechnung; the invoice e-mail address; the VAT ID and the buyer
 * reference from the card's extra fields. A field the card does not have is
 * emptied, so nothing of the customer picked before stays behind.
 *
 * `contact` names the card (its `ref`) and the address book it came from, so
 * the customer can be refreshed from it later. A card this app adds
 * (added-card.js) has no `ref` until the address book has taken it, and no
 * `contact` either.
 *
 * @param {Omit<Card, 'ref'> & { ref?: string }} card checked by `cardOf`, or by `addArgsOf`
 * @param {{ book: string, homeCountry?: string, locale?: string }} options
 *   book: the address book's PeerId; homeCountry: the issuer's country, which
 *   the address block leaves out
 */
export function customerFromCard(card, { book, homeCountry = 'DE', locale = 'de' }) {
	const person = personOf(card);
	const organization = card.organization ?? '';
	const address = workFirst(card.addresses);
	const email = workFirst(card.emails)?.value ?? '';
	const extra = (/** @type {string} */ key) =>
		card.extras.find((it) => it.key === key)?.value ?? '';
	const country = address?.country ?? '';
	const place = [address?.postalCode, address?.city].filter(Boolean).join(' ');
	const lines = [
		organization && person ? person : '',
		address?.street ?? '',
		place,
		address?.region ?? '',
		country && country !== (homeCountry || 'DE') ? countryName(country, locale) : ''
	].filter(Boolean);
	return {
		name: organization || person,
		address: lines.join('\n'),
		vatId: extra(EXTRA_KEYS.vatId),
		email,
		buyerReference: extra(EXTRA_KEYS.buyerReference),
		postcode: address?.postalCode ?? '',
		city: address?.city ?? '',
		country,
		...(card.ref ? { contact: { book, ref: card.ref } } : {})
	};
}

/**
 * The customer number a card carries, or ''. It is a suggestion for a customer
 * the books have no number for (`numberForCustomer`, customer-numbers.js).
 *
 * @param {{ extras: Extra[] }} card
 */
export const customerNumberOf = (card) =>
	customerNumber(card.extras.find((extra) => extra.key === CUSTOMER_NUMBER_KEY)?.value);

/**
 * The draft's customer with a card filled in. What is the invoice app's own –
 * the customer number in the books and the format the customer gets – stays;
 * whether the number is this customer's too is for `numberForCustomer` to say.
 * The card of the customer before goes: its `contact`, and the card that was
 * waiting for the address book (`contactPending`, outbox.js).
 *
 * @param {Record<string, any>} customer the draft's customer
 * @param {Omit<Card, 'ref'> & { ref?: string }} card
 * @param {{ book: string, homeCountry?: string, locale?: string }} options
 */
export function fillCustomer(customer, card, options) {
	const kept = { ...customer };
	delete kept.contact;
	delete kept.contactPending;
	return { ...kept, ...customerFromCard(card, options) };
}
