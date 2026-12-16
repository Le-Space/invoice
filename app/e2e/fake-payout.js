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
//   GET  /v1/payout/invoices/<token>        its state
//   POST /v1/payout/invoices/<token>/cancel → 200 (`cancelled`), 409 PAID once paid
//   GET  /zahlen/<token>                    a page, for a link that is followed
//
// For the specs: `allow(address)` does what PAYOUT_ISSUER_ADDRESSES does,
// `pay(token)` what a confirmed payment does, `requests` keeps every body that
// was posted, and `down()` / `up()` make it unreachable and back.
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
 * @param {{ corsOrigins?: string[], now?: () => number }} [options] `now` in seconds
 */
export async function startFakePayout({ corsOrigins = [], now = () => Date.now() / 1000 } = {}) {
	/** @type {Set<string>} lower case */
	const issuers = new Set();
	/** @type {Map<string, number>} address:timestamp → when seen */
	const seen = new Map();
	/**
	 * @type {Map<string, { token: string, number: string, amountCents: number, dueDate: string | null,
	 *   issuer: string, state: string, address: string }>}
	 */
	const invoices = new Map();
	/** @type {{ method: string, path: string, body: any }[]} */
	const requests = [];
	let reachable = true;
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

	/** @param {http.IncomingMessage} req @param {string} path */
	const issuer = (req, path) => {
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
		if (!issuers.has(address.toLowerCase())) throw new Refusal(403, 'NOT_ISSUER');
		return toChecksumAddress(address);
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
					known ? `<!doctype html><title>Bezahlseite</title><p>${known.state}</p>` : 'unknown'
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
					// A placeholder in the shape of a receiving address; no wallet behind it.
					address: `bc1qfake${String(index++).padStart(34, '0')}`
				};
				invoices.set(token, invoice);
				return json(201, describe(invoice));
			}
			const one = /^\/v1\/payout\/invoices\/([^/]+)(\/cancel)?$/.exec(path);
			if (one && TOKEN.test(one[1])) {
				if ((method === 'POST' && one[2]) || (method === 'GET' && !one[2])) {
					const address = issuer(req, path);
					if (method === 'POST') requests.push({ method, path, body: await readJson(req) });
					const invoice = invoices.get(one[1]);
					if (!invoice || invoice.issuer !== address) throw new Refusal(404, 'UNKNOWN');
					if (method === 'GET') return json(200, describe(invoice));
					if (invoice.state === 'paid') throw new Refusal(409, 'PAID');
					invoice.state = 'cancelled';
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
		/** Every invoice registered, as the service keeps it. */
		invoices() {
			return [...invoices.values()].map((invoice) => ({ ...invoice }));
		},
		/** @param {string} token */
		pay(token) {
			const invoice = invoices.get(token);
			if (!invoice) throw new Error(`no invoice ${token}`);
			invoice.state = 'paid';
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
