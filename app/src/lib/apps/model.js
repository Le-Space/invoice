// What the app switch shows (constellation.js), from what the app already
// knows: the address book it is paired with, the apps paired with it, the
// ones asking now, and the two that would fit. Pure (model.spec.js).
//
// It says no more than the app knows. "Not reachable" needs somebody to have
// looked (AppSwitch.svelte does while the panel is open), and an app that
// fits but is not connected is never said to be there: UCEP finds an app only
// once it is connected to.

import { REQUESTED_SCOPES, SCOPES as CONTACT_SCOPES } from '../contacts/cards.js';
import { DEFAULT_CONTACTS_URL } from '../contacts/keys.js';
import { shortId } from '../ucep/peers.js';
import { SCOPE_TEXT } from '../ucep/scopes.js';

/** @typedef {import('./constellation.js').App} App */

/** The label Belege pairs under (Le-Space/belege, app/src/lib/session/network.js). */
export const BELEGE = 'Belege';

/** How the known apps look. The colours are the page's (app.css), one per theme. */
export const LOOKS = Object.freeze({
	self: {
		color: 'var(--app-invoice)',
		glyph: 'M6 3h9l4 4v14H6zM15 3v4h4M14.8 11.4a3 3 0 1 0 0 4.6M8.8 12.9h4M8.8 14.6h4'
	},
	contacts: {
		color: 'var(--app-contacts)',
		glyph:
			'M5 6h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2zM10.3 11a1.8 1.8 0 1 1-3.6 0 1.8 1.8 0 0 1 3.6 0zM5.8 15.4c.6-1.6 4.8-1.6 5.4 0M14.5 10.2h3.6M14.5 13.6h2.4'
	},
	belege: {
		color: 'var(--app-belege)',
		glyph: 'M6 3h12v18l-2-1.6-2 1.6-2-1.6-2 1.6-2-1.6L6 21zM9 8h6M9 12h4'
	}
});

/** Where Belege is opened. */
export const BELEGE_URL = 'https://belege.le-space.de/';

/** @type {Readonly<Record<'off' | 'starting' | 'running' | 'failed', 'off' | 'starting' | 'on' | 'failed'>>} */
const NETWORK = Object.freeze({
	off: 'off',
	starting: 'starting',
	running: 'on',
	failed: 'failed'
});

/** @param {string} scope @returns {string} its key among the contacts scopes' names, or '' */
const contactScope = (scope) =>
	Object.entries(CONTACT_SCOPES).find(([, name]) => name === scope)?.[0] ?? '';

/**
 * @param {object} known
 * @param {{ status: 'off' | 'starting' | 'running' | 'failed', peers: { id: string }[], grants: any[], pending: any[] }} known.ucep
 * @param {{ book: import('../contacts/consumer.js').ContactsBook | null, reach: string }} known.contacts
 * @param {Record<string, 'looking' | 'away' | 'here'>} known.found what looking for a peer gave, by peer id
 * @param {Record<string, 'approved' | 'wrong' | 'gone'>} known.answers what approving a pairing gave, by its id
 * @param {(key: string, values?: Record<string, string>) => string} t
 * @returns {{ network: 'off' | 'starting' | 'on' | 'failed', apps: App[], peers: Record<string, string>, grants: Record<string, string>, asks: Record<string, string> }}
 *   the apps, those asking first; and by an app's id its peer id, its grant, its pending pairing
 */
export function switchState({ ucep, contacts, found, answers }, t) {
	const running = ucep.status === 'running';
	const connected = new Set(ucep.peers.map((peer) => peer.id));
	/** @param {string} peer @returns {App['presence']} */
	const presence = (peer) =>
		!running ? 'unknown' : connected.has(peer) ? 'here' : (found[peer] ?? 'unknown');
	/** @param {string | number} at */
	const since = (at) =>
		t('apps.since', {
			when: new Intl.DateTimeFormat('de-DE', { dateStyle: 'medium' }).format(new Date(at))
		});

	/** @type {App[]} */
	const asking = [];
	/** @type {App[]} */
	const paired = [];
	/** @type {App[]} */
	const possible = [];
	/** @type {Record<string, string>} */
	const peers = {};
	/** @type {Record<string, string>} */
	const grants = {};
	/** @type {Record<string, string>} */
	const asks = {};

	for (const pending of ucep.pending) {
		const id = `asks:${pending.id}`;
		const answer = answers[pending.id];
		asks[id] = pending.id;
		// Its name is what it calls itself: no known app's sign and colour yet.
		asking.push({
			id,
			state: 'asks',
			name: pending.label || t('ucep.pairing.unnamed'),
			who: t('apps.unconfirmed'),
			can: pending.scopes.map((/** @type {string} */ scope) => scopeText(scope, t)),
			short: shortId(pending.peerId),
			...(answer === 'approved' ? { approved: true } : {}),
			...(answer === 'wrong' || answer === 'gone' ? { error: t(`apps.answer.${answer}`) } : {})
		});
	}

	const book = contacts.book;
	if (book) {
		const missing = REQUESTED_SCOPES.filter((scope) => !book.scopes.includes(scope));
		const ended = contacts.reach === 'revoked';
		peers.contacts = book.peerId;
		paired.push({
			id: 'contacts',
			...LOOKS.contacts,
			state: ended ? 'ended' : 'paired',
			...(ended ? {} : { presence: presence(book.peerId) }),
			name: book.name ?? t('apps.contacts.name'),
			who: ended ? t('apps.contacts.ended') : since(book.pairedAt),
			canTitle: t('apps.contacts.canTitle'),
			can: book.scopes.map((scope) => {
				const key = contactScope(scope);
				return key ? t(`contacts.pair.scopeNames.${key}`) : scope;
			}),
			...(ended
				? { action: t('apps.again') }
				: missing.length
					? { note: t('apps.contacts.more'), action: t('apps.again') }
					: {}),
			url: book.publicUrl ?? DEFAULT_CONTACTS_URL,
			short: shortId(book.peerId)
		});
	} else {
		possible.push({
			id: 'contacts',
			...LOOKS.contacts,
			state: 'possible',
			name: t('apps.contacts.name'),
			who: t('apps.contacts.use'),
			canTitle: t('apps.contacts.couldTitle'),
			can: REQUESTED_SCOPES.map((scope) => t(`contacts.pair.scopeNames.${contactScope(scope)}`)),
			url: DEFAULT_CONTACTS_URL
		});
	}

	let belege = false;
	for (const grant of ucep.grants) {
		// The first one paired as Belege takes Belege's place, so that its
		// thread closes where it was dotted.
		const known = grant.label === BELEGE;
		const id = known && !belege ? 'belege' : `grant:${grant.grantId}`;
		belege ||= known;
		peers[id] = grant.consumerPeerId;
		grants[id] = grant.grantId;
		paired.push({
			id,
			...(known ? { ...LOOKS.belege, url: BELEGE_URL } : {}),
			state: 'paired',
			presence: presence(grant.consumerPeerId),
			name: grant.label || t('ucep.pairing.unnamed'),
			who: since(grant.createdAt),
			canTitle: t('apps.mayTitle', { name: grant.label || t('ucep.pairing.unnamed') }),
			can: grant.scopes.map((/** @type {string} */ scope) => scopeText(scope, t)),
			short: shortId(grant.consumerPeerId),
			// revoking needs the provider, which runs with the network
			...(running ? {} : { fixed: true })
		});
	}
	if (!belege) {
		possible.push({
			id: 'belege',
			...LOOKS.belege,
			state: 'possible',
			name: BELEGE,
			who: t('apps.belege.use'),
			canTitle: t('apps.belege.couldTitle'),
			can: Object.keys(SCOPE_TEXT).map((scope) => scopeText(scope, t)),
			url: BELEGE_URL
		});
	}

	return {
		network: NETWORK[ucep.status],
		apps: [...asking, ...paired, ...possible],
		peers,
		grants,
		asks
	};
}

/**
 * A scope of this app's extension in a few words; one it does not know, as it is.
 *
 * @param {string} scope
 * @param {(key: string) => string} t
 */
function scopeText(scope, t) {
	const text = /** @type {Record<string, string>} */ (SCOPE_TEXT)[scope];
	return text ? t(text.replace('ucep.scopes.', 'apps.scopes.')) : scope;
}
