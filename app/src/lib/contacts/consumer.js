// The invoice app as a consumer of an address book's `contacts` extension
// (Le-Space/ucep-spec, extensions/contacts.md; Le-Space/invoice#90): paired
// once, it searches the address book from the draft's customer field and
// takes over the card the person picks.
//
// - Pairing takes what the address book shows: an invitation (link or QR
//   code text), or its provider link while it lets apps ask by code. Either
//   way the address book's human compares six digits and says yes. The grant
//   is bound to the passkey's DID (did-proof.js): `contacts` requires one.
//   The passkey provider spells that P-256 key with the uncompressed point;
//   the library binds the compressed spelling (`canonicalDidKey`), the one an
//   address book checks and shows.
// - Only `contacts:card:search` and `contacts:card:read` are asked for. The
//   address book may grant fewer; the app offers only what was granted.
// - What the app keeps of the pairing – the address book's PeerId, the
//   addresses it was reached at, the scopes granted, and the grant – is in the
//   sealed settings. The catalogue of what peers serve lives in memory: after
//   a reload the app reaches the address book again at those addresses.
// - The address book answers only while it is open. When it cannot be
//   reached, the draft is typed by hand, as always.

import {
	canonicalDidKey,
	createConsumer,
	invitationTranscript,
	parseInvitation,
	parseProviderInput,
	transcriptHash
} from '@le-space/ucep';
import { getSetting, setSetting } from '../store/settings.js';
import { collectionKeyValue } from '../ucep/store.js';
import { BOOK_SETTING, GRANT_PREFIX, bookOf } from './keys.js';
import {
	EXTENSION_ID,
	NEEDED_VERSION,
	REQUESTED_SCOPES,
	SCOPES,
	cardOf,
	searchAnswerOf,
	searchQuery
} from './cards.js';

export { BOOK_SETTING, DEFAULT_CONTACTS_URL, GRANT_PREFIX } from './keys.js';

/**
 * @typedef {{
 *   peerId: string,
 *   addrs: string[],
 *   scopes: string[],
 *   pairedAt: string,
 *   name?: string,
 *   publicUrl?: string
 * }} ContactsBook what the app keeps of the address book it is paired with
 * @typedef {import('../store/repository.js').Collection} Collection
 */

/** Something the person can be told about the address book, in one word. */
export class ContactsProblem extends Error {
	/**
	 * @param {'offline' | 'revoked' | 'locked' | 'rate-limited' | 'unknown-card' | 'not-contacts' | 'no-grant' | 'answer'
	 *   | 'denied' | 'expired' | 'timeout' | 'did' | 'passkey' | 'other'} kind
	 * @param {string} [message]
	 * @param {{ cause?: unknown, retryAfterMs?: number }} [details]
	 */
	constructor(kind, message = kind, { cause, retryAfterMs } = {}) {
		super(message, { cause });
		this.name = 'ContactsProblem';
		this.kind = kind;
		if (retryAfterMs !== undefined) this.retryAfterMs = retryAfterMs;
	}
}

/**
 * What an error from the address book means for the person.
 *
 * @param {unknown} error
 * @returns {ContactsProblem}
 */
export function problemOf(error) {
	if (error instanceof ContactsProblem) return error;
	const e = /** @type {any} */ (error);
	const reason = e?.data?.reason;
	const message = e instanceof Error ? e.message : String(error);
	switch (e?.code) {
		case 'PAIRING_REQUIRED':
		case 'GRANT_EXPIRED':
			return new ContactsProblem('revoked', message, { cause: error });
		case 'SCOPE_MISSING':
			return new ContactsProblem('no-grant', message, { cause: error });
		case 'UNAVAILABLE':
			return new ContactsProblem('locked', message, { cause: error });
		case 'RATE_LIMITED':
			return new ContactsProblem('rate-limited', message, {
				cause: error,
				...(Number.isFinite(e?.data?.retryAfterMs) ? { retryAfterMs: e.data.retryAfterMs } : {})
			});
		case 'INVALID_ARGUMENTS':
			if (reason === 'unknown-card')
				return new ContactsProblem('unknown-card', message, { cause: error });
			return new ContactsProblem('other', message, { cause: error });
		case 'UNKNOWN_EXTENSION':
			return new ContactsProblem('offline', message, { cause: error });
		// pairing
		case 'PAIRING_DENIED':
		case 'PAIRING_DISABLED':
			return new ContactsProblem('denied', message, { cause: error });
		case 'INVITATION_EXPIRED':
		case 'PAIRING_PROOF_INVALID':
			return new ContactsProblem('expired', message, { cause: error });
		case 'PAIRING_UNKNOWN':
			return new ContactsProblem('timeout', message, { cause: error });
		case 'DID_REQUIRED':
		case 'DID_SIGNATURE_INVALID':
			return new ContactsProblem('did', message, { cause: error });
		default:
			break;
	}
	if (e?.name === 'ContactsAnswerError')
		return new ContactsProblem('answer', message, { cause: error });
	// The passkey's prompt was cancelled or refused (WebAuthn), or it gave nothing.
	if (e?.name === 'NotAllowedError' || e?.name === 'SecurityError' || e?.name === 'PasskeyError') {
		return new ContactsProblem('passkey', message, { cause: error });
	}
	// No code: the dial failed, the stream was reset, or the answer took too long.
	if (!e?.code) return new ContactsProblem('offline', message, { cause: error });
	return new ContactsProblem('other', message, { cause: error });
}

/**
 * The consumer, on the UCEP node, with its grants in the sealed settings.
 *
 * @param {{
 *   libp2p: any,
 *   settings: Collection,
 *   label: string,
 *   did: string,
 *   signDid: (transcriptHash: Uint8Array) => Promise<any>
 * }} init label: what the address book shows of this app; did, signDid: the
 *   passkey's DID, as the passkey provider spells it, and its proof (did-proof.js)
 * @returns {{ consumer: ReturnType<typeof createConsumer>, grants: any, did: string }} did:
 *   the DID the address book knows this app by, in the spelling it checks and shows
 */
export function createContactsConsumer({ libp2p, settings, label, did, signDid }) {
	const grants = collectionKeyValue(settings, GRANT_PREFIX);
	const consumer = createConsumer({ libp2p, label, did, signDid, store: { grants } });
	return { consumer, grants, did: canonicalDidKey(did) };
}

/** @param {Collection} settings @returns {Promise<ContactsBook | null>} */
export async function pairedBook(settings) {
	return bookOf(await getSetting(settings, BOOK_SETTING));
}

/** @param {unknown} url @returns {string | undefined} an https URL, else nothing */
function httpsUrl(url) {
	if (typeof url !== 'string' || url.length > 200) return undefined;
	try {
		const parsed = new URL(url);
		return parsed.protocol === 'https:' && !parsed.username && !parsed.password
			? parsed.toString()
			: undefined;
	} catch {
		return undefined;
	}
}

/** @param {unknown} text */
function shortText(text) {
	if (typeof text !== 'string') return undefined;
	const clean = text.replace(/[\p{Cc}\u2028\u2029]/gu, ' ').trim();
	return clean ? [...clean].slice(0, 60).join('') : undefined;
}

/**
 * What the address book's manifest says of itself, from the catalogue: its
 * name and the page "Open contacts" opens. Untrusted: shown as text only.
 *
 * @param {any} consumer
 * @param {string} peerId
 */
async function manifestOf(consumer, peerId) {
	const entry = (await consumer.catalogue()).find(
		(/** @type {any} */ e) => e.peerId === peerId && e.extensionId === EXTENSION_ID
	);
	const manifest = entry?.manifest;
	const name = shortText(manifest?.name);
	const publicUrl = httpsUrl(manifest?.publicUrl);
	return { ...(name ? { name } : {}), ...(publicUrl ? { publicUrl } : {}) };
}

/**
 * Whether the address book serves `contacts` now, according to the catalogue.
 *
 * @param {any} consumer
 * @param {string} peerId
 */
async function servesContacts(consumer, peerId) {
	return (await consumer.catalogue()).some(
		(/** @type {any} */ e) =>
			e.peerId === peerId && e.extensionId === EXTENSION_ID && e.status === 'online'
	);
}

/**
 * Reach the address book at one of its addresses, or by its PeerId where the
 * node already knows a way, and learn what it serves.
 *
 * @param {any} consumer
 * @param {Pick<ContactsBook, 'peerId' | 'addrs'>} book
 * @returns {Promise<boolean>} whether it serves `contacts` now
 */
export async function reachBook(consumer, book) {
	if (await servesContacts(consumer, book.peerId)) return true;
	for (const target of [...book.addrs, book.peerId]) {
		const found = await consumer.addProvider(target).catch(() => null);
		if (found?.reachable && (await servesContacts(consumer, book.peerId))) return true;
	}
	return false;
}

/**
 * What the person pasted: an invitation of an address book, or its provider
 * link (or bare PeerId) while it lets apps ask by code.
 *
 * @param {string} text
 * @returns {{ mode: 'invitation', invitation: ReturnType<typeof parseInvitation> } | { mode: 'in-band', peerId: string, addrs: string[] }}
 */
export function pairingInput(text) {
	const trimmed = String(text ?? '').trim();
	let invitation = null;
	try {
		invitation = parseInvitation(trimmed);
	} catch {
		// not an invitation: perhaps a provider link
	}
	if (invitation) {
		if (invitation.extensionId !== EXTENSION_ID) throw new ContactsProblem('not-contacts');
		return { mode: 'invitation', invitation };
	}
	let link;
	try {
		link = parseProviderInput(trimmed);
	} catch (error) {
		throw new ContactsProblem('not-contacts', undefined, { cause: error });
	}
	if (link.extensionIds.length && !link.extensionIds.includes(EXTENSION_ID)) {
		throw new ContactsProblem('not-contacts');
	}
	return { mode: 'in-band', peerId: link.peerId, addrs: link.addrs };
}

/**
 * The transcript hash an invitation pairing will sign: known before anything
 * is sent, so the click can ask the passkey first (did-proof.js `ahead`).
 *
 * @param {{ invitation: ReturnType<typeof parseInvitation>, consumerPeerId: string, did: string }} params
 */
export async function invitationHash({ invitation, consumerPeerId, did }) {
	return transcriptHash(
		invitationTranscript({
			extensionId: invitation.extensionId,
			invitationId: invitation.invitationId,
			providerPeerId: invitation.providerPeerId,
			consumerPeerId,
			scopes: [...REQUESTED_SCOPES],
			did
		})
	);
}

/**
 * Pair with the address book the pasted text names. `onCode` gets the six
 * digits its human compares and types; the promise settles once they said
 * yes (or no, or two minutes passed).
 *
 * Pairing again replaces the old grant on the address book's side
 * (extensions/contacts.md, "Pairing again replaces the grant"), and here.
 *
 * @param {{
 *   consumer: any,
 *   settings: Collection,
 *   text: string,
 *   onCode: (code: string) => void,
 *   now?: () => Date,
 *   timeoutMs?: number
 * }} params
 * @returns {Promise<ContactsBook>}
 */
export async function pairBook({
	consumer,
	settings,
	text,
	onCode,
	now = () => new Date(),
	timeoutMs
}) {
	const input = pairingInput(text);
	const scopes = [...REQUESTED_SCOPES];
	/** @type {any} */
	let grant;
	/** @type {{ peerId: string, addrs: string[] }} */
	let target;
	try {
		if (input.mode === 'invitation') {
			target = { peerId: input.invitation.providerPeerId, addrs: input.invitation.addrs };
			grant = await consumer.pairWithInvitation(text.trim(), { scopes, onCode, timeoutMs });
		} else {
			target = { peerId: input.peerId, addrs: input.addrs };
			if (!(await reachBook(consumer, target))) throw new ContactsProblem('offline');
			grant = await consumer.pairInBand(input.peerId, EXTENSION_ID, { scopes, onCode, timeoutMs });
		}
	} catch (error) {
		throw problemOf(error);
	}
	/** @type {ContactsBook} */
	const book = {
		peerId: target.peerId,
		addrs: target.addrs,
		scopes: grant.scopes.filter((/** @type {string} */ s) => REQUESTED_SCOPES.includes(s)),
		pairedAt: now().toISOString(),
		...(await manifestOf(consumer, target.peerId))
	};
	await setSetting(settings, BOOK_SETTING, book);
	return book;
}

/**
 * Disconnect: the address book forgets the grant if it can be reached, and
 * the app forgets it either way.
 *
 * @param {{ consumer: any, grants: { delete: (key: string) => Promise<void> }, settings: Collection }} params
 */
export async function disconnectBook({ consumer, grants, settings }) {
	const book = await pairedBook(settings);
	if (!book) return;
	if (await reachBook(consumer, book).catch(() => false)) {
		await consumer.unpair(book.peerId, EXTENSION_ID).catch(() => false);
	}
	await grants.delete(`${book.peerId}|${EXTENSION_ID}`);
	await setSetting(settings, BOOK_SETTING, null);
}

/**
 * @param {ContactsBook} book
 * @param {string} scope
 */
export const granted = (book, scope) => Boolean(book?.scopes?.includes(scope));

/**
 * @param {any} consumer
 * @param {ContactsBook} book
 * @param {string} command
 * @param {Record<string, unknown>} args
 * @param {AbortSignal} [signal]
 */
async function call(consumer, book, command, args, signal) {
	if (!(await reachBook(consumer, book))) throw new ContactsProblem('offline');
	try {
		return await consumer.call(book.peerId, EXTENSION_ID, command, args, {
			version: NEEDED_VERSION,
			...(signal ? { signal } : {})
		});
	} catch (error) {
		throw problemOf(error);
	}
}

/**
 * Search the address book as the person types (`search`, at most ten
 * matches). A query too short or too long is not sent: no matches.
 *
 * @param {{ consumer: any, book: ContactsBook, query: string, signal?: AbortSignal }} params
 * @returns {Promise<import('./cards.js').SearchAnswer>}
 */
export async function searchBook({ consumer, book, query, signal }) {
	const q = searchQuery(query);
	if (!q) return { cards: [], more: false };
	if (!granted(book, SCOPES.search)) throw new ContactsProblem('no-grant');
	const answer = await call(consumer, book, 'search', { query: q }, signal);
	try {
		return searchAnswerOf(answer);
	} catch (error) {
		throw problemOf(error);
	}
}

/**
 * The card the person picked (`get`), checked.
 *
 * @param {{ consumer: any, book: ContactsBook, ref: string, signal?: AbortSignal }} params
 * @returns {Promise<import('./cards.js').Card>}
 */
export async function cardFromBook({ consumer, book, ref, signal }) {
	if (!granted(book, SCOPES.read)) throw new ContactsProblem('no-grant');
	const answer = await call(consumer, book, 'get', { ref }, signal);
	try {
		const card = cardOf(answer);
		if (card.ref !== ref) throw new ContactsProblem('answer', 'another card than asked for');
		return card;
	} catch (error) {
		throw problemOf(error);
	}
}
