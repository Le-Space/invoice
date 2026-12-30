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
// - Only `contacts:card:search`, `contacts:card:read`,
//   `contacts:card:create` and `contacts:form-link:create` are asked for. The
//   address book may grant fewer; the app offers only what was granted.
// - A new customer typed in the draft: `add` with a card checked before it
//   was queued (added-card.js) and the id the app chose for it (outbox.js).
// - A new customer by link: `form-link` with this app's billing template
//   (form-link.js), asked again while the address book fetches the template
//   or asks its person.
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
import { ADD_VERSION, addAnswerOf } from './added-card.js';
import {
	EXTENSION_ID,
	NEEDED_VERSION,
	REQUESTED_SCOPES,
	SCOPES,
	cardOf,
	searchAnswerOf,
	searchQuery
} from './cards.js';
import {
	BILLING_TEMPLATE_CID,
	FORM_LINK_PATIENCE,
	formLinkAnswerOf,
	formLinkLabel,
	pendingWait
} from './form-link.js';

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
	 * @param {'offline' | 'revoked' | 'locked' | 'rate-limited' | 'unknown-card' | 'not-contacts' | 'not-serving'
	 *   | 'no-grant' | 'answer'
	 *   | 'denied' | 'expired' | 'timeout' | 'did' | 'passkey' | 'template-pending' | 'template-unreachable'
	 *   | 'template-declined' | 'template-invalid' | 'too-many-links' | 'card-invalid' | 'too-many-cards'
	 *   | 'other'} kind
	 * @param {string} [message]
	 * @param {{ cause?: unknown, retryAfterMs?: number, field?: string }} [details] field: for
	 *   `card-invalid`, the JSON Pointer of what the address book refused
	 */
	constructor(kind, message = kind, { cause, retryAfterMs, field } = {}) {
		super(message, { cause });
		this.name = 'ContactsProblem';
		this.kind = kind;
		if (retryAfterMs !== undefined) this.retryAfterMs = retryAfterMs;
		if (field !== undefined) this.field = field;
		/**
		 * For `form-link`: the requestId to ask with again. Set when no answer
		 * came, which may have made a link: asking with the same id gets that
		 * one, not a second. Absent after an answer, which made nothing.
		 * @type {string | undefined}
		 */
		this.requestId = undefined;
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
			if (reason === 'template-pending' || reason === 'template-unreachable') {
				return new ContactsProblem(reason, message, {
					cause: error,
					...(Number.isFinite(e?.data?.retryAfterMs) ? { retryAfterMs: e.data.retryAfterMs } : {})
				});
			}
			return new ContactsProblem('locked', message, { cause: error });
		case 'RATE_LIMITED':
			return new ContactsProblem(
				reason === 'too-many-open-links'
					? 'too-many-links'
					: reason === 'too-many-cards'
						? 'too-many-cards'
						: 'rate-limited',
				message,
				{
					cause: error,
					...(Number.isFinite(e?.data?.retryAfterMs) ? { retryAfterMs: e.data.retryAfterMs } : {})
				}
			);
		case 'INVALID_ARGUMENTS':
			if (
				reason === 'unknown-card' ||
				reason === 'template-declined' ||
				reason === 'template-invalid'
			)
				return new ContactsProblem(reason, message, { cause: error });
			if (reason === 'card-invalid') {
				return new ContactsProblem('card-invalid', message, {
					cause: error,
					...(typeof e?.data?.field === 'string' ? { field: e.data.field } : {})
				});
			}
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
		// The peer answered the dial, but nothing said that it serves `contacts`:
		// it does not, or its identify message never arrived. That is not
		// "nicht erreichbar", which sends the person looking for a closed tab.
		// (In a call after pairing, problemOf keeps it as `offline`: the card
		// waits and is sent again.)
		if (/** @type {any} */ (error)?.code === 'UNKNOWN_EXTENSION') {
			throw new ContactsProblem('not-serving', /** @type {any} */ (error).message, {
				cause: error
			});
		}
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
 * @param {string} [requestId] for an idempotent command: the same id, the same answer
 * @param {string} [version] the oldest version of `contacts` that has the command
 */
async function call(consumer, book, command, args, signal, requestId, version = NEEDED_VERSION) {
	if (!(await reachBook(consumer, book))) throw new ContactsProblem('offline');
	try {
		return await consumer.call(book.peerId, EXTENSION_ID, command, args, {
			version,
			...(signal ? { signal } : {}),
			...(requestId ? { requestId } : {})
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

/** A new requestId: 22 characters of base64url, well within the 128 bytes UCEP allows. */
export function newRequestId() {
	const bytes = crypto.getRandomValues(new Uint8Array(16));
	return btoa(String.fromCharCode(...bytes))
		.replace(/\+/g, '-')
		.replace(/\//g, '_')
		.replace(/=+$/, '');
}

/**
 * One `form-link` request for this app's billing template, the answer
 * checked. The same `requestId` within a day gets the same link.
 *
 * @param {{ consumer: any, book: ContactsBook, label?: string, requestId: string, signal?: AbortSignal, now?: () => number }} params
 * @returns {Promise<{ link: string, expiresAt: string }>}
 */
export async function formLinkFromBook({
	consumer,
	book,
	label = '',
	requestId,
	signal,
	now = Date.now
}) {
	if (!granted(book, SCOPES.formLink)) throw new ContactsProblem('no-grant');
	const cleaned = formLinkLabel(label);
	const args = { template: BILLING_TEMPLATE_CID, ...(cleaned ? { label: cleaned } : {}) };
	const answer = await call(consumer, book, 'form-link', args, signal, requestId);
	try {
		return formLinkAnswerOf(answer, now());
	} catch (error) {
		throw problemOf(error);
	}
}

/** @param {number} ms @param {AbortSignal} [signal] */
function delay(ms, signal) {
	return new Promise((resolve, reject) => {
		if (signal?.aborted) return reject(signal.reason);
		const timer = setTimeout(resolve, ms);
		signal?.addEventListener(
			'abort',
			() => {
				clearTimeout(timer);
				reject(signal.reason);
			},
			{ once: true }
		);
	});
}

/**
 * Ask for a form link until the address book gives one or says why not.
 *
 * - `template-pending`: the address book is fetching the template or asking
 *   its person. Ask again after `retryAfterMs`, with a new requestId, since
 *   that answer made nothing (extensions/contacts.md). `onPending` hears of
 *   each wait. After FORM_LINK_PATIENCE.totalMs the pending problem is thrown.
 * - No answer at all (the stream broke, the address book closed): thrown with
 *   `requestId` set, so that asking again with it gets the link the lost
 *   answer may have carried, not a second one.
 * - Any other answer ends it: a link, or a problem to tell the person.
 *
 * @param {{
 *   consumer: any,
 *   book: ContactsBook,
 *   label?: string,
 *   requestId?: string,
 *   onPending?: (waitMs: number) => void,
 *   signal?: AbortSignal,
 *   now?: () => number,
 *   wait?: (ms: number, signal?: AbortSignal) => Promise<unknown>,
 *   patienceMs?: number
 * }} params
 * @returns {Promise<{ link: string, expiresAt: string }>}
 */
export async function askFormLink({
	consumer,
	book,
	label = '',
	requestId = newRequestId(),
	onPending,
	signal,
	now = Date.now,
	wait = delay,
	patienceMs = FORM_LINK_PATIENCE.totalMs
}) {
	const until = now() + patienceMs;
	let id = requestId;
	for (;;) {
		try {
			return await formLinkFromBook({ consumer, book, label, requestId: id, signal, now });
		} catch (error) {
			const problem = problemOf(error);
			const answered = Boolean(/** @type {any} */ (problem.cause)?.code);
			if (problem.kind !== 'template-pending') {
				if (!answered && problem.kind !== 'no-grant' && problem.kind !== 'answer') {
					problem.requestId = id;
				}
				throw problem;
			}
			const ms = pendingWait(problem.retryAfterMs);
			if (now() + ms > until) throw problem;
			onPending?.(ms);
			signal?.throwIfAborted();
			await wait(ms, signal);
			signal?.throwIfAborted();
			id = newRequestId();
		}
	}
}

/**
 * Add the card of a customer typed in the draft (`add`): checked before it
 * was queued (added-card.js), sent with the id the app chose for it once, so
 * that sending it again after a lost answer gets the same card's `ref`, never
 * a second card. The address book always adds and never says that a similar
 * card exists; the draft searches first.
 *
 * @param {{ consumer: any, book: ContactsBook, id: string, card: import('./added-card.js').AddedCard, signal?: AbortSignal }} params
 * @returns {Promise<string>} the new card's `ref`
 */
export async function addToBook({ consumer, book, id, card, signal }) {
	if (!granted(book, SCOPES.create)) throw new ContactsProblem('no-grant');
	const answer = await call(consumer, book, 'add', { id, card }, signal, undefined, ADD_VERSION);
	try {
		return addAnswerOf(answer);
	} catch (error) {
		throw problemOf(error);
	}
}
