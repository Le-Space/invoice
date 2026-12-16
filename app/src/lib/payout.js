// A euro invoice can also be paid in Bitcoin (Le-Space/invoice#88). The
// payment page, the receiving address and everything after it belong to the
// payout service next to credits.le-space.de; this app only registers an
// invoice when it is issued, freezes the link the service answers with, and
// closes the page when a Storno takes the invoice back.
//
// What goes to the service: the invoice's number, the amount due in cents,
// the due date and a token drawn here at random. No customer, no address, no
// lines.
//
// Every request is signed as the apps sign towards credits: EIP-191
// `personal_sign` over one line naming the method, the path, the product
// (`payout`), the signing address and the time in seconds. The key is the
// books' secp256k1 key (aleph-signer.js), the same in every slot of the vault;
// its address is what the service's operator allows. The signature does not
// cover the body, and the service takes one signature per address and second,
// so two requests never leave in the same second (a second one would be
// refused as a replay).

import { dueOn } from '@le-space/invoice/payments';
import { invoiceTotals, upgradeInvoice } from '@le-space/invoice/records';

/** The signed line's version, as the credits service checks it. */
export const SCHEME = 'ls-credits/v1';
/** The product the payout service's signatures name. */
export const PAYOUT_PRODUCT = 'payout';
/** How long a request may take before the service counts as unreachable. */
export const PAYOUT_TIMEOUT_MS = 10_000;
/** A token as the service takes it: base64url, 22–64 characters. */
const TOKEN = /^[A-Za-z0-9_-]{22,64}$/;

/**
 * Why the service did not do what was asked. `code` is the service's own
 * (`PAID`, `TAKEN`, `NOT_ISSUER`, …), or `UNREACHABLE` when no answer came:
 * no connection, a timeout, a 5xx, or an answer that is not the service's.
 */
export class PayoutError extends Error {
	/** @param {string} code @param {string} message @param {number} [status] */
	constructor(code, message, status = 0) {
		super(message);
		this.name = 'PayoutError';
		this.code = code;
		this.status = status;
	}

	get unreachable() {
		return this.code === 'UNREACHABLE';
	}
}

/**
 * The service's origin as the app talks to it: https, or http on this
 * machine (the specs' fake service); null for anything else.
 *
 * @param {unknown} value
 * @returns {string | null}
 */
export function payoutOrigin(value) {
	let url;
	try {
		url = new URL(String(value ?? '').trim());
	} catch {
		return null;
	}
	const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
	if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) return null;
	if (url.username || url.password || url.search || url.hash) return null;
	if (url.pathname !== '/' && url.pathname !== '') return null;
	return url.origin;
}

/** 16 random bytes in base64url: the token the service names the invoice by. */
export function newPaymentToken() {
	const bytes = crypto.getRandomValues(new Uint8Array(16));
	return btoa(String.fromCharCode(...bytes))
		.replaceAll('+', '-')
		.replaceAll('/', '_')
		.replace(/=+$/, '');
}

/**
 * The one line a request signs.
 *
 * @param {{ method: string, path: string, address: string, timestamp: number }} request
 */
export function canonicalLine({ method, path, address, timestamp }) {
	return `${SCHEME}\n${method.toUpperCase()}\n${path}\n${PAYOUT_PRODUCT}\n${address}\n${timestamp}`;
}

/**
 * What the service is told about an invoice, or null when it is not one to
 * register: only a euro invoice that is not a Storno, with an amount due and
 * a day it is due (one payable on receipt, with no due day, is not).
 *
 * @param {any} invoice a draft about to be issued, or an issued invoice
 * @param {string} number the number it is issued with
 * @returns {{ number: string, amountCents: number, dueDate: string } | null}
 */
export function paymentPageRequest(invoice, number) {
	const upgraded = upgradeInvoice(invoice);
	if (!upgraded || upgraded.currency !== 'EUR' || upgraded.decimals !== 2) return null;
	if (upgraded.cancels || upgraded.kind === 'eigenbeleg' || !number) return null;
	let due;
	try {
		due = BigInt(invoiceTotals(upgraded).due);
	} catch {
		return null;
	}
	const amountCents = Number(due);
	if (due <= 0n || !Number.isSafeInteger(amountCents)) return null;
	const dueDate = dueOn(upgraded);
	if (!dueDate) return null;
	return { number, amountCents, dueDate };
}

/**
 * The second each address last signed in, so the next request waits for a
 * new one (the service refuses the same address and second twice). Kept for
 * the page, across clients: issuing a Storno and closing the page it cancels
 * follow each other closely.
 *
 * @type {Map<string, number>}
 */
const lastSecond = new Map();

/**
 * A client of the payout service at `origin`, signing with `key`.
 *
 * @param {{
 *   origin: string,
 *   key: Uint8Array,
 *   fetch?: typeof globalThis.fetch,
 *   now?: () => number,
 *   sleep?: (ms: number) => Promise<void>,
 *   timeoutMs?: number
 * }} options `now` in milliseconds
 */
export function payoutClient({
	origin,
	key,
	fetch = globalThis.fetch.bind(globalThis),
	now = () => Date.now(),
	sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
	timeoutMs = PAYOUT_TIMEOUT_MS
}) {
	const base = payoutOrigin(origin);

	/**
	 * A signed request, and its answer as JSON. A refusal as a replay is
	 * tried once more, a second later.
	 *
	 * @param {'GET' | 'POST'} method
	 * @param {string} path
	 * @param {unknown} [body]
	 */
	async function call(method, path, body) {
		if (!base) throw new PayoutError('ORIGIN', `not an address of a payout service: ${origin}`);
		const { alephAddressOf, alephSign } = await import('./aleph-signer.js');
		const address = alephAddressOf(key);
		for (let attempt = 0; ; attempt++) {
			// The second is taken before waiting for it, so requests that start
			// together each get one of their own.
			const current = Math.floor(now() / 1000);
			const timestamp = Math.max(current, (lastSecond.get(address) ?? 0) + 1);
			lastSecond.set(address, timestamp);
			if (timestamp > current) await sleep(timestamp * 1000 - now() + 20);
			const signature = alephSign(key, canonicalLine({ method, path, address, timestamp }));
			let response;
			try {
				response = await fetch(`${base}${path}`, {
					method,
					headers: {
						...(body === undefined ? {} : { 'content-type': 'application/json' }),
						'x-ls-address': address,
						'x-ls-timestamp': String(timestamp),
						'x-ls-signature': signature
					},
					body: body === undefined ? undefined : JSON.stringify(body),
					credentials: 'omit',
					cache: 'no-store',
					signal: AbortSignal.timeout(timeoutMs)
				});
			} catch (error) {
				throw new PayoutError(
					'UNREACHABLE',
					error instanceof Error ? error.message : String(error)
				);
			}
			/** @type {any} */
			let answer = null;
			try {
				answer = await response.json();
			} catch {
				// not the service's answer; judged by the status below
			}
			if (response.ok && answer && typeof answer === 'object') return answer;
			const code = typeof answer?.error === 'string' ? answer.error : '';
			if (response.status === 401 && code === 'REPLAY' && attempt === 0) continue;
			if (!code || response.status >= 500) {
				throw new PayoutError('UNREACHABLE', `HTTP ${response.status}`, response.status);
			}
			throw new PayoutError(code, String(answer.message ?? code), response.status);
		}
	}

	return {
		origin: base,

		/**
		 * Register an invoice. The service answers with its payment page; the
		 * same number with the same amount again answers with the page it
		 * already has, so the token that comes back is the one to keep.
		 *
		 * @param {{ number: string, amountCents: number, dueDate: string }} invoice
		 * @param {string} [token] drawn here unless given
		 * @returns {Promise<{ url: string, token: string, service: string }>}
		 */
		async register(invoice, token = newPaymentToken()) {
			const answer = await call('POST', '/v1/payout/invoices', {
				token,
				number: invoice.number,
				amountCents: invoice.amountCents,
				dueDate: invoice.dueDate,
				currency: 'EUR'
			});
			const kept = String(answer.token ?? '');
			const url = String(answer.url ?? '');
			let page;
			try {
				page = new URL(url);
			} catch {
				page = null;
			}
			// A link only the service's own answer can give: on the web, and
			// naming the token.
			if (
				!TOKEN.test(kept) ||
				!page ||
				!['https:', 'http:'].includes(page.protocol) ||
				!page.pathname.endsWith(`/${kept}`)
			) {
				throw new PayoutError('UNREACHABLE', 'the answer names no payment page');
			}
			return { url: page.href, token: kept, service: /** @type {string} */ (base) };
		},

		/**
		 * Close the payment page of an invoice a Storno took back. A page
		 * closed before closes again without complaint; a paid one answers
		 * `PAID` (the refund goes out in euros).
		 *
		 * @param {string} token
		 * @returns {Promise<{ state: string }>}
		 */
		async cancel(token) {
			if (!TOKEN.test(token)) throw new PayoutError('TOKEN', 'not a payment token');
			const answer = await call('POST', `/v1/payout/invoices/${token}/cancel`);
			return { state: String(answer.state ?? '') };
		},

		/**
		 * The payment page's state, as the service keeps it.
		 *
		 * @param {string} token
		 */
		async status(token) {
			if (!TOKEN.test(token)) throw new PayoutError('TOKEN', 'not a payment token');
			return call('GET', `/v1/payout/invoices/${token}`);
		}
	};
}

/** @typedef {ReturnType<typeof payoutClient>} PayoutClient */
