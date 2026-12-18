// The cards waiting for the address book: a new customer typed in the draft
// with "Also save in Contacts" ticked (added-card.js). The draft and issuing
// never wait for them; a card goes out when the address book answers, now or
// on a later contact, with the id the app chose for it once, so that sending
// it again never makes a second card (extensions/contacts.md, `add`).
//
// - Kept in the sealed settings collection, one record per card
//   (`contacts/outbox/<id>`, keys.js), never in plain browser storage. A card
//   goes once the address book has taken it or the person discards it: the
//   record is emptied and marked deleted. Like every record of the books, its
//   earlier versions stay in the sealed log.
// - Sent oldest first. A closed address book, a revoked or narrower grant,
//   or a pause the address book asked for (`retryAfterMs`) stops the round;
//   the card keeps its place and says why. A card the address book refuses
//   (`card-invalid`, or an answer the app does not take) is set aside with
//   what was wrong, and the round goes on: it is never sent again on its own.
// - Nothing of a card is logged.
//
// Pure over the collections: no network, no @le-space/ucep, so the session can
// read the queue before UCEP runs.

import { OUTBOX_PREFIX } from './keys.js';

/**
 * @typedef {{ kind: string, field?: string }} CardProblem
 * @typedef {{
 *   id: string,
 *   book: string,
 *   card: import('./added-card.js').AddedCard,
 *   invoice?: string,
 *   queuedAt: string,
 *   state: 'waiting' | 'refused',
 *   problem?: CardProblem,
 *   retryAt?: string
 * }} WaitingCard
 *   id: the app's own id for the card; book: the address book's PeerId;
 *   invoice: the draft the customer was typed in
 */

/** @param {any} record */
const isWaiting = (record) =>
	typeof record?.key === 'string' && record.key.startsWith(OUTBOX_PREFIX) && record.value;

/**
 * Queue a card for the address book.
 *
 * @param {import('../store/repository.js').Collection} settings
 * @param {{ id: string, book: string, card: import('./added-card.js').AddedCard, invoice?: string, now?: () => number }} params
 * @returns {Promise<WaitingCard>}
 */
export async function queueCard(settings, { id, book, card, invoice, now = Date.now }) {
	/** @type {WaitingCard} */
	const value = {
		id,
		book,
		card,
		...(invoice ? { invoice } : {}),
		queuedAt: new Date(now()).toISOString(),
		state: 'waiting'
	};
	await settings.put({ key: `${OUTBOX_PREFIX}${id}`, value });
	return value;
}

/**
 * The cards waiting, oldest first.
 *
 * @param {import('../store/repository.js').Collection} settings
 * @returns {Promise<WaitingCard[]>}
 */
export async function waitingCards(settings) {
	const records = await settings.list({ where: isWaiting });
	return records
		.map((record) => /** @type {WaitingCard} */ (record.value))
		.sort((a, b) =>
			a.queuedAt === b.queuedAt ? (a.id < b.id ? -1 : 1) : a.queuedAt < b.queuedAt ? -1 : 1
		);
}

/**
 * @param {import('../store/repository.js').Collection} settings
 * @param {string} id
 */
async function recordOf(settings, id) {
	const [record] = await settings.list({ where: (r) => r.key === `${OUTBOX_PREFIX}${id}` });
	return record ?? null;
}

/**
 * Change a waiting card.
 *
 * @param {import('../store/repository.js').Collection} settings
 * @param {string} id
 * @param {(card: WaitingCard) => WaitingCard} change
 */
async function changeCard(settings, id, change) {
	const record = await recordOf(settings, id);
	if (!record?.value) return;
	await settings.put({ ...record, value: change(record.value) });
}

/**
 * The card goes from the queue: sent, or discarded by the person.
 *
 * @param {import('../store/repository.js').Collection} settings
 * @param {string} id
 */
export async function forgetCard(settings, id) {
	const record = await recordOf(settings, id);
	if (!record) return;
	await settings.put({ ...record, value: null });
	await settings.softDelete(record.id);
}

/**
 * Send the cards waiting for one address book, oldest first.
 *
 * @param {{
 *   settings: import('../store/repository.js').Collection,
 *   book: string,
 *   send: (card: WaitingCard) => Promise<string>,
 *   onSent?: (card: WaitingCard, ref: string) => Promise<void> | void,
 *   now?: () => number
 * }} params book: the address book's PeerId; send: `add` with the card's id,
 *   resolving to its `ref` or rejecting with a ContactsProblem
 * @returns {Promise<{ sent: number, stopped?: string, retryAt?: number }>}
 *   stopped: the kind of problem that ended the round; retryAt: when the
 *   address book will take cards again
 */
export async function sendWaiting({ settings, book, send, onSent, now = Date.now }) {
	const cards = (await waitingCards(settings)).filter(
		(card) => card.book === book && card.state === 'waiting'
	);
	let sent = 0;
	for (const card of cards) {
		const pause = card.retryAt ? Date.parse(card.retryAt) : 0;
		if (pause > now()) return { sent, stopped: 'rate-limited', retryAt: pause };
		/** @type {string} */
		let ref;
		try {
			ref = await send(card);
		} catch (error) {
			const problem = /** @type {any} */ (error);
			const kind = typeof problem?.kind === 'string' ? problem.kind : 'other';
			if (kind === 'card-invalid' || kind === 'answer') {
				const field = problem?.field;
				await changeCard(settings, card.id, (it) => ({
					...it,
					state: 'refused',
					problem: { kind, ...(typeof field === 'string' ? { field } : {}) }
				}));
				continue;
			}
			const wait = Number(problem?.retryAfterMs);
			const retryAt =
				(kind === 'rate-limited' || kind === 'too-many-cards') && Number.isFinite(wait) && wait > 0
					? now() + wait
					: undefined;
			await changeCard(settings, card.id, (it) => {
				const next = { ...it, problem: { kind } };
				if (retryAt) next.retryAt = new Date(retryAt).toISOString();
				else delete next.retryAt;
				return next;
			});
			return { sent, stopped: kind, ...(retryAt ? { retryAt } : {}) };
		}
		await forgetCard(settings, card.id);
		sent++;
		await onSent?.(card, ref);
	}
	return { sent };
}

/**
 * The `ref` of a card the address book took goes to the draft it was typed
 * in, as a picked card's does (`contact`), while that draft is still a draft
 * and its customer still waits for this card. An issued invoice is never
 * rewritten: it keeps the customer as it was issued.
 *
 * @param {import('../store/repository.js').Collection} invoices
 * @param {WaitingCard} card
 * @param {string} ref
 * @returns {Promise<boolean>} whether a draft took it
 */
export async function linkSentCard(invoices, card, ref) {
	if (!card.invoice) return false;
	const stored = await invoices.get(card.invoice);
	if (
		!stored ||
		stored.deleted ||
		stored.state !== 'draft' ||
		stored.customer?.contactPending !== card.id
	)
		return false;
	const customer = { ...stored.customer, contact: { book: card.book, ref } };
	delete customer.contactPending;
	await invoices.put({ ...stored, customer });
	return true;
}
