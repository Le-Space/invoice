// Where the address book pairing is kept, apart from consumer.js so that the
// session can read it without loading @le-space/ucep and libp2p.

/** The settings key of the paired address book (`ContactsBook`, consumer.js). */
export const BOOK_SETTING = 'contactsBook';
/** Where the consumer's grants are kept: apart from the provider's `ucep/grant/`. */
export const GRANT_PREFIX = 'ucep/contacts-grant/';
/** Opened by "Open address book" when the address book names no `publicUrl` of its own. */
export const DEFAULT_CONTACTS_URL = 'https://kontakt.le-space.de/';

/**
 * The paired address book in a settings value, or null.
 *
 * @param {any} value
 * @returns {import('./consumer.js').ContactsBook | null}
 */
export function bookOf(value) {
	return value &&
		typeof value === 'object' &&
		typeof value.peerId === 'string' &&
		Array.isArray(value.addrs) &&
		Array.isArray(value.scopes)
		? value
		: null;
}
