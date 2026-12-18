// An address book for the specs: a provider of `contacts` 0.2.0 on
// @le-space/ucep, as strict as the one deContact runs (NiKrause/deContact,
// src/lib/apps/contacts-provider.js and contacts-cards.js at 597e89a):
//
// - pairing in both modes, an invitation confirmed by code too, never granted
//   at once, and a bound DID required (DID_REQUIRED without one);
// - `search` and `get` refuse any argument outside the spec's rules, also a
//   member the spec does not list, with INVALID_ARGUMENTS and `{ field }`;
// - an unknown `ref` is `unknown-card`, never a hint that a card exists;
// - searches and reads are limited per grant and hour (RATE_LIMITED);
// - answers in the spec's form: a match has nothing but ref, name,
//   organization and city; a card keeps the spec's limits.
//
// The cards are made up.

import { UcepError, createProvider } from '@le-space/ucep';

export const SCOPES = Object.freeze({
	search: 'contacts:card:search',
	read: 'contacts:card:read',
	create: 'contacts:card:create'
});

/**
 * deContact's limits per grant and hour.
 * @type {Readonly<{ search: number, get: number }>}
 */
export const PER_HOUR = Object.freeze({ search: 600, get: 100 });
const HOUR = 60 * 60_000;
const REF = /^[A-Za-z0-9_-]{1,64}$/;
const HAS_CONTROL = /[\p{Cc}\u2028\u2029]/u;

/** Made-up cards, in the spec's form. */
export const CARDS = Object.freeze([
	{
		ref: 'k2v8d3f1q9',
		name: 'Erika Mustermann',
		givenName: 'Erika',
		familyName: 'Mustermann',
		organization: 'Beispiel GmbH',
		title: 'Einkauf',
		addresses: [
			{
				label: 'home',
				street: 'Gartenweg 2',
				postalCode: '12345',
				city: 'Musterstadt',
				country: 'DE'
			},
			{
				label: 'work',
				street: 'Musterstraße 1',
				postalCode: '12345',
				city: 'Musterstadt',
				country: 'DE'
			}
		],
		emails: [
			{ label: 'home', value: 'erika@example.org' },
			{ label: 'work', value: 'rechnung@beispiel.example' }
		],
		phones: [{ label: 'work', value: '+49 123 456789' }],
		extras: [
			{ key: 'vat-id', label: 'USt-IdNr.', value: 'DE000000000' },
			{ key: 'buyer-reference', label: 'Käuferreferenz', value: 'PO-0000-01' }
		]
	},
	{
		ref: 'p7c0x4m2n5',
		organization: 'Muster & Co. KG',
		addresses: [
			{ label: 'work', street: 'Beispielweg 7', postalCode: '54321', city: 'Beispielhausen' }
		],
		emails: [],
		phones: [],
		extras: []
	},
	{
		ref: 'f3j6w1z8b0',
		name: 'Jean Müller',
		addresses: [
			{
				label: 'work',
				street: '1 rue de l’Exemple',
				postalCode: '75000',
				city: 'Paris',
				country: 'FR'
			}
		],
		emails: [{ label: 'work', value: 'jean@example.fr' }],
		phones: [],
		extras: []
	}
]);

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
/** @param {string} value */
const codePoints = (value) => [...value].length;

/** @param {string} field @param {string} [reason] */
const invalid = (field, reason) =>
	new UcepError(
		'INVALID_ARGUMENTS',
		reason ? `${field}: ${reason}` : `${field}: not as contacts 0.2.0 has it`,
		{ data: reason ? { field, reason } : { field } }
	);

/** @param {unknown} args */
function searchArgsOf(args) {
	if (!isRecord(args)) return { ok: false, field: 'query' };
	for (const key of Object.keys(args)) {
		if (key !== 'query' && key !== 'limit') return { ok: false, field: key };
	}
	const query = typeof args.query === 'string' ? args.query.normalize('NFC').trim() : undefined;
	if (query === undefined || HAS_CONTROL.test(query)) return { ok: false, field: 'query' };
	if (codePoints(query) < 2 || codePoints(query) > 100) return { ok: false, field: 'query' };
	const limit = args.limit === undefined ? 10 : args.limit;
	if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > 10) {
		return { ok: false, field: 'limit' };
	}
	return { ok: true, query, limit };
}

/** @param {unknown} args */
function getArgsOf(args) {
	if (!isRecord(args)) return { ok: false, field: 'ref' };
	for (const key of Object.keys(args)) if (key !== 'ref') return { ok: false, field: key };
	return typeof args.ref === 'string' && REF.test(args.ref)
		? { ok: true, ref: args.ref }
		: { ok: false, field: 'ref' };
}

/** @param {string} value */
const folded = (value) => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
/** @param {string} value */
const wordsOf = (value) =>
	folded(value ?? '')
		.split(/[\s\p{P}\p{S}]+/u)
		.filter(Boolean);
/** @param {string[]} words @param {string} word */
const startsAWord = (words, word) => words.some((it) => it.startsWith(word));

/**
 * The spec's matching: every word of the query begins a word of the name,
 * the organization or a city; name before organization before city, then
 * alphabetical.
 *
 * @param {readonly any[]} cards
 * @param {string} query
 * @param {number} limit
 */
function search(cards, query, limit) {
	const words = wordsOf(query);
	const found = [];
	for (const card of cards) {
		const name = card.name ?? [card.givenName, card.familyName].filter(Boolean).join(' ');
		const inName = wordsOf(name);
		const inOrganization = wordsOf(card.organization ?? '');
		const cities = card.addresses.map((/** @type {any} */ a) => a.city ?? '');
		const inCities = cities.map(wordsOf);
		const all = [...inName, ...inOrganization, ...inCities.flat()];
		if (!words.length || !words.every((word) => startsAWord(all, word))) continue;
		const rank = words.every((word) => startsAWord(inName, word))
			? 0
			: words.every((word) => startsAWord([...inName, ...inOrganization], word))
				? 1
				: 2;
		const matched = cities.find((/** @type {string} */ _, /** @type {number} */ i) =>
			words.some((word) => startsAWord(inCities[i], word))
		);
		const city = matched || cities.find(Boolean);
		found.push({
			rank,
			sortBy: name || card.organization,
			answer: {
				ref: card.ref,
				...(name ? { name } : {}),
				...(card.organization ? { organization: card.organization } : {}),
				...(city ? { city } : {})
			}
		});
	}
	found.sort((a, b) => a.rank - b.rank || a.sortBy.localeCompare(b.sortBy));
	return { cards: found.slice(0, limit).map((it) => it.answer), more: found.length > limit };
}

/**
 * The address book's provider on a libp2p node.
 *
 * @param {{
 *   libp2p: any,
 *   cards?: readonly any[],
 *   now?: () => number,
 *   perHour?: Partial<typeof PER_HOUR>,
 *   answer?: { search?: (args: any) => any, get?: (args: any) => any }
 * }} init answer: replaces a command's answer, for a provider that breaks the rules
 */
export function fakeAddressBook({
	libp2p,
	cards = CARDS,
	now = Date.now,
	perHour = {},
	answer = {}
}) {
	const limits = { ...PER_HOUR, ...perHour };
	/** @type {Map<string, number[]>} */
	const seen = new Map();
	/** How often each command ran, for the specs. */
	const calls = { search: 0, get: 0 };
	/** @param {string} grantId @param {'search' | 'get'} command */
	function take(grantId, command) {
		const at = now();
		const key = `${grantId} ${command}`;
		const times = (seen.get(key) ?? []).filter((time) => time > at - HOUR);
		if (times.length >= limits[command]) {
			seen.set(key, times);
			throw new UcepError('RATE_LIMITED', `at most ${limits[command]} an hour`, {
				data: { retryAfterMs: times[0] + HOUR - at }
			});
		}
		times.push(at);
		seen.set(key, times);
	}

	const provider = createProvider({
		libp2p,
		manifest: {
			id: 'contacts',
			name: 'Adressbuch',
			version: '0.2.0',
			description: 'The cards of an address book, for the apps its owner pairs with it',
			scopes: Object.values(SCOPES).map((name) => ({ name, description: name }))
		},
		commands: {
			help: { handler: () => ({ commands: [] }) },
			search: {
				scope: SCOPES.search,
				/** @param {{ argsJson: any, grant: any }} ctx */
				handler: async ({ argsJson, grant }) => {
					const args = searchArgsOf(argsJson);
					if (!args.ok) throw invalid(/** @type {string} */ (args.field));
					take(grant.grantId, 'search');
					calls.search++;
					if (answer.search) return answer.search(args);
					return search(
						cards,
						/** @type {string} */ (args.query),
						/** @type {number} */ (args.limit)
					);
				}
			},
			get: {
				scope: SCOPES.read,
				/** @param {{ argsJson: any, grant: any }} ctx */
				handler: async ({ argsJson, grant }) => {
					const args = getArgsOf(argsJson);
					if (!args.ok) throw invalid(/** @type {string} */ (args.field));
					take(grant.grantId, 'get');
					calls.get++;
					if (answer.get) return answer.get(args);
					const card = cards.find((it) => it.ref === args.ref);
					if (!card) throw invalid('ref', 'unknown-card');
					return structuredClone(card);
				}
			}
		},
		pairingModes: ['INVITATION', 'IN_BAND'],
		confirmInvitations: true,
		requireDid: true
	});

	/** @type {any[]} pairings waiting for the human */
	const pending = [];
	provider.events.addEventListener('pairing:pending', (/** @type {any} */ e) => {
		pending.push(e.detail);
	});

	return {
		provider,
		calls,
		pending,
		/**
		 * The human types the code the app shows and says yes, with fewer
		 * scopes if given.
		 *
		 * @param {string} code
		 * @param {{ scopes?: string[] }} [options]
		 */
		async approveLatest(code, { scopes } = {}) {
			for (let i = 0; i < 100 && pending.length === 0; i++) {
				await new Promise((resolve) => setTimeout(resolve, 10));
			}
			const request = pending.pop();
			if (!request) throw new Error('no pairing waits');
			await provider.approve(request.id, { code, ...(scopes ? { scopes } : {}) });
			return request;
		}
	};
}
