// The payout service's client (Le-Space/invoice#88), against the fake service
// the e2e specs use, which checks signatures, time and replays as the real one
// does. Every key, number and amount is made up.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { normaliseInvoiceSettings } from '@le-space/invoice/settings';
import {
	cancellationFor,
	emptyDraft,
	emptyLine,
	issue,
	setCurrency
} from '@le-space/invoice/records';

import { startFakePayout } from '../../e2e/fake-payout.js';
import { alephAddressOf } from './aleph-signer.js';
import {
	PayoutError,
	canonicalLine,
	newPaymentToken,
	paymentPageRequest,
	payoutClient,
	payoutOrigin
} from './payout.js';

/** A made-up key: 31 zero bytes and a 7. */
const KEY = Uint8Array.from({ length: 32 }, (_, i) => (i === 31 ? 7 : 0));
const OTHER = Uint8Array.from({ length: 32 }, (_, i) => (i === 31 ? 9 : 0));
const ISSUER = { name: 'Wolkenfabrik Hosting UG', address: 'Musterstraße 1\n12345 Musterstadt' };
const customer = { name: 'Stromwerk Test AG', address: 'Beispielweg 2\n54321 Beispielstadt' };

/** @param {Record<string, any>} [values] */
function issued(values = {}) {
	return issue(
		{
			...emptyDraft({ issueDate: '2026-12-01' }),
			customer,
			lines: [emptyLine({ description: 'Serverbetrieb', unitPrice: '10000' })],
			...values
		},
		{ number: '2026-00001-001', issuer: ISSUER, issuedBy: 'did:key:z6MkExample' }
	);
}

/** @type {Awaited<ReturnType<typeof startFakePayout>>} */ let fake;
beforeAll(async () => {
	fake = await startFakePayout();
	fake.allow(alephAddressOf(KEY));
});
afterAll(async () => {
	await fake?.close();
});

describe('the payout service’s address', () => {
	it('is https, or http on this machine, and an origin only', () => {
		expect(payoutOrigin('https://credits.le-space.de')).toBe('https://credits.le-space.de');
		expect(payoutOrigin(' https://credits.le-space.de/ ')).toBe('https://credits.le-space.de');
		expect(payoutOrigin('http://127.0.0.1:4711')).toBe('http://127.0.0.1:4711');
		expect(payoutOrigin('http://localhost:4711')).toBe('http://localhost:4711');
		expect(payoutOrigin('http://credits.example.org')).toBeNull();
		expect(payoutOrigin('https://credits.example.org/v1')).toBeNull();
		expect(payoutOrigin('https://user:pw@credits.example.org')).toBeNull();
		expect(payoutOrigin('credits.example.org')).toBeNull();
		expect(payoutOrigin('')).toBeNull();
	});
});

describe('the payment token and the signed line', () => {
	it('draws 16 random bytes in base64url', () => {
		const a = newPaymentToken();
		expect(a).toMatch(/^[A-Za-z0-9_-]{22}$/);
		expect(newPaymentToken()).not.toBe(a);
	});

	it('signs method, path, product, address and time, one per line', () => {
		expect(
			canonicalLine({
				method: 'post',
				path: '/v1/payout/invoices',
				address: '0x0000000000000000000000000000000000000001',
				timestamp: 1765000000
			})
		).toBe(
			'ls-credits/v1\nPOST\n/v1/payout/invoices\npayout\n0x0000000000000000000000000000000000000001\n1765000000'
		);
	});
});

describe('what the service is told', () => {
	it('is the number, the amount due in cents and the due date: nothing about the customer', () => {
		const request = paymentPageRequest(issued(), '2026-00001-001');
		// 100.00 net + 19 % VAT, due 14 days after 1 December.
		expect(request).toEqual({
			number: '2026-00001-001',
			amountCents: 11900,
			dueDate: '2026-12-15'
		});
	});

	it('is nothing for a Storno, another currency, nothing due or no due day', () => {
		const invoice = issued();
		const storno = issue(cancellationFor(invoice, { issueDate: '2026-12-02' }), {
			number: '2026-00001-002',
			issuer: ISSUER,
			issuedBy: 'did:key:z6MkExample'
		});
		expect(paymentPageRequest(storno, storno.number)).toBeNull();
		const usd = issue(
			{
				...setCurrency(emptyDraft({ issueDate: '2026-12-01', taxMode: 'kleinunternehmer' }), 'USD'),
				customer,
				lines: [emptyLine({ description: 'Serverbetrieb', unitPrice: '10000' })]
			},
			{ number: '2026-00001-003', issuer: ISSUER, issuedBy: 'did:key:z6MkExample' }
		);
		expect(paymentPageRequest(usd, usd.number)).toBeNull();
		expect(
			paymentPageRequest(
				issued({ lines: [emptyLine({ description: 'Kulanz', unitPrice: '0' })] }),
				'2026-00001-004'
			)
		).toBeNull();
		expect(paymentPageRequest({ ...invoice, paymentTermsDays: -1 }, invoice.number)).toBeNull();
		expect(paymentPageRequest(invoice, '')).toBeNull();
		// Already paid when it was written: nothing to pay, no payment page.
		expect(
			paymentPageRequest(issued({ paidOn: '2026-11-30', paidVia: 'Überweisung' }), '2026-00001-005')
		).toBeNull();
	});

	it('is due on the day of issue when nothing is agreed', () => {
		expect(paymentPageRequest(issued({ paymentTermsDays: 0 }), '2026-00001-005')).toMatchObject({
			dueDate: '2026-12-01'
		});
	});
});

describe('the client', () => {
	it('registers an invoice and gets its payment page; the same again is the same page', async () => {
		const client = payoutClient({ origin: fake.url, key: KEY });
		const request = { number: '2026-00002-001', amountCents: 11900, dueDate: '2026-12-15' };
		const page = await client.register(request);
		expect(page.url).toBe(`${fake.url}/zahlen/${page.token}`);
		expect(page.service).toBe(fake.url);
		expect(fake.requests.at(-1)?.body).toEqual({ ...request, token: page.token, currency: 'EUR' });

		// Issued again (a retry after a failed write): the page it has, not a second one.
		const again = await client.register(request);
		expect(again.token).toBe(page.token);
		await expect(client.register({ ...request, amountCents: 100 })).rejects.toMatchObject({
			code: 'TAKEN'
		});

		expect((await client.status(page.token)).state).toBe('open');
		expect(await client.cancel(page.token)).toEqual({ state: 'cancelled' });
		// Closed before, closed again.
		expect(await client.cancel(page.token)).toEqual({ state: 'cancelled' });
	});

	it('never sends two requests in the same second, which the service would refuse', async () => {
		const client = payoutClient({ origin: fake.url, key: KEY });
		const pages = await Promise.all(
			['2026-00003-001', '2026-00003-002', '2026-00003-003'].map((number) =>
				client.register({ number, amountCents: 5000, dueDate: '2026-12-15' })
			)
		);
		expect(new Set(pages.map((p) => p.token)).size).toBe(3);
	});

	it('tries a refused replay once more, a second later', async () => {
		let calls = 0;
		const client = payoutClient({
			origin: fake.url,
			key: KEY,
			fetch: async (url, init) => {
				calls++;
				if (calls === 1) {
					return new Response(JSON.stringify({ error: 'REPLAY', message: 'used before' }), {
						status: 401
					});
				}
				return fetch(url, init);
			}
		});
		const page = await client.register({
			number: '2026-00004-001',
			amountCents: 5000,
			dueDate: '2026-12-15'
		});
		expect(calls).toBe(2);
		expect(page.token).toMatch(/^[A-Za-z0-9_-]{22}$/);
	});

	it('says why it was refused: a key the operator has not allowed, a paid page', async () => {
		const stranger = payoutClient({ origin: fake.url, key: OTHER });
		await expect(
			stranger.register({ number: '2026-00005-001', amountCents: 5000, dueDate: '2026-12-15' })
		).rejects.toMatchObject({ code: 'NOT_ISSUER', status: 403 });

		const client = payoutClient({ origin: fake.url, key: KEY });
		const page = await client.register({
			number: '2026-00005-002',
			amountCents: 5000,
			dueDate: '2026-12-15'
		});
		fake.pay(page.token);
		await expect(client.cancel(page.token)).rejects.toMatchObject({ code: 'PAID', status: 409 });
	});

	it('counts a service that does not answer, or answers with something else, as unreachable', async () => {
		const client = payoutClient({ origin: fake.url, key: KEY, timeoutMs: 2000 });
		fake.down();
		try {
			const error = await client
				.register({ number: '2026-00006-001', amountCents: 5000, dueDate: '2026-12-15' })
				.catch((e) => e);
			expect(error).toBeInstanceOf(PayoutError);
			expect(error.unreachable).toBe(true);
		} finally {
			fake.up();
		}
		const proxy = payoutClient({
			origin: fake.url,
			key: KEY,
			fetch: async () => new Response('<html>502 Bad Gateway</html>', { status: 502 })
		});
		await expect(
			proxy.register({ number: '2026-00006-002', amountCents: 5000, dueDate: '2026-12-15' })
		).rejects.toMatchObject({ code: 'UNREACHABLE', status: 502 });
		const liar = payoutClient({
			origin: fake.url,
			key: KEY,
			fetch: async () =>
				new Response(JSON.stringify({ token: 'x', url: 'javascript:alert(1)' }), { status: 201 })
		});
		await expect(
			liar.register({ number: '2026-00006-003', amountCents: 5000, dueDate: '2026-12-15' })
		).rejects.toMatchObject({ code: 'UNREACHABLE' });
		const nowhere = payoutClient({ origin: 'http://example.org', key: KEY });
		await expect(
			nowhere.register({ number: '2026-00006-004', amountCents: 5000, dueDate: '2026-12-15' })
		).rejects.toMatchObject({ code: 'ORIGIN' });
	});
});

describe('paying out on request', () => {
	/** A service of its own, so what waits here does not depend on the tests above. */
	/** @type {Awaited<ReturnType<typeof startFakePayout>>} */ let service;
	beforeAll(async () => {
		service = await startFakePayout({ maxDayCents: 30_000 });
		service.allow(alephAddressOf(KEY));
		service.permit(alephAddressOf(OTHER));
	});
	afterAll(async () => {
		await service?.close();
	});

	it('is a permission of its own: a key that only registers invoices is refused', async () => {
		const issuer = payoutClient({ origin: service.url, key: KEY });
		await expect(issuer.balance()).rejects.toMatchObject({ code: 'NOT_OPERATOR', status: 403 });
		await expect(issuer.payOut()).rejects.toMatchObject({ code: 'NOT_OPERATOR', status: 403 });
		expect(service.withdrawals()).toEqual([]);
	});

	it('reads what waits, asks for it in one transfer without naming an amount, and sees it arrive', async () => {
		const operator = payoutClient({ origin: service.url, key: OTHER });
		expect(await operator.balance()).toEqual({
			mode: 'request',
			stopped: false,
			waiting: { cents: 0, sales: 0 },
			underway: [],
			last: null
		});
		// Nothing waits: nothing is asked for.
		expect(await operator.payOut()).toMatchObject({ asked: null, reason: 'nothing' });

		service.sold(11_900);
		service.sold(5_950);
		expect((await operator.balance()).waiting).toEqual({ cents: 17_850, sales: 2 });

		const answer = await operator.payOut();
		expect(answer.asked).toEqual({ id: 1, amountCents: 17_850, sales: 2 });
		expect(answer.reason).toBeNull();
		expect(answer.waiting).toEqual({ cents: 0, sales: 0 });
		expect(answer.underway).toMatchObject([{ id: 1, amountCents: 17_850, state: 'pending' }]);
		// The request carried no body: no amount, no destination.
		expect(service.requests.at(-1)).toEqual({
			method: 'POST',
			path: '/v1/payout/withdrawals',
			body: null
		});
		expect(service.withdrawals()).toMatchObject([
			{ amountCents: 17_850, by: alephAddressOf(OTHER) }
		]);

		service.settle(100);
		const after = await operator.balance();
		expect(after.underway).toEqual([]);
		expect(after.last).toMatchObject({ id: 1, amountCents: 17_850, feeCents: 100, state: 'done' });
	});

	it('takes what the service’s limit for the day leaves room for, and says when it has none', async () => {
		// 178,50 € went out above; the day's limit of 300,00 € has room for one more sale.
		const operator = payoutClient({ origin: service.url, key: OTHER });
		service.sold(10_000);
		service.sold(9_000);
		const first = await operator.payOut();
		expect(first.asked).toEqual({ id: 2, amountCents: 10_000, sales: 1 });
		expect(first.waiting).toEqual({ cents: 9_000, sales: 1 });
		const second = await operator.payOut();
		expect(second).toMatchObject({ asked: null, reason: 'limit' });
		expect(second.waiting).toEqual({ cents: 9_000, sales: 1 });
		expect(service.withdrawals()).toHaveLength(2);
	});

	it('is refused while the service is stopped', async () => {
		const operator = payoutClient({ origin: service.url, key: OTHER });
		service.stop();
		try {
			expect((await operator.balance()).stopped).toBe(true);
			await expect(operator.payOut()).rejects.toMatchObject({ code: 'STOPPED', status: 409 });
			expect(service.withdrawals()).toHaveLength(2);
		} finally {
			service.stop(false);
		}
	});

	it('takes only whole cents and the service’s own shape for an answer', async () => {
		/** @param {unknown} body @param {number} [status] */
		const answering = (body, status = 200) =>
			payoutClient({
				origin: service.url,
				key: OTHER,
				fetch: async () => new Response(JSON.stringify(body), { status })
			});
		const fine = {
			mode: 'request',
			stopped: false,
			waiting: { cents: 100, sales: 1 },
			underway: []
		};
		expect((await answering({ ...fine, last: null }).balance()).waiting.cents).toBe(100);
		for (const wrong of [
			{ ...fine, waiting: { cents: 12.5, sales: 1 } },
			{ ...fine, waiting: { cents: '100', sales: 1 } },
			{ ...fine, waiting: { cents: -100, sales: 1 } },
			{ ...fine, mode: 'weekly' },
			{ ...fine, underway: [{ id: 1, amountCents: 1.5, state: 'pending' }] },
			{ ...fine, underway: undefined },
			{}
		]) {
			await expect(answering(wrong).balance()).rejects.toMatchObject({ code: 'UNREACHABLE' });
		}
		// An answer to the request that names neither a withdrawal nor none.
		await expect(answering(fine, 201).payOut()).rejects.toMatchObject({ code: 'UNREACHABLE' });
		await expect(
			answering({ ...fine, withdrawal: { id: 1, amountCents: 0.5, sales: 1 } }, 201).payOut()
		).rejects.toMatchObject({ code: 'UNREACHABLE' });
		// A service that does not know the request yet.
		await expect(
			answering({ error: 'NOT_FOUND', message: 'no such route' }, 404).balance()
		).rejects.toMatchObject({ code: 'NOT_FOUND', status: 404 });
	});
});

describe('the settings', () => {
	it('keep the switch off and the service of Le Space until somebody changes them', () => {
		const settings = normaliseInvoiceSettings(null, 'did:key:z6MkExample');
		expect(settings.payout).toEqual({ bitcoin: false, origin: 'https://credits.le-space.de' });
		expect(
			normaliseInvoiceSettings(
				{ payout: { bitcoin: true, origin: ' https://pay.example.org/ ' } },
				'did:key:z6MkExample'
			).payout
		).toEqual({ bitcoin: true, origin: 'https://pay.example.org' });
		expect(
			normaliseInvoiceSettings({ payout: { bitcoin: 'yes', origin: '' } }, 'did:key:z6MkExample')
				.payout
		).toEqual({ bitcoin: false, origin: 'https://credits.le-space.de' });
	});
});
