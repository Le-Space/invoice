// The card this app adds to the paired address book (`add`, contacts 0.2.0,
// Le-Space/ucep-spec extensions/contacts.md): made from a customer typed in
// the draft, and checked before it is queued, as strictly as the address book
// checks it, so that no card waits that the address book would refuse. Pure:
// no network, no store.
//
// The rules of `addArgsOf` are ported from NiKrause/deContact
// (src/lib/apps/contacts-cards.js and src/lib/forms/form-template.js at
// 597e89a) and published here under AGPL-3.0-or-later by their author.
// Changed: a lone surrogate is found by a regular expression rather than
// String.prototype.isWellFormed. added-card.spec.js runs them against the
// spec's test-vectors/contacts-add-v1.json.

import { ContactsAnswerError, EXTRA_KEYS, LIMITS } from './cards.js';
import { isCountryCode } from './countries.js';

/** The version of `contacts` that has `add`. */
export const ADD_VERSION = '0.2.0';

const ADD_ID = /^[A-Za-z0-9_-]{1,64}$/;
const REF = /^[A-Za-z0-9_-]{1,64}$/;
/** control characters, line and paragraph separators: never in a string of the spec */
const HAS_CONTROL = /[\p{Cc}\u2028\u2029]/u;
/** with the u flag, a surrogate pair is one code point: this finds only a lone half */
const LONE_SURROGATE = /[\uD800-\uDFFF]/u;
/** HTML's valid e-mail address, as `<input type="email">` checks it */
const EMAIL =
	/^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$/;
const KEY = /^[a-z][a-z0-9-]{0,39}$/;
/** the card's fields a form may ask for: no extra field takes one of their names */
const FORM_FIELDS = Object.freeze([
	'name',
	'organization',
	'title',
	'street',
	'postalCode',
	'city',
	'region',
	'country',
	'email',
	'phone'
]);
/** the labels of each kind as the spec names them */
const LABELS = Object.freeze({
	addresses: ['work', 'home', 'other'],
	emails: ['work', 'home', 'other'],
	phones: ['work', 'mobile', 'home', 'other']
});
const CARD_MEMBERS = [
	'name',
	'givenName',
	'familyName',
	'organization',
	'title',
	'addresses',
	'emails',
	'phones',
	'extras'
];
const ADDRESS_MEMBERS = ['label', 'street', 'postalCode', 'city', 'region', 'country'];

const isRecord = (/** @type {unknown} */ value) =>
	value !== null && typeof value === 'object' && !Array.isArray(value);
const codePoints = (/** @type {string} */ value) => [...value].length;

/** Whether `value` is an e-mail address by HTML's rule. @param {string} value */
export const isEmailAddress = (value) => EMAIL.test(value);
/** Whether `key` is an extra field's key: its form, and no name of a field. @param {unknown} key */
export const isExtraKey = (key) =>
	typeof key === 'string' && KEY.test(key) && !FORM_FIELDS.includes(key);

/**
 * @typedef {{ name?: string, givenName?: string, familyName?: string, organization?: string, title?: string,
 *   addresses: { label: string, street?: string, postalCode?: string, city?: string, region?: string, country?: string }[],
 *   emails: { label: string, value: string }[], phones: { label: string, value: string }[],
 *   extras: { key: string, value: string, label?: string }[] }} AddedCard
 */

/** A card the rules refuse: where, as a JSON Pointer (RFC 6901). */
class Refused extends Error {
	/** @param {string} field */
	constructor(field) {
		super(field);
		this.field = field;
	}
}
/** @param {string} field @returns {never} */
const refuse = (field) => {
	throw new Refused(field);
};

/** @param {any} value @param {string} at @param {string[]} allowed @param {string[]} [required] */
function membersOf(value, at, allowed, required = []) {
	// the whole arguments: RFC 6901's pointer to the whole document is ''
	if (!isRecord(value)) refuse(at);
	for (const key of Object.keys(value)) if (!allowed.includes(key)) refuse(`${at}/${key}`);
	for (const key of required) if (!Object.hasOwn(value, key)) refuse(`${at}/${key}`);
}

/**
 * A string member: absent, or trimmed, in NFC, within `max` code points. Empty,
 * or white space only, counts as absent; a control character, a lone
 * surrogate or more than `max` refuses the card.
 *
 * @param {any} record @param {string} key @param {string} at @param {number} max
 * @returns {string | undefined}
 */
function stringOf(record, key, at, max) {
	if (!Object.hasOwn(record, key)) return undefined;
	const value = record[key];
	if (typeof value !== 'string' || LONE_SURROGATE.test(value) || HAS_CONTROL.test(value))
		refuse(`${at}/${key}`);
	const text = value.trim().normalize('NFC');
	if (text === '') return undefined;
	if (codePoints(text) > max) refuse(`${at}/${key}`);
	return text;
}

/** @param {any} card @param {'addresses' | 'emails' | 'phones' | 'extras'} kind @param {number} max */
function listOf(card, kind, max) {
	if (!Object.hasOwn(card, kind)) return [];
	if (!Array.isArray(card[kind]) || card[kind].length > max) refuse(`/card/${kind}`);
	return card[kind];
}

/** @param {any} entry @param {string} at @param {'addresses' | 'emails' | 'phones'} kind */
function labelOf(entry, at, kind) {
	const label = stringOf(entry, 'label', at, 10);
	if (!label || !LABELS[kind].includes(label)) refuse(`${at}/label`);
	return /** @type {string} */ (label);
}

/** @param {any} card @returns {AddedCard} */
function addedCardOf(card) {
	membersOf(card, '/card', CARD_MEMBERS);
	const out = /** @type {AddedCard} */ ({ addresses: [], emails: [], phones: [], extras: [] });
	for (const key of /** @type {const} */ ([
		'name',
		'givenName',
		'familyName',
		'organization',
		'title'
	])) {
		const text = stringOf(card, key, '/card', LIMITS[key]);
		if (text !== undefined) out[key] = text;
	}
	if (!out.name && !out.givenName && !out.familyName && !out.organization) refuse('/card');
	out.addresses = listOf(card, 'addresses', LIMITS.entries).map((address, i) => {
		const at = `/card/addresses/${i}`;
		membersOf(address, at, ADDRESS_MEMBERS);
		const entry = /** @type {AddedCard['addresses'][number]} */ ({
			label: labelOf(address, at, 'addresses')
		});
		for (const field of /** @type {const} */ (['street', 'postalCode', 'city', 'region'])) {
			const text = stringOf(address, field, at, LIMITS[field]);
			if (text !== undefined) entry[field] = text;
		}
		const country = stringOf(address, 'country', at, 100);
		if (country !== undefined && !isCountryCode(country)) refuse(`${at}/country`);
		if (country !== undefined) entry.country = country;
		if (Object.keys(entry).length === 1) refuse(at);
		return entry;
	});
	for (const kind of /** @type {const} */ (['emails', 'phones'])) {
		out[kind] = listOf(card, kind, LIMITS.entries).map((entry, i) => {
			const at = `/card/${kind}/${i}`;
			membersOf(entry, at, ['label', 'value']);
			const label = labelOf(entry, at, kind);
			const value = stringOf(entry, 'value', at, kind === 'emails' ? LIMITS.email : LIMITS.phone);
			if (value === undefined || (kind === 'emails' && !isEmailAddress(value)))
				refuse(`${at}/value`);
			return { label, value: /** @type {string} */ (value) };
		});
	}
	const keys = new Set();
	out.extras = listOf(card, 'extras', LIMITS.extras).map((extra, i) => {
		const at = `/card/extras/${i}`;
		membersOf(extra, at, ['key', 'value', 'label'], ['key']);
		if (!isExtraKey(extra.key) || keys.has(extra.key)) refuse(`${at}/key`);
		keys.add(extra.key);
		const value = stringOf(extra, 'value', at, LIMITS.extraValue);
		if (value === undefined) refuse(`${at}/value`);
		const label = stringOf(extra, 'label', at, LIMITS.extraLabel);
		return { key: extra.key, value: /** @type {string} */ (value), ...(label ? { label } : {}) };
	});
	return out;
}

/**
 * The arguments of `add`, checked as the spec's rules say: an id of the app's
 * own and a card as `get` answers one, without `ref` and `truncated`. A card
 * is refused at its first member that breaks a rule, never shortened or
 * repaired; what passes comes back trimmed and in NFC, empty strings left out.
 *
 * @param {unknown} args
 * @returns {{ ok: true, id: string, card: AddedCard } | { ok: false, field: string, reason?: 'card-invalid' }}
 */
export function addArgsOf(args) {
	try {
		membersOf(args, '', ['id', 'card'], ['id', 'card']);
		const { id, card } = /** @type {any} */ (args);
		if (typeof id !== 'string' || !ADD_ID.test(id)) refuse('/id');
		return { ok: true, id, card: addedCardOf(card) };
	} catch (error) {
		if (!(error instanceof Refused)) throw error;
		return error.field.startsWith('/card')
			? { ok: false, field: error.field, reason: 'card-invalid' }
			: { ok: false, field: error.field };
	}
}

/** A new id for a card: 22 characters of base64url, never used for another card. */
export function newCardId() {
	const bytes = crypto.getRandomValues(new Uint8Array(16));
	return btoa(String.fromCharCode(...bytes))
		.replace(/\+/g, '-')
		.replace(/\//g, '_')
		.replace(/=+$/, '');
}

/**
 * @typedef {{ givenName?: string, familyName?: string, organization?: string, street?: string,
 *   postalCode?: string, city?: string, country?: string, email?: string, vatId?: string,
 *   buyerReference?: string }} TypedCustomer
 */

/** The fields of a typed customer, in the order the draft shows them. */
export const TYPED_FIELDS = /** @type {const} */ ([
	'givenName',
	'familyName',
	'organization',
	'street',
	'postalCode',
	'city',
	'country',
	'email',
	'vatId',
	'buyerReference'
]);

/**
 * The card a customer typed in the draft makes, not yet checked: the name in
 * its parts, the organization, one work address, the invoice e-mail as a work
 * address, and the VAT ID and buyer reference as the extra fields the search
 * reads back (cards.js, EXTRA_KEYS), labelled in the language the form was
 * shown in.
 *
 * @param {TypedCustomer} typed
 * @param {{ vatId: string, buyerReference: string }} labels
 */
export function cardOfTyped(typed, labels) {
	const text = (/** @type {unknown} */ value) => (typeof value === 'string' ? value : '');
	const address = Object.fromEntries(
		/** @type {const} */ (['street', 'postalCode', 'city', 'country'])
			.map((key) => [key, text(typed[key]).trim()])
			.filter(([, value]) => value !== '')
	);
	const extras = [
		{ key: EXTRA_KEYS.vatId, label: labels.vatId, value: text(typed.vatId).trim() },
		{
			key: EXTRA_KEYS.buyerReference,
			label: labels.buyerReference,
			value: text(typed.buyerReference).trim()
		}
	].filter((extra) => extra.value !== '');
	const email = text(typed.email).trim();
	return {
		...(text(typed.givenName).trim() ? { givenName: text(typed.givenName) } : {}),
		...(text(typed.familyName).trim() ? { familyName: text(typed.familyName) } : {}),
		...(text(typed.organization).trim() ? { organization: text(typed.organization) } : {}),
		addresses: Object.keys(address).length ? [{ label: 'work', ...address }] : [],
		emails: email ? [{ label: 'work', value: email }] : [],
		extras
	};
}

/**
 * Which typed field a refusal names: the JSON Pointer of `addArgsOf` in the
 * card `cardOfTyped` made. `name` when the card has neither a name nor an
 * organization.
 *
 * @param {{ extras?: { key: string }[] }} card
 * @param {string} field
 * @returns {typeof TYPED_FIELDS[number] | 'name'}
 */
export function typedFieldOf(card, field) {
	const parts = field.split('/');
	if (parts[2] === 'givenName' || parts[2] === 'familyName' || parts[2] === 'organization')
		return parts[2];
	if (parts[2] === 'addresses') {
		const key = parts[4];
		return key === 'postalCode' || key === 'city' || key === 'country' ? key : 'street';
	}
	if (parts[2] === 'emails') return 'email';
	if (parts[2] === 'extras') {
		const key = card.extras?.[Number(parts[3])]?.key;
		return key === EXTRA_KEYS.buyerReference ? 'buyerReference' : 'vatId';
	}
	return 'name';
}

/**
 * The address book's answer to `add`: the new card's `ref`. A member the
 * extension does not list is left out, as for every answer.
 *
 * @param {unknown} answer
 * @returns {string}
 */
export function addAnswerOf(answer) {
	const ref = isRecord(answer) ? /** @type {any} */ (answer).ref : undefined;
	if (typeof ref !== 'string' || !REF.test(ref)) throw new ContactsAnswerError('/ref');
	return ref;
}
