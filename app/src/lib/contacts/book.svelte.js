// What the pages do with the paired address book (contacts/consumer.js), on
// the session's UCEP node: pair under "Verbindungen", search and pick in the
// draft, ask for a form link, and send the cards of customers typed in the
// draft (outbox.js). The consumer module is loaded when first needed, so the
// draft page does not carry @le-space/ucep and libp2p until someone searches.
//
// Every failure ends in `app.contacts` as something the person can be told;
// none of it keeps the draft from being typed by hand, or from being issued.

import { t } from '../i18n/index.js';
import { app, currentStore, currentUcep } from '../session.svelte.js';
import billingTemplate from './billing-template.json?raw';
import { BILLING_TEMPLATE_FILE } from './form-link.js';
import { newCardId } from './added-card.js';
import { forgetCard, linkSentCard, queueCard, sendWaiting, waitingCards } from './outbox.js';

const load = () => import('./consumer.js');

/** What the person is told about a ContactsProblem. @param {any} problem */
export function problemText(problem) {
	const kind = typeof problem?.kind === 'string' ? problem.kind : 'other';
	return t(`contacts.problem.${kind}`);
}

/** The consumer and the settings, or null while UCEP is not running. */
function running() {
	const ucep = currentUcep();
	const store = currentStore();
	return ucep?.contacts && store
		? { ucep, contacts: ucep.contacts, settings: store.settings }
		: null;
}

/**
 * The reach a result or a problem shows.
 *
 * @param {any} problem
 */
function noteReach(problem) {
	if (problem?.kind === 'offline') app.contacts.reach = 'offline';
	else if (problem?.kind === 'revoked') app.contacts.reach = 'revoked';
}

/** The address book answered: the cards waiting for it go now. */
function answered() {
	app.contacts.reach = 'online';
	sendIfWaiting();
}

/**
 * Pair with the address book whose invitation or provider link was pasted.
 * The passkey is asked first, inside the click, where the transcript is known
 * already (an invitation); then the six digits show until the address book's
 * human said yes.
 *
 * @param {string} text
 * @returns {Promise<boolean>}
 */
export async function pairContacts(text) {
	const live = running();
	if (!live) {
		app.contacts.error = t('contacts.problem.notRunning');
		return false;
	}
	const { invitationHash, pairBook, pairingInput, problemOf } = await load();
	app.contacts.error = null;
	app.contacts.code = null;
	app.contacts.pairing = true;
	try {
		const input = pairingInput(text);
		if (input.mode === 'invitation') {
			live.contacts.signer.ahead(
				await invitationHash({
					invitation: input.invitation,
					consumerPeerId: live.ucep.node.peerId.toString(),
					did: live.contacts.did
				})
			);
		}
		app.contacts.book = await pairBook({
			consumer: live.contacts.consumer,
			settings: live.settings,
			text,
			onCode: (code) => (app.contacts.code = code)
		});
		// paired again, perhaps with the scope a waiting card needed
		answered();
		return true;
	} catch (error) {
		live.contacts.signer.clear();
		const problem = problemOf(error);
		console.warn('Pairing with the address book failed:', problem.kind, problem.message);
		app.contacts.error = problemText(problem);
		return false;
	} finally {
		app.contacts.pairing = false;
		app.contacts.code = null;
	}
}

/** Disconnect: the address book forgets the grant if it is open, this app either way. */
export async function disconnectContacts() {
	const live = running();
	const store = currentStore();
	if (!store) return;
	if (live) {
		const { disconnectBook } = await load();
		await disconnectBook({
			consumer: live.contacts.consumer,
			grants: live.contacts.grants,
			settings: live.settings
		});
	} else {
		// UCEP not running: forget it here; the address book lists the grant until it is revoked there
		const { setSetting } = await import('../store/settings.js');
		const { BOOK_SETTING, GRANT_PREFIX } = await import('./keys.js');
		const kept = await store.settings.list({
			where: (r) => typeof r.key === 'string' && r.key.startsWith(GRANT_PREFIX)
		});
		for (const r of kept) await store.settings.softDelete(r.id);
		await setSetting(store.settings, BOOK_SETTING, null);
	}
	app.contacts.book = null;
	app.contacts.reach = 'unknown';
	app.contacts.error = null;
}

/**
 * Whether the address book can be reached now.
 *
 * @returns {Promise<boolean>}
 */
export async function checkContacts() {
	const live = running();
	const book = app.contacts.book;
	if (!live || !book) return false;
	app.contacts.reach = 'reaching';
	const { reachBook } = await load();
	const ok = await reachBook(live.contacts.consumer, $state.snapshot(book)).catch(() => false);
	if (ok) answered();
	else app.contacts.reach = 'offline';
	return ok;
}

/**
 * Search the address book (`search`): at most ten matches.
 *
 * @param {string} query
 * @param {AbortSignal} [signal]
 * @returns {Promise<import('./cards.js').SearchAnswer>}
 */
export async function searchContacts(query, signal) {
	const live = running();
	const book = app.contacts.book;
	const { ContactsProblem, searchBook } = await load();
	if (!live || !book) throw new ContactsProblem('offline');
	try {
		const found = await searchBook({
			consumer: live.contacts.consumer,
			book: $state.snapshot(book),
			query,
			signal
		});
		answered();
		return found;
	} catch (error) {
		noteReach(error);
		throw error;
	}
}

/**
 * The card the person picked (`get`).
 *
 * @param {string} ref
 * @returns {Promise<import('./cards.js').Card>}
 */
export async function pickContact(ref) {
	const live = running();
	const book = app.contacts.book;
	const { ContactsProblem, cardFromBook } = await load();
	if (!live || !book) throw new ContactsProblem('offline');
	try {
		const card = await cardFromBook({
			consumer: live.contacts.consumer,
			book: $state.snapshot(book),
			ref
		});
		answered();
		return card;
	} catch (error) {
		noteReach(error);
		throw error;
	}
}

/**
 * A one-time form link for a new customer (`form-link`, contacts/form-link.js),
 * asked again while the address book fetches the template or asks its person.
 * The link stays with the caller, on screen: it is neither kept nor logged.
 *
 * @param {{ label?: string, requestId?: string, onPending?: (waitMs: number) => void, signal?: AbortSignal }} params
 *   requestId: the one a problem without an answer gave back, to get the link a lost answer carried
 * @returns {Promise<{ link: string, expiresAt: string }>}
 */
export async function askContactsFormLink({ label, requestId, onPending, signal }) {
	const live = running();
	const book = app.contacts.book;
	const { ContactsProblem, askFormLink } = await load();
	if (!live || !book) throw new ContactsProblem('offline');
	try {
		const made = await askFormLink({
			consumer: live.contacts.consumer,
			book: $state.snapshot(book),
			label,
			...(requestId ? { requestId } : {}),
			onPending,
			signal
		});
		answered();
		return made;
	} catch (error) {
		noteReach(error);
		throw error;
	}
}

/**
 * The billing template as a file, byte for byte as its CID names it: the
 * person adds it in the address book (deContact: Settings → Form links).
 */
export function downloadBillingTemplate() {
	const blob = new Blob([billingTemplate], { type: 'application/json' });
	const url = URL.createObjectURL(blob);
	const a = document.createElement('a');
	a.href = url;
	a.download = BILLING_TEMPLATE_FILE;
	a.click();
	setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Whether a card waits for the paired address book. */
function cardsWaiting() {
	const book = app.contacts.book;
	return Boolean(
		book &&
		app.contacts.outbox.some((card) => card.book === book.peerId && card.state === 'waiting')
	);
}

/**
 * Queue the card of a customer typed in the draft for the paired address book
 * (`add`, outbox.js), checked by `addArgsOf` already, and try to send it at
 * once. Neither the draft nor issuing waits for it.
 *
 * @param {{ card: import('./added-card.js').AddedCard, invoice?: string }} params invoice: the
 *   draft it was typed in, which gets the card's `ref` once the address book has taken it
 * @returns {Promise<string | null>} the card's id; null without a paired address book
 */
export async function saveCardInContacts({ card, invoice }) {
	const store = currentStore();
	const book = app.contacts.book;
	if (!store || !book) return null;
	const id = newCardId();
	await queueCard(store.settings, { id, book: book.peerId, card, ...(invoice ? { invoice } : {}) });
	app.contacts.outbox = await waitingCards(store.settings);
	void sendWaitingCards();
	return id;
}

/** @type {Promise<void> | null} */
let sending = null;
let again = false;
/** @type {ReturnType<typeof setTimeout> | null} */
let pauseTimer = null;
const HOUR = 60 * 60_000;

/**
 * Send the cards waiting for the address book, oldest first: when one is
 * queued, when UCEP starts, whenever the address book answered something
 * else, when the person comes back to this tab, after a pause the address
 * book asked for, and when the person asks. One round at a time.
 */
export function sendWaitingCards() {
	if (sending) {
		again = true;
		return sending;
	}
	sending = (async () => {
		try {
			do {
				again = false;
				await sendRound();
			} while (again);
		} finally {
			sending = null;
			app.contacts.sending = false;
		}
	})();
	return sending;
}

/** Send now if a card waits for the paired address book. */
export function sendIfWaiting() {
	if (cardsWaiting()) void sendWaitingCards();
}

async function sendRound() {
	const live = running();
	const store = currentStore();
	const book = app.contacts.book;
	if (!live || !store || !book) return;
	app.contacts.outbox = await waitingCards(store.settings);
	if (!cardsWaiting()) return;
	app.contacts.sending = true;
	const { addToBook } = await load();
	const from = $state.snapshot(book);
	/** @type {{ sent: number, stopped?: string, retryAt?: number }} */
	let result = { sent: 0 };
	try {
		result = await sendWaiting({
			settings: store.settings,
			book: from.peerId,
			send: (waiting) =>
				addToBook({
					consumer: live.contacts.consumer,
					book: from,
					id: waiting.id,
					card: waiting.card
				}),
			onSent: async (waiting, ref) => {
				await linkSentCard(store.invoices, waiting, ref);
				app.contacts.sent = { ...app.contacts.sent, [waiting.id]: { book: waiting.book, ref } };
			}
		});
	} catch (error) {
		// the store failed: the cards stay where they are. Nothing of them is logged.
		console.warn(
			'The cards waiting for the address book were not sent:',
			/** @type {any} */ (error)?.name
		);
	}
	app.contacts.outbox = await waitingCards(store.settings);
	if (result.sent > 0) app.contacts.reach = 'online';
	if (result.stopped) noteReach({ kind: result.stopped });
	if (result.retryAt) {
		if (pauseTimer) clearTimeout(pauseTimer);
		const wait = Math.min(Math.max(result.retryAt - Date.now(), 1000), HOUR);
		pauseTimer = setTimeout(() => {
			pauseTimer = null;
			void sendWaitingCards();
		}, wait);
	}
}

/**
 * The person discards a waiting card: it goes from the queue and is never
 * sent. The customer stays in the draft.
 *
 * @param {string} id
 */
export async function discardWaitingCard(id) {
	const store = currentStore();
	if (!store) return;
	await forgetCard(store.settings, id);
	app.contacts.outbox = await waitingCards(store.settings);
}
