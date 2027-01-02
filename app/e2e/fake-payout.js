// A fake payout service on 127.0.0.1 (Le-Space/invoice#88), as strict as the
// real one is about what it takes: every request signed (EIP-191 over
// `ls-credits/v1`, method, path, product `payout`, address and time in
// seconds), the time within five minutes, one signature per address and
// second (a second one is a `REPLAY`), only addresses the operator allowed,
// and CORS only for the origins it names. Every token, number and amount the
// specs send is made up; the receiving addresses are placeholders.
//
//   POST /v1/payout/invoices                { token, number, amountCents, dueDate, currency }
//       → 201 { token, url, address, state }; the same number with the same
//       amount again → 200 with the page it has; other data → 409 TAKEN
//   GET  /v1/payout/invoices/<token>        its state, and the payments seen
//       → 200 { …, settledAt, verdict, quote, payments: [{ txid, vout, sats, confirmations }] },
//       and `assetPayments` only once somebody paid in USDC (an agent, over x402)
//   POST /v1/payout/invoices/<token>/cancel → 200 (`cancelled`), 409 PAID once paid
//   POST /v1/payout/invoices/<token>/paid-elsewhere → 200 with the state as GET
//       gives it: `cancelled` with the verdict `paid-elsewhere`, unless a payment is there
//   POST /v1/payout/invoices/<token>/reopen → 200, `open` again after that, never after a cancel
//   GET  /zahlen/<token>                    a page, for a link that is followed
//   GET  /v1/payout/withdrawals             what waits to be paid out, what is on its way
//       → 200 { mode, stopped, waiting: { cents, sales }, underway: [...], last }
//   POST /v1/payout/withdrawals             pay out now what waits; no body
//       → 201 { withdrawal: { id, amountCents, sales }, … }; nothing to send →
//       200 { withdrawal: null, reason: 'nothing' | 'limit', … }; 409 STOPPED
//
// The two withdrawal routes take an operator's signature, a list of its own:
// a key that registers invoices is refused there as NOT_OPERATOR.
//
// For the specs: `allow(address)` does what PAYOUT_ISSUER_ADDRESSES does and
// `permit(address)` what PAYOUT_OPERATOR_ADDRESSES does, `see(token)` what a
// payment not yet in a block does, `pay(token)` what a confirmed payment does,
// `usdc(token)` what a payment in USDC does, sent off first and then paid, `sold(cents)` what a finished sale does (its euros
// wait), `review(token)` what too little bitcoin does, `outdated()` makes it a
// service from before `paid-elsewhere`, `settle()` what the bank does, `stop()` what the emergency brake
// does, `requests` keeps every body that was posted, and `down()` / `up()`
// make it unreachable and back.
import http from 'node:http';

import { secp256k1 } from '@noble/curves/secp256k1.js';
import { keccak_256 } from '@noble/hashes/sha3.js';

import { toChecksumAddress } from '../src/lib/aleph-signer.js';

const TOKEN = /^[A-Za-z0-9_-]{22,64}$/;
const NUMBER = /^[\p{L}\p{N} ._/#-]{1,64}$/u;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const WINDOW_S = 300;

/** The address that signed a personal_sign message, or null. @param {string} signature @param {string} message */
function signerOf(signature, message) {
	try {
		const sig = Buffer.from(signature.replace(/^0x/, ''), 'hex');
		if (sig.length !== 65) return null;
		const body = new TextEncoder().encode(message);
		const prefix = new TextEncoder().encode(`\x19Ethereum Signed Message:\n${body.length}`);
		const digest = keccak_256(new Uint8Array([...prefix, ...body]));
		const recovered = new Uint8Array([sig[64] - 27, ...sig.subarray(0, 64)]);
		const pub = secp256k1.Point.fromBytes(
			secp256k1.recoverPublicKey(recovered, digest, { prehash: false })
		).toBytes(false);
		return toChecksumAddress(
			`0x${Buffer.from(keccak_256(pub.slice(1)).slice(-20)).toString('hex')}`
		);
	} catch {
		return null;
	}
}

class Refusal extends Error {
	/** @param {number} status @param {string} code */
	constructor(status, code) {
		super(code);
		this.status = status;
		this.code = code;
	}
}

/**
 * @param {{
 *   corsOrigins?: string[],
 *   now?: () => number,
 *   mode?: 'payment' | 'daily' | 'request',
 *   maxDayCents?: number
 * }} [options] `now` in seconds; `mode` and `maxDayCents` as the service's PAYOUT_WITHDRAW and PAYOUT_MAX_DAY_EUR
 */
export async function startFakePayout({
	corsOrigins = [],
	now = () => Date.now() / 1000,
	mode = 'request',
	maxDayCents = Infinity
} = {}) {
	/** @type {Set<string>} lower case */
	const issuers = new Set();
	/** @type {Set<string>} lower case */
	const operators = new Set();
	/** What finished sales fetched and no withdrawal carries yet, in cents, oldest first. @type {number[]} */
	const waiting = [];
	/** @type {{ id: number, amountCents: number, feeCents: number | null, state: string, createdAt: string, doneAt: string | null, by: string }[]} */
	const withdrawals = [];
	let stopped = false;
	/** @type {Map<string, number>} address:timestamp → when seen */
	const seen = new Map();
	/**
	 * @type {Map<string, { token: string, number: string, amountCents: number, dueDate: string | null,
	 *   issuer: string, state: string, verdict: string | null, address: string, settledAt: string | null,
	 *   payments: { txid: string, vout: number, sats: number, confirmations: number }[],
	 *   assetPayments: Record<string, unknown>[] }>}
	 */
	const invoices = new Map();
	/** @type {{ method: string, path: string, body: any }[]} */
	const requests = [];
	let reachable = true;
	let elsewhereKnown = true;
	let index = 0;
	/** @type {string} */
	let origin = '';

	/** @param {http.IncomingMessage} req */
	const cors = (req) => {
		const from = String(req.headers.origin ?? '');
		if (!corsOrigins.includes(from)) return {};
		return {
			'access-control-allow-origin': from,
			'access-control-allow-methods': 'GET, POST',
			'access-control-allow-headers': 'content-type, x-ls-address, x-ls-timestamp, x-ls-signature',
			'access-control-max-age': '600',
			vary: 'Origin'
		};
	};

	/** Who signed the request; a signature counts once. @param {http.IncomingMessage} req @param {string} path */
	const signerOfRequest = (req, path) => {
		const header = (/** @type {string} */ name) => {
			const value = req.headers[name];
			return Array.isArray(value) ? (value[0] ?? '') : (value ?? '');
		};
		const address = header('x-ls-address');
		const timestamp = Number(header('x-ls-timestamp'));
		const signature = header('x-ls-signature');
		if (!/^0x[0-9a-fA-F]{40}$/.test(address)) throw new Refusal(401, 'ADDRESS');
		if (!Number.isFinite(timestamp) || header('x-ls-timestamp') === '')
			throw new Refusal(401, 'TIMESTAMP');
		if (Math.abs(now() - timestamp) > WINDOW_S) throw new Refusal(401, 'STALE');
		const line = `ls-credits/v1\n${String(req.method).toUpperCase()}\n${path}\npayout\n${address}\n${timestamp}`;
		const signer = signerOf(signature, line);
		if (!signer || signer.toLowerCase() !== address.toLowerCase())
			throw new Refusal(401, 'SIGNATURE');
		const key = `${address.toLowerCase()}:${timestamp}`;
		if (seen.has(key)) throw new Refusal(401, 'REPLAY');
		seen.set(key, now());
		return toChecksumAddress(address);
	};

	/** @param {http.IncomingMessage} req @param {string} path */
	const issuer = (req, path) => {
		const address = signerOfRequest(req, path);
		if (!issuers.has(address.toLowerCase())) throw new Refusal(403, 'NOT_ISSUER');
		return address;
	};

	/** @param {http.IncomingMessage} req @param {string} path */
	const operator = (req, path) => {
		const address = signerOfRequest(req, path);
		if (!operators.has(address.toLowerCase())) throw new Refusal(403, 'NOT_OPERATOR');
		return address;
	};

	const iso = () => new Date(now() * 1000).toISOString();
	/** @param {typeof withdrawals[number]} w */
	const describeWithdrawal = ({ id, amountCents, feeCents, state, createdAt, doneAt }) => ({
		id,
		amountCents,
		feeCents,
		state,
		createdAt,
		doneAt
	});
	/** What waits, what is on its way, and the last that arrived or failed. */
	const view = () => {
		const last = [...withdrawals].reverse().find((w) => w.state === 'done' || w.state === 'failed');
		return {
			mode,
			stopped,
			waiting: { cents: waiting.reduce((sum, cents) => sum + cents, 0), sales: waiting.length },
			underway: withdrawals
				.filter((w) => w.state === 'pending' || w.state === 'requested')
				.map(describeWithdrawal),
			last: last ? describeWithdrawal(last) : null
		};
	};
	/** Whole sales, oldest first, as far as the day's limit goes. @param {string} by */
	const payOut = (by) => {
		if (stopped) throw new Refusal(409, 'STOPPED');
		if (waiting.length === 0) return { status: 200, body: { withdrawal: null, reason: 'nothing' } };
		const room = maxDayCents - withdrawals.reduce((sum, w) => sum + w.amountCents, 0);
		let amountCents = 0;
		let sales = 0;
		while (sales < waiting.length && amountCents + waiting[sales] <= room) {
			amountCents += waiting[sales];
			sales += 1;
		}
		if (sales === 0) return { status: 200, body: { withdrawal: null, reason: 'limit' } };
		waiting.splice(0, sales);
		const id = withdrawals.length + 1;
		withdrawals.push({
			id,
			amountCents,
			feeCents: null,
			state: 'pending',
			createdAt: iso(),
			doneAt: null,
			by
		});
		return { status: 201, body: { withdrawal: { id, amountCents, sales } } };
	};

	/** @param {http.IncomingMessage} req */
	const readJson = async (req) => {
		const chunks = [];
		for await (const chunk of req) chunks.push(chunk);
		try {
			return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
		} catch {
			throw new Refusal(400, 'JSON');
		}
	};

	/** @param {NonNullable<ReturnType<typeof invoices.get>>} invoice */
	const describe = (invoice) => ({
		token: invoice.token,
		number: invoice.number,
		amountCents: invoice.amountCents,
		dueDate: invoice.dueDate,
		state: invoice.state,
		verdict: invoice.verdict,
		settledAt: invoice.settledAt,
		url: `${origin}/zahlen/${invoice.token}`,
		address: invoice.address
	});

	const server = http.createServer(async (req, res) => {
		const url = new URL(String(req.url), 'http://payout');
		const path = url.pathname;
		const method = req.method ?? 'GET';
		if (!reachable) {
			// What a service that is down looks like from the page: no answer.
			req.socket.destroy();
			return;
		}
		const api = path.startsWith('/v1/payout/');
		const headers = api ? cors(req) : {};
		/** @param {number} status @param {unknown} body */
		const json = (status, body) => {
			res.writeHead(status, {
				'content-type': 'application/json; charset=utf-8',
				'cache-control': 'no-store',
				...headers
			});
			res.end(JSON.stringify(body));
		};
		try {
			const page = /^\/zahlen\/([^/]+)$/.exec(path);
			if (method === 'GET' && page) {
				const known = invoices.get(page[1]);
				res.writeHead(known ? 200 : 404, { 'content-type': 'text/html; charset=utf-8' });
				res.end(
					known
						? `<!doctype html><title>Bezahlseite</title><p>${known.verdict ?? known.state}</p>`
						: 'unknown'
				);
				return;
			}
			if (api && method === 'OPTIONS') {
				res.writeHead(204, headers);
				res.end();
				return;
			}
			if (method === 'POST' && path === '/v1/payout/invoices') {
				const address = issuer(req, path);
				const body = await readJson(req);
				requests.push({ method, path, body });
				const token = String(body.token ?? '');
				const number = String(body.number ?? '').trim();
				const amountCents = body.amountCents;
				const dueDate = body.dueDate == null || body.dueDate === '' ? null : String(body.dueDate);
				if (!TOKEN.test(token)) throw new Refusal(400, 'TOKEN');
				if (!NUMBER.test(number)) throw new Refusal(400, 'NUMBER');
				if (!Number.isSafeInteger(amountCents) || amountCents <= 0)
					throw new Refusal(400, 'AMOUNT');
				if (dueDate !== null && !DATE.test(dueDate)) throw new Refusal(400, 'DUE_DATE');
				if (body.currency !== undefined && body.currency !== 'EUR')
					throw new Refusal(400, 'CURRENCY');
				const same =
					[...invoices.values()].find((i) => i.issuer === address && i.number === number) ??
					invoices.get(token);
				if (same) {
					if (same.issuer !== address || same.number !== number || same.amountCents !== amountCents)
						throw new Refusal(409, 'TAKEN');
					return json(200, describe(same));
				}
				const invoice = {
					token,
					number,
					amountCents,
					dueDate,
					issuer: address,
					state: 'open',
					verdict: null,
					settledAt: null,
					payments: [],
					assetPayments: [],
					// A placeholder in the shape of a receiving address; no wallet behind it.
					address: `bc1qfake${String(index++).padStart(34, '0')}`
				};
				invoices.set(token, invoice);
				return json(201, describe(invoice));
			}
			if (path === '/v1/payout/withdrawals' && (method === 'GET' || method === 'POST')) {
				const address = operator(req, path);
				if (method === 'GET') return json(200, view());
				// The request takes no body; what was sent anyway is kept as it came,
				// so a spec sees that nothing was.
				const chunks = [];
				for await (const chunk of req) chunks.push(chunk);
				requests.push({ method, path, body: Buffer.concat(chunks).toString('utf8') || null });
				const { status, body } = payOut(address);
				return json(status, { ...body, ...view() });
			}
			const one = (
				elsewhereKnown
					? /^\/v1\/payout\/invoices\/([^/]+)(?:\/(cancel|paid-elsewhere|reopen))?$/
					: /^\/v1\/payout\/invoices\/([^/]+)(?:\/(cancel))?$/
			).exec(path);
			if (one && TOKEN.test(one[1])) {
				if ((method === 'POST' && one[2]) || (method === 'GET' && !one[2])) {
					const address = issuer(req, path);
					if (method === 'POST') requests.push({ method, path, body: await readJson(req) });
					const invoice = invoices.get(one[1]);
					if (!invoice || invoice.issuer !== address) throw new Refusal(404, 'UNKNOWN');
					const { payments, assetPayments } = invoice;
					const whole = () => ({
						...describe(invoice),
						...(assetPayments.length > 0 ? { assetPayments } : {}),
						quote: null,
						payments
					});
					/** Whether money is there, or on its way; what failed moved none. */
					const arrived =
						payments.length > 0 || assetPayments.some(({ state }) => state !== 'failed');
					if (method === 'GET') return json(200, whole());
					if (one[2] === 'paid-elsewhere') {
						// A payment that is there keeps the page as it is, or with a person.
						if (invoice.state === 'open' && !arrived) {
							invoice.state = 'cancelled';
							invoice.settledAt = iso();
							invoice.verdict = 'paid-elsewhere';
						} else if (invoice.state === 'review') invoice.verdict = 'paid-elsewhere';
						return json(200, whole());
					}
					if (one[2] === 'reopen') {
						if (invoice.verdict === 'paid-elsewhere') {
							invoice.state = arrived ? 'review' : 'open';
							invoice.verdict = arrived ? 'reopened' : null;
							if (!arrived) invoice.settledAt = null;
						}
						return json(200, whole());
					}
					if (invoice.state === 'paid') throw new Refusal(409, 'PAID');
					invoice.state = 'cancelled';
					invoice.verdict = null;
					invoice.settledAt = iso();
					return json(200, describe(invoice));
				}
			}
			throw new Refusal(404, 'NOT_FOUND');
		} catch (e) {
			if (e instanceof Refusal) return json(e.status, { error: e.code, message: e.code });
			return json(500, { error: 'INTERNAL', message: 'something went wrong' });
		}
	});

	await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
	const port = /** @type {import('node:net').AddressInfo} */ (server.address()).port;
	origin = `http://127.0.0.1:${port}`;

	return {
		url: origin,
		requests,
		/** @param {string} address */
		allow(address) {
			issuers.add(address.toLowerCase());
		},
		/** As PAYOUT_OPERATOR_ADDRESSES: this key may see what waits and ask for it. @param {string} address */
		permit(address) {
			operators.add(address.toLowerCase());
		},
		/** A finished sale: its euros wait to be paid out. @param {number} cents */
		sold(cents) {
			if (!Number.isSafeInteger(cents) || cents <= 0) throw new Error('cents: a positive integer');
			waiting.push(cents);
		},
		/** Every withdrawal asked for, as the service keeps it. */
		withdrawals() {
			return withdrawals.map((w) => ({ ...w }));
		},
		/** The bank sent what was on its way, for a made-up fee. @param {number} [feeCents] */
		settle(feeCents = 100) {
			for (const w of withdrawals) {
				if (w.state !== 'pending' && w.state !== 'requested') continue;
				w.state = 'done';
				w.feeCents = feeCents;
				w.doneAt = iso();
			}
		},
		/** The emergency brake. @param {boolean} [on] */
		stop(on = true) {
			stopped = on;
		},
		/** Every invoice registered, as the service keeps it. */
		invoices() {
			return [...invoices.values()].map((invoice) => ({ ...invoice }));
		},
		/** A payment is on its way, in no block yet. @param {string} token @param {{ txid: string, sats: number }} payment */
		see(token, { txid, sats }) {
			const invoice = invoices.get(token);
			if (!invoice) throw new Error(`no invoice ${token}`);
			invoice.payments = [{ txid, vout: 0, sats, confirmations: 0 }];
		},
		/** The payment is in a block: the invoice is paid. @param {string} token */
		pay(token) {
			const invoice = invoices.get(token);
			if (!invoice) throw new Error(`no invoice ${token}`);
			invoice.state = 'paid';
			invoice.settledAt = iso();
			for (const payment of invoice.payments) payment.confirmations = 1;
		},
		/**
		 * A payment in USDC on Base: without a `txid` it is only just sent off
		 * (`taken`), with one it is safe on the chain and the invoice is paid;
		 * `failed` moved nothing. Each call says how the one payment stands.
		 *
		 * @param {string} token @param {{ txid?: string | null, units?: string, failed?: boolean }} [payment]
		 */
		usdc(token, { txid = null, units = '125307000', failed = false } = {}) {
			const invoice = invoices.get(token);
			if (!invoice) throw new Error(`no invoice ${token}`);
			invoice.assetPayments = [
				{
					asset: 'USDC',
					network: 'eip155:8453',
					units,
					valueCents: invoice.amountCents,
					rate: '0.94965',
					rateSource: 'Example',
					ratedAt: iso(),
					state: failed ? 'failed' : txid ? 'paid' : 'taken',
					txid,
					paidAt: txid ? iso() : null
				}
			];
			if (!txid) return;
			invoice.state = 'paid';
			invoice.settledAt = iso();
		},
		/** Too little came, or too late: a person looks at it. @param {string} token */
		review(token) {
			const invoice = invoices.get(token);
			if (!invoice) throw new Error(`no invoice ${token}`);
			invoice.state = 'review';
			invoice.verdict = 'short';
		},
		/** A service that does not know `paid-elsewhere` and `reopen` yet. @param {boolean} [on] */
		outdated(on = true) {
			elsewhereKnown = !on;
		},
		down() {
			reachable = false;
		},
		up() {
			reachable = true;
		},
		async close() {
			server.closeAllConnections?.();
			await new Promise((resolve) => server.close(() => resolve(undefined)));
		}
	};
}
