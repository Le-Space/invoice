// What the pages do with the paired address book (contacts/consumer.js), on
// the session's UCEP node: pair under "Verbindungen", search and pick in the
// draft. The consumer module is loaded when first needed, so the draft page
// does not carry @le-space/ucep and libp2p until someone searches.
//
// Every failure ends in `app.contacts` as something the person can be told;
// none of it keeps the draft from being typed by hand.

import { t } from '../i18n/index.js';
import { app, currentStore, currentUcep } from '../session.svelte.js';
import billingTemplate from './billing-template.json?raw';
import { BILLING_TEMPLATE_FILE } from './form-link.js';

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
		app.contacts.reach = 'online';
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
	app.contacts.reach = ok ? 'online' : 'offline';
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
		app.contacts.reach = 'online';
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
		app.contacts.reach = 'online';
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
		app.contacts.reach = 'online';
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
