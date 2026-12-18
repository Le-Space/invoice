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
//   organization and city; a card keeps the spec's limits;
// - `form-link` as deContact's src/lib/apps/form-link-requests.js answers it:
//   a template the person added gives a link at once, the same requestId
//   within a day the same link; one they declined `template-declined`; any
//   other is fetched (`fetchTemplate`, which fails by default: this app serves
//   no block over Bitswap), checked, and the person asked, while the app hears
//   `template-pending` with `retryAfterMs`; a fetch that fails is
//   `template-unreachable`, a template that breaks a rule `template-invalid`;
//   at most 50 open links per grant (`too-many-open-links`). A file the person
//   adds is checked as deContact checks it (form-template.spec-helpers.js);
// - `add` as deContact's contacts-provider.js answers it: the card checked by
//   the spec's rules (added-card.js, which runs the spec's contacts-add-v1.json),
//   refused at its first offending member with `card-invalid`, never
//   repaired; always a new card, marked with the grant's label, also when a
//   similar one exists; a known id (per app PeerId, also after pairing again
//   and after the address book was closed and opened) answers its card's ref
//   and adds nothing; at most 100 per grant and hour (`too-many-cards`).
//
// `reopen` opens the same address book again on another node with the same
// key: its grants, cards and the ids apps added under stay, as deContact
// keeps them across restarts.
//
// The cards are made up.

import { UcepError, createProvider, memoryStore } from '@le-space/ucep';
import { addArgsOf } from './added-card.js';
import { parseTemplateCid, readTemplate, templateCidOf } from './form-template.spec-helpers.js';

export const SCOPES = Object.freeze({
	search: 'contacts:card:search',
	read: 'contacts:card:read',
	create: 'contacts:card:create',
	formLink: 'contacts:form-link:create'
});

/**
 * deContact's times for `form-link` (form-link-requests.js), in ms.
 * @type {Readonly<{ fetchWait: number, retryFetching: number, retryAsking: number }>}
 */
export const FORM_LINK_TIMES = Object.freeze({
	/** how long a request waits for the template before it answers `template-pending` */
	fetchWait: 3000,
	/** when the app should ask again, while fetching and while the person decides */
	retryFetching: 5000,
	retryAsking: 10000
});
const MAX_OPEN_LINKS = 50;
const LINK_DAYS = 14;
const DAY = 24 * 60 * 60_000;
const TEMPLATE_CID = /^b[a-z2-7]{20,120}$/;

/**
 * deContact's limits per grant and hour.
 * @type {Readonly<{ search: number, get: number, add: number }>}
 */
export const PER_HOUR = Object.freeze({ search: 600, get: 100, add: 100 });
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

/** deContact's contacts-cards.js `formLinkArgsOf`. @param {unknown} args */
function formLinkArgsOf(args) {
	if (!isRecord(args)) return { ok: false, field: 'template' };
	for (const key of Object.keys(args)) {
		if (key !== 'template' && key !== 'label') return { ok: false, field: key };
	}
	if (typeof args.template !== 'string' || !TEMPLATE_CID.test(args.template)) {
		return { ok: false, field: 'template' };
	}
	const label = args.label === undefined ? '' : args.label;
	if (typeof label !== 'string' || HAS_CONTROL.test(label)) return { ok: false, field: 'label' };
	const trimmed = label.normalize('NFC').trim();
	if (codePoints(trimmed) > 60) return { ok: false, field: 'label' };
	return { ok: true, template: args.template, label: trimmed };
}

/** @param {string} code @param {string} reason @param {Record<string, any>} [more] */
const refused = (code, reason, more = {}) =>
	new UcepError(code, reason, { data: { field: 'template', reason, ...more } });

/** @param {number} ms */
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** @param {number} length */
const randomKey = (length) =>
	Array.from(crypto.getRandomValues(new Uint8Array(length)), (b) =>
		b.toString(16).padStart(2, '0')
	).join('');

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
 *   times?: Partial<typeof FORM_LINK_TIMES>,
 *   answer?: { search?: (args: any) => any, get?: (args: any) => any, formLink?: (args: any) => any, add?: (args: any) => any }
 * }} init answer: replaces a command's answer, for a provider that breaks the
 *   rules; times: deContact's for `form-link`, shorter in the specs
 */
export function fakeAddressBook({
	libp2p,
	cards = CARDS,
	now = Date.now,
	perHour = {},
	times = {},
	answer = {}
}) {
	const limits = { ...PER_HOUR, ...perHour };
	const waits = { ...FORM_LINK_TIMES, ...times };
	/** the address book's cards: the given ones, and those filled in through a form link */
	const book = [...cards];
	/** @type {Map<string, number[]>} */
	const seen = new Map();
	/** How often each command ran, for the specs; for `form-link`, each request. */
	const calls = {
		search: 0,
		get: 0,
		/** @type {{ requestId: string, template: string, label: string }[]} */
		formLink: [],
		/** @type {{ id: string, peerId: string }[]} each `add` that reached the command */
		add: []
	};

	// add (deContact: contacts-provider.js)
	/** @type {Map<string, { ref: string, at: number }>} `${peerId} ${id}` -> the card added for it */
	const added = new Map();
	/** @type {Map<string, Promise<{ ref: string }>>} an `add` still running: sent twice at once is one card */
	const adding = new Map();
	/** @type {Map<string, { label: string, at: number }>} ref -> the app that added the card, and when */
	const marks = new Map();
	/** the grants and invitations, kept when the address book is opened again */
	const store = { grants: memoryStore(), invitations: memoryStore() };

	// form-link (deContact: form-link-requests.js, form-store.js)
	/** @type {Map<string, Uint8Array>} templates the person added, by CID */
	const templates = new Map();
	/** @type {Set<string>} `${grantId} ${cid}` the person declined */
	const declined = new Set();
	/** @type {{ link: string, cid: string, label: string, grantId: string, requestId?: string, createdAt: number, expiresAt: number, state: 'open' | 'used' | 'cancelled' }[]} */
	const links = [];
	/** @type {Map<string, any>} the open question of each grant: fetching, or asking the person */
	const questions = new Map();
	/** @type {Map<string, [string, string]>} what fetching found, answered to the next request once */
	const outcomes = new Map();
	/** How the address book fetches a template it has not added: by default it cannot. */
	const network = {
		/** @type {(cid: string) => Promise<Uint8Array>} */
		fetchTemplate: async () => {
			throw new Error('no peer has the block');
		}
	};

	/** @param {string} grantId */
	const openFor = (grantId) =>
		links.filter((it) => it.grantId === grantId && it.state === 'open' && it.expiresAt > now());

	/** @param {typeof links[number]} made */
	const answerOf = (made) => ({
		link: made.link,
		expiresAt: new Date(made.expiresAt).toISOString()
	});

	/** @param {any} question */
	const pendingError = (question) =>
		refused('UNAVAILABLE', 'template-pending', {
			retryAfterMs: question.state === 'asking' ? waits.retryAsking : waits.retryFetching
		});

	/** @param {string} key */
	function takeOutcome(key) {
		const outcome = outcomes.get(key);
		if (!outcome) return;
		outcomes.delete(key);
		throw refused(...outcome);
	}

	/** @param {any} question */
	async function fetchAndAsk(question) {
		const key = `${question.grantId} ${question.cid}`;
		const done = (/** @type {[string, string]} */ outcome) => {
			if (questions.get(question.grantId) !== question) return;
			questions.delete(question.grantId);
			outcomes.set(key, outcome);
		};
		let file;
		try {
			file = await network.fetchTemplate(question.cid);
		} catch {
			return done(['UNAVAILABLE', 'template-unreachable']);
		}
		try {
			await readTemplate(question.cid, file);
		} catch {
			return done(['INVALID_ARGUMENTS', 'template-invalid']);
		}
		if (questions.get(question.grantId) !== question) return;
		Object.assign(question, { state: 'asking', file });
	}

	/** @param {{ cid: string, label: string, grantId: string, requestId?: string }} request */
	function makeLink({ cid, label, grantId, requestId }) {
		const createdAt = now();
		const made = {
			link: `https://adressbuch.example/#/form/did:key:z6MkBeispiel?k=${randomKey(16)}`,
			cid,
			label,
			grantId,
			...(requestId ? { requestId } : {}),
			createdAt,
			expiresAt: createdAt + LINK_DAYS * DAY,
			state: /** @type {const} */ ('open')
		};
		links.push(made);
		return made;
	}

	/** @param {{ template: string, label: string, grant: any, requestId?: string }} request */
	async function formLink({ template: cid, label, grant, requestId }) {
		try {
			parseTemplateCid(cid);
		} catch {
			throw refused('INVALID_ARGUMENTS', 'template-invalid');
		}
		const { grantId } = grant;
		const earlier = requestId
			? links.find(
					(it) => it.grantId === grantId && it.requestId === requestId && it.createdAt > now() - DAY
				)
			: undefined;
		if (earlier) return answerOf(earlier);
		if (templates.has(cid)) {
			if (openFor(grantId).length >= MAX_OPEN_LINKS) {
				throw new UcepError('RATE_LIMITED', 'too-many-open-links', {
					data: { reason: 'too-many-open-links' }
				});
			}
			return answerOf(makeLink({ cid, label, grantId, requestId }));
		}
		const key = `${grantId} ${cid}`;
		if (declined.has(key)) throw refused('INVALID_ARGUMENTS', 'template-declined');
		takeOutcome(key);
		const open = questions.get(grantId);
		if (open) throw pendingError(open);
		const question = { grantId, cid, app: grant.label ?? '', state: 'fetching' };
		questions.set(grantId, question);
		await Promise.race([fetchAndAsk(question), sleep(waits.fetchWait)]);
		takeOutcome(key);
		throw pendingError(questions.get(grantId) ?? question);
	}
	/** @param {string} grantId @param {'search' | 'get' | 'add'} command */
	function take(grantId, command) {
		const at = now();
		const key = `${grantId} ${command}`;
		const times = (seen.get(key) ?? []).filter((time) => time > at - HOUR);
		if (times.length >= limits[command]) {
			seen.set(key, times);
			throw new UcepError('RATE_LIMITED', `at most ${limits[command]} an hour`, {
				data: {
					...(command === 'add' ? { reason: 'too-many-cards' } : {}),
					retryAfterMs: times[0] + HOUR - at
				}
			});
		}
		times.push(at);
		seen.set(key, times);
	}

	/**
	 * `add`, as deContact answers it.
	 * @param {{ argsJson: any, grant: any, peerId: string }} ctx
	 */
	async function add({ argsJson, grant, peerId }) {
		const args = addArgsOf(argsJson);
		if (!args.ok) throw invalid(args.field, args.reason);
		calls.add.push({ id: args.id, peerId });
		if (answer.add) return answer.add(args);
		// kept per app (its PeerId), not per grant: pairing again keeps them
		const key = `${peerId} ${args.id}`;
		const running = adding.get(key);
		if (running) return running;
		const made = (async () => {
			const known = added.get(key);
			if (known) return { ref: known.ref };
			take(grant.grantId, 'add');
			const at = now();
			const card = args.card;
			const joined = [card.givenName, card.familyName].filter(Boolean).join(' ');
			const ref = randomKey(8);
			book.push({ ...card, ...(card.name || !joined ? {} : { name: joined }), ref });
			marks.set(ref, { label: String(grant.label ?? ''), at });
			added.set(key, { ref, at });
			return { ref };
		})();
		adding.set(key, made);
		try {
			return await made;
		} finally {
			adding.delete(key);
		}
	}

	const commands = {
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
				return search(book, /** @type {string} */ (args.query), /** @type {number} */ (args.limit));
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
				const card = book.find((it) => it.ref === args.ref);
				if (!card) throw invalid('ref', 'unknown-card');
				return structuredClone(card);
			}
		},
		'form-link': {
			scope: SCOPES.formLink,
			idempotent: true,
			/** @param {{ argsJson: any, grant: any, requestId: string }} ctx */
			handler: async ({ argsJson, grant, requestId }) => {
				const args = formLinkArgsOf(argsJson);
				if (!args.ok) throw invalid(/** @type {string} */ (args.field));
				const request = {
					template: /** @type {string} */ (args.template),
					label: /** @type {string} */ (args.label)
				};
				calls.formLink.push({ requestId, ...request });
				if (answer.formLink) return answer.formLink(request);
				return formLink({ ...request, grant, requestId });
			}
		},
		add: { scope: SCOPES.create, idempotent: true, handler: add }
	};

	/** @type {any[]} pairings waiting for the human */
	const pending = [];

	/** The address book open on `node`. @param {any} node */
	function providerOn(node) {
		const made = createProvider({
			libp2p: node,
			manifest: {
				id: 'contacts',
				name: 'Adressbuch',
				version: '0.2.0',
				description: 'The cards of an address book, for the apps its owner pairs with it',
				scopes: Object.values(SCOPES).map((name) => ({ name, description: name }))
			},
			commands,
			pairingModes: ['INVITATION', 'IN_BAND'],
			confirmInvitations: true,
			requireDid: true,
			store
		});
		made.events.addEventListener('pairing:pending', (/** @type {any} */ e) => {
			pending.push(e.detail);
		});
		return made;
	}
	let provider = providerOn(libp2p);

	return {
		get provider() {
			return provider;
		},
		/**
		 * The address book opened again, on `node`, which has the same key: its
		 * grants, cards and the ids apps added under stay. Started.
		 *
		 * @param {any} node
		 */
		async reopen(node) {
			provider = providerOn(node);
			await provider.start();
			return provider;
		},
		/** The commands, for specs that run the spec's sequences without a network. */
		commands,
		calls,
		/** the cards, as the address book holds them now */
		cards: () => book,
		/** the cards apps added: each with the label of the app that added it, and when */
		added: () =>
			book
				.filter((card) => marks.has(card.ref))
				.map((card) => ({
					card,
					.../** @type {{ label: string, at: number }} */ (marks.get(card.ref))
				})),
		pending,
		network,
		/** the links made, open or not */
		links,
		/**
		 * The person adds a template from a file, in the address book's
		 * settings: refused (TemplateRefused) when it breaks a rule.
		 *
		 * @param {Uint8Array} bytes
		 * @returns {Promise<string>} its CID
		 */
		async addTemplateFile(bytes) {
			const cid = await templateCidOf(bytes);
			await readTemplate(cid, bytes);
			templates.set(cid, bytes);
			return cid;
		},
		/** @param {string} cid */
		hasTemplate: (cid) => templates.has(cid),
		/** The person removes a template; links made from it keep working. @param {string} cid */
		removeTemplate: (cid) => templates.delete(cid),
		/** the question the address book shows its person now, if any */
		question: () => [...questions.values()].find((it) => it.state === 'asking') ?? null,
		/**
		 * The person answers the address book's question about a template:
		 * add it, or decline it for this app.
		 *
		 * @param {boolean} add
		 */
		answerQuestion(add) {
			const question = [...questions.values()].find((it) => it.state === 'asking');
			if (!question) throw new Error('no question is open');
			questions.delete(question.grantId);
			if (add) templates.set(question.cid, question.file);
			else declined.add(`${question.grantId} ${question.cid}`);
		},
		/**
		 * The new contact fills in the form behind a link and saves: one card
		 * in the address book, the link used up.
		 *
		 * @param {string} link
		 * @param {Record<string, any>} card the card the form makes, without its ref
		 * @returns {string} the new card's ref
		 */
		fillForm(link, card) {
			const made = links.find((it) => it.link === link);
			if (!made || made.state !== 'open' || made.expiresAt <= now()) {
				throw new Error('the link is used up or unknown');
			}
			made.state = 'used';
			const ref = randomKey(8);
			book.push({ addresses: [], emails: [], phones: [], extras: [], ...card, ref });
			return ref;
		},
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
