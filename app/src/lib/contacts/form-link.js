// A new customer by link (extensions/contacts.md, `form-link`): the app asks
// the paired address book for a one-time link to a form made from this app's
// billing template; the new customer opens it, fills it in, and their card is
// in the address book, where the draft's search finds it. Pure: no network.
//
// - The template is billing-template.json: name, address, country, invoice
//   e-mail, and the extra fields `vat-id` and `buyer-reference` (cards.js
//   EXTRA_KEYS), which the search fills into the draft. Its CID is the json
//   codec's over the file's bytes, as an address book makes it when its person
//   adds the file (form-template.spec.js checks both).
// - This app does not serve the block over Bitswap: its UCEP node carries
//   none (AGENTS.md). An address book that has not added the template cannot
//   fetch it from here and answers `template-unreachable`; the app offers the
//   file, the person adds it in the address book once, and the app asks again.
// - The link is the new customer's key to one card in the address book. The
//   app shows it to copy or send, never opens it, never logs it, and keeps it
//   only on screen, until `expiresAt` at the latest.

/** The CID of billing-template.json (CIDv1, json codec, SHA-256, base32). */
export const BILLING_TEMPLATE_CID = 'bagaaieraxdaycbdav5a6ppsqaifftsddsfcb4psfsoukr64rbptmajvkdqaa';
/** What the downloaded file is called. */
export const BILLING_TEMPLATE_FILE = 'rechnungsadresse.json';

export const FORM_LINK_LIMITS = Object.freeze({
	/** the label shown beside the open link in the address book, in code points */
	label: 60,
	link: 2000,
	/** the longest lifetime a provider may give a link */
	days: 30
});

/**
 * How long to wait between requests while the address book fetches the
 * template or asks its person (`template-pending`), and for how long in all.
 * deContact says 5 s while fetching and 10 s while asking; the bounds keep a
 * wrong `retryAfterMs` from making the app ask in a loop or wait for ever.
 */
export const FORM_LINK_PATIENCE = Object.freeze({
	retryMinMs: 1000,
	retryMaxMs: 30_000,
	retryDefaultMs: 5000,
	totalMs: 5 * 60_000
});

const DAY_MS = 24 * 60 * 60_000;
const CONTROL = /[\p{Cc}\u2028\u2029]/gu;

/**
 * The label as `form-link` takes it: no control characters, trimmed, at most
 * 60 code points (shortened, never refused: it only helps the person find the
 * link among the open ones).
 *
 * @param {unknown} text
 * @returns {string}
 */
export function formLinkLabel(text) {
	if (typeof text !== 'string') return '';
	const cleaned = text.normalize('NFC').replace(CONTROL, ' ').trim();
	return [...cleaned].slice(0, FORM_LINK_LIMITS.label).join('').trim();
}

/**
 * The wait before the next request after `template-pending`.
 *
 * @param {unknown} retryAfterMs as the address book gave it
 */
export function pendingWait(retryAfterMs) {
	const { retryMinMs, retryMaxMs, retryDefaultMs } = FORM_LINK_PATIENCE;
	if (typeof retryAfterMs !== 'number' || !Number.isFinite(retryAfterMs)) return retryDefaultMs;
	return Math.min(retryMaxMs, Math.max(retryMinMs, retryAfterMs));
}

/** An answer to `form-link` that breaks the extension's rules. */
export class FormLinkAnswerError extends Error {
	/** @param {string} where */
	constructor(where) {
		super(`the address book answered a form link that contacts 0.2.0 does not allow: ${where}`);
		this.name = 'ContactsAnswerError';
		this.where = where;
	}
}

/**
 * A `form-link` answer, checked: an https URL of at most 2000 characters, and
 * when it stops working, in the future and at most 30 days ahead. Members the
 * extension does not list are left out. The error never carries the link.
 *
 * @param {unknown} answer
 * @param {number} [now] ms since 1970
 * @returns {{ link: string, expiresAt: string }}
 */
export function formLinkAnswerOf(answer, now = Date.now()) {
	if (answer === null || typeof answer !== 'object' || Array.isArray(answer)) {
		throw new FormLinkAnswerError('not an object');
	}
	const { link, expiresAt } = /** @type {Record<string, unknown>} */ (answer);
	if (typeof link !== 'string' || [...link].length > FORM_LINK_LIMITS.link) {
		throw new FormLinkAnswerError('link');
	}
	let url;
	try {
		url = new URL(link);
	} catch {
		throw new FormLinkAnswerError('link');
	}
	if (url.protocol !== 'https:' || !url.hostname || url.username || url.password) {
		throw new FormLinkAnswerError('link');
	}
	if (typeof expiresAt !== 'string') throw new FormLinkAnswerError('expiresAt');
	const at = Date.parse(expiresAt);
	if (!Number.isFinite(at) || at <= now || at > now + (FORM_LINK_LIMITS.days + 1) * DAY_MS) {
		throw new FormLinkAnswerError('expiresAt');
	}
	return { link, expiresAt: new Date(at).toISOString() };
}
