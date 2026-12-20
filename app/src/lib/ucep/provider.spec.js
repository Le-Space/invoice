// The invoice extension between two real libp2p nodes (in-memory transport,
// Noise, Yamux, identify): this app's provider on a memory store, and a
// consumer from @le-space/ucep as Belege will use it.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLibp2p } from 'libp2p';
import { memory } from '@libp2p/memory';
import { noise } from '@chainsafe/libp2p-noise';
import { yamux } from '@chainsafe/libp2p-yamux';
import { identify, identifyPush } from '@libp2p/identify';
import { createConsumer } from '@le-space/ucep';
import { t } from '../i18n/index.js';
import { cancellationFor, emptyDraft, emptyLine, issue } from '@le-space/invoice/records';
import { emptyIssuer } from '@le-space/invoice/settings';
import { xrechnungXml } from '@le-space/invoice/xrechnung';
import { facturxXml, readFacturXml } from '@le-space/invoice/facturx';
import {
	INLINE_XML_LIMIT,
	SCOPES,
	createInvoiceProvider,
	eigenbelegFile,
	invoiceCommands,
	listedVat
} from './provider.js';
import { LAST_USED_EVERY_MS, collectionKeyValue, onlyRecentlyUsed } from './store.js';

/** A collection that keeps records in memory, the way store/repository.js does. */
function memoryCollection() {
	/** @type {Map<string, any>} */
	const records = new Map();
	/** @type {Set<() => void>} */
	const listeners = new Set();
	let next = 0;
	return {
		async put(/** @type {any} */ input) {
			const id = input.id ?? `01J${String(next++).padStart(23, '0')}`;
			const record = { deleted: false, ...(records.get(id) ?? {}), ...input, id };
			records.set(id, record);
			for (const l of listeners) l();
			return record;
		},
		onChange(/** @type {() => void} */ listener) {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
		async get(/** @type {string} */ id) {
			return records.get(id) ?? null;
		},
		async list({ where = null, includeDeleted = false } = {}) {
			const all = [...records.values()].filter((r) => includeDeleted || !r.deleted);
			return where ? all.filter(where) : all;
		},
		async softDelete(/** @type {string} */ id) {
			records.set(id, { ...records.get(id), deleted: true });
			for (const l of listeners) l();
		}
	};
}

async function node(/** @type {string} */ name) {
	return createLibp2p({
		addresses: { listen: [`/memory/${name}-${Math.random().toString(36).slice(2)}`] },
		transports: [memory()],
		connectionEncrypters: [noise()],
		streamMuxers: [yamux()],
		services: { identify: identify(), identifyPush: identifyPush() }
	});
}

/** The spec's example (extensions/invoice.md), made-up data. */
const args = {
	date: '2026-09-01',
	direction: 'outgoing',
	reason: 'Das Netzwerk berechnet Gebühren on-chain und stellt keine Rechnung aus.',
	description: 'Netzwerkgebühr für eine Lease-Zahlung',
	amount: { value: '12.34', currency: 'EUR' },
	crypto: {
		chain: 'cosmos:akashnet-2',
		symbol: 'AKT',
		quantity: '4.200000',
		txRef: '0'.repeat(64),
		valuation: { rate: '2.938095', source: 'coingecko:history', at: '2026-09-01T12:00:00+00:00' }
	},
	reference: { system: 'belege', id: '01J0000000000000000000000A' }
};

const store = { invoices: memoryCollection(), settings: memoryCollection() };
let settings = /** @type {any} */ ({
	issuer: { name: 'Wolkenfabrik Hosting UG', address: 'Musterstraße 1\n12345 Musterstadt' }
});
/** @type {any} */ let providerNode;
/** @type {any} */ let consumerNode;
/** @type {any} */ let strangerNode;
/** @type {any} */ let provider;
/** @type {any} */ let consumer;
/** @type {any} */ let stranger;
/** @type {string} */ let providerId;

beforeAll(async () => {
	[providerNode, consumerNode, strangerNode] = await Promise.all([
		node('invoice'),
		node('belege'),
		node('stranger')
	]);
	provider = createInvoiceProvider({
		libp2p: providerNode,
		// Confirming by code is the app's default; e2e/ucep.spec.js walks through it.
		confirmInvitations: false,
		store: /** @type {any} */ (store),
		settings: () => settings,
		t,
		now: () => new Date('2026-09-26T10:00:00+02:00')
	});
	await provider.start();
	consumer = createConsumer({ libp2p: consumerNode, label: 'Belege, Laptop' });
	stranger = createConsumer({ libp2p: strangerNode, label: 'Fremd' });
	await consumer.start();
	await stranger.start();
	providerId = providerNode.peerId.toString();
});

afterAll(async () => {
	await Promise.all([providerNode?.stop(), consumerNode?.stop(), strangerNode?.stop()]);
});

describe('the invoice extension, served', () => {
	it('lists what it serves to anybody, and serves nothing else to a stranger', async () => {
		await stranger.addProvider(providerNode.getMultiaddrs()[0].toString());
		const help = await stranger.call(providerId, 'invoice', 'help', {});
		expect(help.commands.map((/** @type {any} */ c) => c.name)).toEqual([
			'help',
			'create-eigenbeleg',
			'create-draft',
			'status',
			'get-pdf',
			'get-xml',
			'list-issued',
			'record-payment'
		]);
		await expect(
			stranger.call(providerId, 'invoice', 'create-eigenbeleg', args)
		).rejects.toMatchObject({ code: 'PAIRING_REQUIRED' });
		// get-pdf checks its grant itself (two scopes open it), and just as strictly.
		await expect(
			stranger.call(providerId, 'invoice', 'get-pdf', { documentId: 'x' })
		).rejects.toMatchObject({ code: 'PAIRING_REQUIRED' });
		await expect(
			stranger.call(providerId, 'invoice', 'get-xml', { documentId: 'x' })
		).rejects.toMatchObject({ code: 'PAIRING_REQUIRED' });
	});

	it('makes an Eigenbeleg for a paired app, numbered in its own range, and keeps the grant sealed', async () => {
		const { uri } = await provider.createInvitation({ scopes: [SCOPES.eigenbeleg, SCOPES.read] });
		await consumer.pairWithInvitation(uri);
		expect((await store.settings.list()).some((r) => r.key.startsWith('ucep/grant/'))).toBe(true);

		const created = await consumer.call(providerId, 'invoice', 'create-eigenbeleg', args);
		expect(created).toMatchObject({ number: 'EB-2026-0001', state: 'created' });
		expect(created.file).toMatchObject({
			mime: 'application/pdf',
			cid: expect.stringMatching(/^bafk/)
		});
		expect(created.file.sha256).toMatch(/^[0-9a-f]{64}$/);

		const record = await store.invoices.get(created.documentId);
		expect(record).toMatchObject({
			kind: 'eigenbeleg',
			number: 'EB-2026-0001',
			reference: { system: 'belege', id: '01J0000000000000000000000A' },
			requestedBy: { label: 'Belege, Laptop' }
		});

		const again = await consumer.call(providerId, 'invoice', 'create-eigenbeleg', args);
		expect(again.number).toBe('EB-2026-0002');
	});

	it('tells the state and hands over the PDF, the same bytes every time', async () => {
		const created = await consumer.call(providerId, 'invoice', 'create-eigenbeleg', args);
		const status = await consumer.call(providerId, 'invoice', 'status', {
			documentId: created.documentId
		});
		expect(status).toMatchObject({ kind: 'eigenbeleg', state: 'created', number: created.number });
		expect(status.file.sha256).toBe(created.file.sha256);

		// A direct connection: the PDF comes inline.
		const pdf = await consumer.call(providerId, 'invoice', 'get-pdf', {
			documentId: created.documentId
		});
		const bytes = Uint8Array.from(atob(pdf.base64), (c) => c.charCodeAt(0));
		expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe('%PDF-');
		expect(bytes.byteLength).toBe(created.file.size);
		const local = await eigenbelegFile(await store.invoices.get(created.documentId), t);
		expect(local.meta.sha256).toBe(created.file.sha256);
	});

	it('refuses arguments with problems, naming the field', async () => {
		await expect(
			consumer.call(providerId, 'invoice', 'create-eigenbeleg', { ...args, reason: '' })
		).rejects.toMatchObject({
			code: 'INVALID_ARGUMENTS',
			message: expect.stringMatching(/^reason/)
		});
		await expect(
			consumer.call(providerId, 'invoice', 'create-eigenbeleg', {
				...args,
				amount: { value: 12.34, currency: 'EUR' }
			})
		).rejects.toMatchObject({ code: 'INVALID_ARGUMENTS' });
	});

	it('says nothing about a document made under another grant, or none', async () => {
		const created = await consumer.call(providerId, 'invoice', 'create-eigenbeleg', args);
		const { uri } = await provider.createInvitation({ scopes: [SCOPES.read] });
		await stranger.pairWithInvitation(uri);
		for (const documentId of [created.documentId, 'no-such-document']) {
			await expect(
				stranger.call(providerId, 'invoice', 'status', { documentId })
			).rejects.toMatchObject({ code: 'INVALID_ARGUMENTS' });
		}
		// Read only: no scope to make one.
		await expect(
			stranger.call(providerId, 'invoice', 'create-eigenbeleg', args)
		).rejects.toMatchObject({ code: 'SCOPE_MISSING' });
	});

	it('makes none while the app has no issuer', async () => {
		settings = { issuer: { name: '', address: '' } };
		await expect(
			consumer.call(providerId, 'invoice', 'create-eigenbeleg', args)
		).rejects.toMatchObject({ code: 'UNAVAILABLE' });
	});

	it('forgets a revoked grant', async () => {
		const [grant] = (await provider.grants()).filter(
			(/** @type {any} */ g) => g.label === 'Belege, Laptop'
		);
		await provider.revoke(grant.grantId);
		await expect(
			consumer.call(providerId, 'invoice', 'status', { documentId: 'x' })
		).rejects.toMatchObject({ code: 'PAIRING_REQUIRED' });
	});
});

describe('create-eigenbeleg, called directly', () => {
	const issuer = { name: 'Stromwerk Test AG', address: 'Teststraße 2\n54321 Probestadt' };
	/** @param {any} invoices */
	const commands = (invoices) =>
		invoiceCommands({
			store: /** @type {any} */ ({ invoices }),
			settings: () => ({ issuer }),
			t,
			now: () => new Date('2026-09-26T10:00:00+02:00')
		});
	const grantA = { grantId: 'grant-a', label: 'Belege A', did: '' };
	const grantB = { grantId: 'grant-b', label: 'Belege B', did: '' };
	/** @param {any} c @param {any} grant @param {string} requestId */
	const create = (c, grant, requestId) =>
		c['create-eigenbeleg'].handler({ argsJson: args, grant, peerId: 'peer', requestId });

	it('numbers calls that arrive together one after another, never twice', async () => {
		const c = commands(memoryCollection());
		const made = await Promise.all([
			create(c, grantA, 'a-1'),
			create(c, grantA, 'a-2'),
			create(c, grantB, 'b-1'),
			create(c, grantB, 'b-2')
		]);
		expect(new Set(made.map((m) => m.number)).size).toBe(4);
	});

	it('answers a request it answered before with the same Eigenbeleg, also after a reload', async () => {
		const invoices = memoryCollection();
		const first = await create(commands(invoices), grantA, 'belege-eigenbeleg-1');
		// Another run of the app on the same books: the library's memory is gone.
		const again = await create(commands(invoices), grantA, 'belege-eigenbeleg-1');
		expect(again).toEqual(first);
		// A retry while the first call still runs, in the same app.
		const running = commands(invoices);
		const both = await Promise.all([
			create(running, grantA, 'belege-eigenbeleg-2'),
			create(running, grantA, 'belege-eigenbeleg-2')
		]);
		expect(both[0].documentId).toBe(both[1].documentId);
		expect((await invoices.list()).length).toBe(2);
		// Another grant with the same request id: its own.
		const other = await create(commands(invoices), grantB, 'belege-eigenbeleg-1');
		expect(other.documentId).not.toBe(first.documentId);
	});
});

describe('the grant store', () => {
	const grant = { grantId: 'g', scopes: ['invoice:document:read'], lastUsedAt: 1_000 };

	it('writes a lastUsedAt alone at most once an hour', async () => {
		expect(onlyRecentlyUsed(grant, { ...grant, lastUsedAt: 2_000 })).toBe(true);
		expect(onlyRecentlyUsed(grant, { ...grant, lastUsedAt: 1_000 + LAST_USED_EVERY_MS })).toBe(
			false
		);
		expect(onlyRecentlyUsed(grant, { ...grant, scopes: [], lastUsedAt: 2_000 })).toBe(false);

		const settings = memoryCollection();
		const grants = collectionKeyValue(/** @type {any} */ (settings), 'ucep/grant/');
		await grants.set('g', grant);
		for (let i = 1; i <= 50; i++) await grants.set('g', { ...grant, lastUsedAt: 1_000 + i });
		expect((await settings.list({ includeDeleted: true })).length).toBe(1);
		expect(await grants.get('g')).toEqual(grant);
	});

	it('reads the settings again once they change, and not before', async () => {
		const settings = memoryCollection();
		let reads = 0;
		const counted = /** @type {any} */ ({
			...settings,
			list: (/** @type {any} */ o) => {
				reads++;
				return settings.list(o);
			}
		});
		const grants = collectionKeyValue(counted, 'ucep/grant/');
		await grants.set('g', grant);
		const before = reads;
		for (let i = 0; i < 20; i++) await grants.get('g');
		expect(reads - before).toBe(1);
		// A write from elsewhere (another tab, a sync): read anew.
		await settings.put({ key: 'ucep/grant/h', value: { ...grant, grantId: 'h' } });
		expect((await grants.values()).map((g) => g.grantId).sort()).toEqual(['g', 'h']);
		await grants.delete('g');
		expect(await grants.get('g')).toBeUndefined();
	});
});

/** What an XRechnung needs beyond the PDF, made up as in scripts/xrechnung-fixtures.js. */
const XRECHNUNG = {
	issuer: emptyIssuer({
		name: 'Wolkenfabrik Hosting UG',
		address: 'Musterstraße 1\n12345 Musterstadt',
		postcode: '12345',
		city: 'Musterstadt',
		country: 'DE',
		contactName: 'Erika Mustermann',
		phone: '+49 30 1234567',
		email: 'rechnung@example.com',
		vatId: 'DE123456789',
		bank: { name: 'Beispielbank', iban: 'DE79 0000 0000 1234 5678 90', bic: '' }
	}),
	customer: {
		postcode: '54321',
		city: 'Beispielstadt',
		country: 'DE',
		email: 'buchhaltung@example.org',
		buyerReference: 'Bestellung 4711',
		eInvoice: /** @type {'xrechnung'} */ ('xrechnung')
	}
};

/** An issued invoice as the app stores it: the store's id, not the core's `inv_…`. */
function issued(
	/** @type {any} */ {
		number,
		issueDate,
		gross,
		customer = 'Beispiel Kunde GmbH',
		xrechnung = false,
		zugferd = false,
		lines = 1
	}
) {
	const eInvoice = zugferd || xrechnung;
	const draft = {
		...emptyDraft({
			taxMode: 'standard',
			issueDate,
			customer: {
				name: customer,
				address: 'Beispielweg 2\n54321 Beispielstadt',
				...(eInvoice ? XRECHNUNG.customer : {}),
				...(zugferd ? { eInvoice: 'zugferd' } : {})
			}
		}),
		// 100.00 net + 19 % = 119.00 a line; `gross` scales it.
		lines: Array.from({ length: lines }, (_, i) =>
			emptyLine({
				description: lines > 1 ? `Beratung ${i + 1}` : 'Beratung',
				unitPrice: String(gross * 100),
				vatRate: 19
			})
		)
	};
	const record = issue(draft, {
		number,
		issuer: eInvoice
			? XRECHNUNG.issuer
			: { name: 'Wolkenfabrik Hosting UG', address: 'Musterstraße 1\n12345 Musterstadt' },
		issuedBy: 'did:key:z6MkInvoiceProviderSpec',
		issuedAt: `${issueDate}T09:00:00.000Z`
	});
	return withoutId(record);
}

describe('the VAT an issued invoice names (0.3.0)', () => {
	const money = (/** @type {bigint | string} */ units, /** @type {any} */ unit) => ({
		value: (Number(units) / 10 ** unit.decimals).toFixed(unit.decimals),
		currency: unit.code
	});
	/** A made-up issued invoice in a tax mode. @param {'standard' | 'kleinunternehmer' | 'reverse-charge'} taxMode @param {string} [vatId] */
	const inMode = (taxMode, vatId) =>
		issue(
			{
				...emptyDraft({
					taxMode,
					issueDate: '2026-09-01',
					customer: {
						name: 'Beispiel Kunde GmbH',
						address: 'Beispielweg 2\n54321 Beispielstadt',
						...(vatId ? { vatId } : {})
					}
				}),
				lines: [emptyLine({ description: 'Beratung', unitPrice: '10000', vatRate: 19 })]
			},
			{
				number: 'RE-2026-0100',
				issuer: { name: 'Wolkenfabrik Hosting UG', address: 'Musterstraße 1\n12345 Musterstadt' },
				issuedBy: 'did:key:z6MkInvoiceProviderSpec',
				issuedAt: '2026-09-01T09:00:00.000Z'
			}
		);

	it('standard: the net and 19 % by its category S; no VAT ID, none sent', () => {
		expect(listedVat(inMode('standard'), money)).toEqual({
			net: { value: '100.00', currency: 'EUR' },
			vat: [{ rate: '19', category: 'S', amount: { value: '19.00', currency: 'EUR' } }]
		});
	});

	it('reverse charge to a customer abroad: AE at 0, with the customer’s VAT ID', () => {
		expect(listedVat(inMode('reverse-charge', 'ATU00000000'), money)).toEqual({
			vatId: 'ATU00000000',
			net: { value: '100.00', currency: 'EUR' },
			vat: [{ rate: '0', category: 'AE', amount: { value: '0.00', currency: 'EUR' } }]
		});
	});

	it('a small business (§19 UStG): E at 0', () => {
		expect(listedVat(inMode('kleinunternehmer'), money).vat).toEqual([
			{ rate: '0', category: 'E', amount: { value: '0.00', currency: 'EUR' } }
		]);
	});
});

/** @param {any} record */
function withoutId(record) {
	const rest = { ...record };
	delete rest.id;
	return rest;
}

describe('issued invoices and their payments (0.2.0, VAT since 0.3.0)', () => {
	/** @type {any[]} */ const nodes = [];
	/** @type {any} */ let books;
	/** @type {any} */ let reader;
	/** @type {any} */ let recorder;
	/** @type {Record<string, any>} */ const ids = {};

	beforeAll(async () => {
		settings = {
			issuer: { name: 'Wolkenfabrik Hosting UG', address: 'Musterstraße 1\n12345 Musterstadt' }
		};
		const [a, b, c] = await Promise.all([node('books'), node('reader'), node('recorder')]);
		nodes.push(a, b, c);
		books = createConsumer({ libp2p: a, label: 'Belege, Büro' });
		reader = createConsumer({ libp2p: b, label: 'Nur lesen' });
		recorder = createConsumer({ libp2p: c, label: 'Nur melden' });
		for (const consumer of [books, reader, recorder]) await consumer.start();
		const scopesOf = [
			[books, [SCOPES.eigenbeleg, SCOPES.read, SCOPES.issuedRead, SCOPES.paymentRecord]],
			[reader, [SCOPES.issuedRead]],
			[recorder, [SCOPES.paymentRecord]]
		];
		for (const [consumer, scopes] of scopesOf) {
			const { uri } = await provider.createInvitation({ scopes });
			await consumer.pairWithInvitation(uri);
		}

		const put = async (/** @type {any} */ record) => (await store.invoices.put(record)).id;
		ids.first = await put(issued({ number: 'RE-2026-0001', issueDate: '2026-08-01', gross: 100 }));
		ids.second = await put(issued({ number: 'RE-2026-0002', issueDate: '2026-09-01', gross: 100 }));
		ids.third = await put(issued({ number: 'RE-2026-0003', issueDate: '2026-09-10', gross: 50 }));
		ids.cancelled = await put(
			issued({ number: 'RE-2026-0004', issueDate: '2026-09-11', gross: 100 })
		);
		// The Storno of the fourth: an invoice of its own, and the fourth is cancelled.
		const storno = issue(
			{ ...cancellationFor(await store.invoices.get(ids.cancelled), { issueDate: '2026-09-12' }) },
			{
				number: 'RE-2026-0005',
				issuer: settings.issuer,
				issuedBy: 'did:key:z6MkInvoiceProviderSpec',
				issuedAt: '2026-09-12T09:00:00.000Z'
			}
		);
		ids.storno = await put(withoutId(storno));
		// Since 0.4.0: an invoice to a customer who gets an XRechnung.
		ids.xrechnung = await put(
			issued({ number: 'RE-2026-0006', issueDate: '2026-09-20', gross: 100, xrechnung: true })
		);
		// Since 0.5.0: one to a customer who gets ZUGFeRD.
		ids.zugferd = await put(
			issued({ number: 'RE-2026-0007', issueDate: '2026-09-21', gross: 100, zugferd: true })
		);
		ids.draft = await put(withoutId(emptyDraft({ issueDate: '2026-09-05' })));
		ids.eigenbeleg = (
			await books.call(providerId, 'invoice', 'create-eigenbeleg', args)
		).documentId;
	});

	afterAll(async () => {
		await Promise.all(nodes.map((n) => n.stop()));
	});

	it('lists every issued invoice — never a draft, never an Eigenbeleg — page by page', async () => {
		const all = await books.call(providerId, 'invoice', 'list-issued', {});
		expect(all.next).toBeNull();
		expect(all.invoices.map((/** @type {any} */ i) => i.number)).toEqual([
			'RE-2026-0001',
			'RE-2026-0002',
			'RE-2026-0003',
			'RE-2026-0004',
			'RE-2026-0005',
			'RE-2026-0006',
			'RE-2026-0007'
		]);
		const ids_ = all.invoices.map((/** @type {any} */ i) => i.documentId);
		expect(ids_).not.toContain(ids.draft);
		expect(ids_).not.toContain(ids.eigenbeleg);
		expect(all.invoices[1]).toEqual({
			documentId: ids.second,
			number: 'RE-2026-0002',
			state: 'issued',
			issuedOn: '2026-09-01',
			dueOn: '2026-09-15',
			customer: { name: 'Beispiel Kunde GmbH' },
			// Since 0.4.0: which files there are.
			formats: ['pdf'],
			total: { value: '119.00', currency: 'EUR' },
			// Since 0.3.0: the net and the VAT per rate and category.
			net: { value: '100.00', currency: 'EUR' },
			vat: [{ rate: '19', category: 'S', amount: { value: '19.00', currency: 'EUR' } }],
			paid: { value: '0.00', currency: 'EUR' },
			payments: []
		});
		expect(all.invoices[3]).toMatchObject({ number: 'RE-2026-0004', state: 'cancelled' });
		expect(all.invoices[4]).toMatchObject({
			number: 'RE-2026-0005',
			state: 'issued',
			total: { value: '-119.00', currency: 'EUR' },
			// A Storno: negative net and VAT too.
			net: { value: '-100.00', currency: 'EUR' },
			vat: [{ rate: '19', category: 'S', amount: { value: '-19.00', currency: 'EUR' } }]
		});
		expect(all.invoices[4].dueOn).toBeUndefined();
		expect(all.invoices[5]).toMatchObject({
			number: 'RE-2026-0006',
			formats: ['pdf', 'xrechnung']
		});
		expect(all.invoices[6]).toMatchObject({
			number: 'RE-2026-0007',
			formats: ['pdf', 'zugferd']
		});

		// Two at a time, from the cursor.
		const first = await reader.call(providerId, 'invoice', 'list-issued', { limit: 2 });
		expect(first.invoices.map((/** @type {any} */ i) => i.number)).toEqual([
			'RE-2026-0001',
			'RE-2026-0002'
		]);
		expect(typeof first.next).toBe('string');
		const second = await reader.call(providerId, 'invoice', 'list-issued', {
			limit: 2,
			cursor: first.next
		});
		expect(second.invoices.map((/** @type {any} */ i) => i.number)).toEqual([
			'RE-2026-0003',
			'RE-2026-0004'
		]);
		const third = await reader.call(providerId, 'invoice', 'list-issued', {
			limit: 2,
			cursor: second.next
		});
		expect(third.invoices.map((/** @type {any} */ i) => i.number)).toEqual([
			'RE-2026-0005',
			'RE-2026-0006'
		]);
		const last = await reader.call(providerId, 'invoice', 'list-issued', {
			limit: 2,
			cursor: third.next
		});
		expect(last.invoices.map((/** @type {any} */ i) => i.number)).toEqual(['RE-2026-0007']);
		expect(last.next).toBeNull();

		// From an issue date on.
		const since = await reader.call(providerId, 'invoice', 'list-issued', { since: '2026-09-10' });
		expect(since.invoices.map((/** @type {any} */ i) => i.number)).toEqual([
			'RE-2026-0003',
			'RE-2026-0004',
			'RE-2026-0005',
			'RE-2026-0006',
			'RE-2026-0007'
		]);

		for (const bad of [
			{ limit: 201 },
			{ limit: 0 },
			{ limit: '10' },
			{ since: '1.9.2026' },
			{ cursor: 'x' }
		]) {
			await expect(reader.call(providerId, 'invoice', 'list-issued', bad)).rejects.toMatchObject({
				code: 'INVALID_ARGUMENTS'
			});
		}
	});

	it('hands over the PDF of an issued invoice under invoice:issued:read, the same bytes every time', async () => {
		const pdf = await reader.call(providerId, 'invoice', 'get-pdf', { documentId: ids.second });
		const bytes = Uint8Array.from(atob(pdf.base64), (c) => c.charCodeAt(0));
		expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe('%PDF-');
		expect(pdf).toMatchObject({ mime: 'application/pdf', size: bytes.byteLength });
		const again = await books.call(providerId, 'invoice', 'get-pdf', { documentId: ids.second });
		expect(again.sha256).toBe(pdf.sha256);
		// A cancelled invoice is still an issued document; a draft and an Eigenbeleg are not.
		await expect(
			reader.call(providerId, 'invoice', 'get-pdf', { documentId: ids.cancelled })
		).resolves.toMatchObject({ mime: 'application/pdf' });
		for (const documentId of [ids.draft, ids.eigenbeleg, 'no-such-document']) {
			await expect(
				reader.call(providerId, 'invoice', 'get-pdf', { documentId })
			).rejects.toMatchObject({ code: 'INVALID_ARGUMENTS' });
		}
		// Its own Eigenbeleg still comes under invoice:document:read.
		const own = await books.call(providerId, 'invoice', 'get-pdf', { documentId: ids.eigenbeleg });
		expect(own.mime).toBe('application/pdf');
	});

	it('hands over the XRechnung of an invoice whose customer gets one, the bytes the app downloads (0.4.0)', async () => {
		const xml = await reader.call(providerId, 'invoice', 'get-xml', { documentId: ids.xrechnung });
		const bytes = Uint8Array.from(atob(xml.base64), (c) => c.charCodeAt(0));
		const text = new TextDecoder().decode(bytes);
		expect(xml).toMatchObject({ mime: 'application/xml', size: bytes.byteLength });
		expect(text).toBe(xrechnungXml(await store.invoices.get(ids.xrechnung)));
		expect(text).toContain('<ram:BuyerReference>Bestellung 4711</ram:BuyerReference>');
		const again = await books.call(providerId, 'invoice', 'get-xml', { documentId: ids.xrechnung });
		expect(again.sha256).toBe(xml.sha256);

		// An issued invoice to a customer who gets a PDF has none, and says so.
		await expect(
			reader.call(providerId, 'invoice', 'get-xml', { documentId: ids.second })
		).rejects.toMatchObject({ code: 'INVALID_ARGUMENTS', message: /no XRechnung/ });
		// A draft, an Eigenbeleg, an unknown id: no such document.
		for (const documentId of [ids.draft, ids.eigenbeleg, 'no-such-document']) {
			await expect(
				books.call(providerId, 'invoice', 'get-xml', { documentId })
			).rejects.toMatchObject({ code: 'INVALID_ARGUMENTS', message: /no such document/ });
		}
		// invoice:document:read does not open it: only issued invoices have one.
		for (const consumer of [stranger, recorder]) {
			await expect(
				consumer.call(providerId, 'invoice', 'get-xml', { documentId: ids.xrechnung })
			).rejects.toMatchObject({ code: 'SCOPE_MISSING' });
		}
	});

	it('hands over the ZUGFeRD PDF of an invoice whose customer gets one, with its XML inside (0.5.0)', async () => {
		const pdf = await reader.call(providerId, 'invoice', 'get-pdf', { documentId: ids.zugferd });
		const bytes = Uint8Array.from(atob(pdf.base64), (c) => c.charCodeAt(0));
		const record = await store.invoices.get(ids.zugferd);
		expect(await readFacturXml(bytes)).toBe(facturxXml(record));
		const again = await books.call(providerId, 'invoice', 'get-pdf', { documentId: ids.zugferd });
		expect(again.sha256).toBe(pdf.sha256);
		// The XML is inside the PDF; there is no XRechnung beside it.
		await expect(
			reader.call(providerId, 'invoice', 'get-xml', { documentId: ids.zugferd })
		).rejects.toMatchObject({ code: 'INVALID_ARGUMENTS', message: /no XRechnung/ });
	});

	it('refuses an issued invoice’s PDF without invoice:issued:read', async () => {
		// The stranger holds invoice:document:read only: documents of its own grant.
		await expect(
			stranger.call(providerId, 'invoice', 'get-pdf', { documentId: ids.second })
		).rejects.toMatchObject({ code: 'INVALID_ARGUMENTS' });
		// Neither read scope at all.
		await expect(
			recorder.call(providerId, 'invoice', 'get-pdf', { documentId: ids.second })
		).rejects.toMatchObject({ code: 'SCOPE_MISSING' });
	});

	it('records, replaces and removes payments by their reference', async () => {
		const before = await store.invoices.get(ids.first);
		const ref = (/** @type {string} */ id) => ({ system: 'belege', id });
		const pay = (/** @type {any} */ more) =>
			recorder.call(providerId, 'invoice', 'record-payment', { documentId: ids.first, ...more });

		// A part payment.
		expect(
			await pay({
				paidOn: '2026-08-10',
				amount: { value: '50.00', currency: 'EUR' },
				reference: ref('01J0000000000000000000000D')
			})
		).toEqual({
			documentId: ids.first,
			paid: { value: '50.00', currency: 'EUR' },
			open: { value: '69.00', currency: 'EUR' },
			state: 'partially-paid'
		});
		// The same reference again replaces it.
		expect(
			await pay({
				paidOn: '2026-08-12',
				amount: { value: '119', currency: 'EUR' },
				reference: ref('01J0000000000000000000000D')
			})
		).toMatchObject({ paid: { value: '119.00' }, open: { value: '0.00' }, state: 'paid' });
		// Another payment on top: overpaid.
		expect(
			await pay({
				paidOn: '2026-08-15',
				amount: { value: '0.01', currency: 'EUR' },
				reference: ref('01J0000000000000000000000E')
			})
		).toMatchObject({ paid: { value: '119.01' }, open: { value: '0.00' }, state: 'overpaid' });
		// Unlinked: gone.
		expect(await pay({ paidOn: null, reference: ref('01J0000000000000000000000E') })).toMatchObject(
			{ paid: { value: '119.00' }, state: 'paid' }
		);

		// Only the payments changed on the issued invoice.
		const after = await store.invoices.get(ids.first);
		const { payments, ...rest } = after;
		expect(rest).toEqual(before);
		expect(payments).toEqual([
			expect.objectContaining({
				paidOn: '2026-08-12',
				units: '11900',
				reference: ref('01J0000000000000000000000D'),
				recordedBy: { label: 'Nur melden' }
			})
		]);

		// And the list says so.
		const listed = (await books.call(providerId, 'invoice', 'list-issued', {})).invoices.find(
			(/** @type {any} */ i) => i.documentId === ids.first
		);
		expect(listed.paid).toEqual({ value: '119.00', currency: 'EUR' });
		expect(listed.payments).toEqual([
			{
				paidOn: '2026-08-12',
				amount: { value: '119.00', currency: 'EUR' },
				reference: ref('01J0000000000000000000000D')
			}
		]);
	});

	it('refuses a payment in another currency, on a cancelled invoice, or on none', async () => {
		const payment = {
			paidOn: '2026-09-12',
			amount: { value: '119.00', currency: 'EUR' },
			reference: { system: 'belege', id: '01J0000000000000000000000F' }
		};
		await expect(
			books.call(providerId, 'invoice', 'record-payment', {
				...payment,
				documentId: ids.second,
				amount: { value: '119.00', currency: 'USD' }
			})
		).rejects.toMatchObject({ code: 'INVALID_ARGUMENTS', message: /^amount\.currency/ });
		for (const amount of [
			{ value: 119, currency: 'EUR' },
			{ value: '119.001', currency: 'EUR' },
			{ value: '0.00', currency: 'EUR' },
			{ value: '-1.00', currency: 'EUR' }
		]) {
			await expect(
				books.call(providerId, 'invoice', 'record-payment', {
					...payment,
					documentId: ids.second,
					amount
				})
			).rejects.toMatchObject({ code: 'INVALID_ARGUMENTS', message: /^amount\.value/ });
		}
		await expect(
			books.call(providerId, 'invoice', 'record-payment', {
				...payment,
				documentId: ids.second,
				paidOn: '2026-02-30'
			})
		).rejects.toMatchObject({ code: 'INVALID_ARGUMENTS', message: /^paidOn/ });

		// Cancelled, a Storno, a draft, an Eigenbeleg, unknown: one and the same answer.
		/** @type {string[]} */
		const messages = [];
		for (const documentId of [
			ids.cancelled,
			ids.storno,
			ids.draft,
			ids.eigenbeleg,
			'01J9999999999999999999999Z'
		]) {
			const error = await books
				.call(providerId, 'invoice', 'record-payment', { ...payment, documentId })
				.catch((/** @type {any} */ e) => e);
			expect(error).toMatchObject({ code: 'INVALID_ARGUMENTS' });
			messages.push(error.message);
		}
		expect(new Set(messages).size).toBe(1);
		expect(messages[0]).toMatch(/^documentId/);
		expect((await store.invoices.get(ids.cancelled)).payments).toBeUndefined();
	});

	it('needs the scope for each command', async () => {
		await expect(
			reader.call(providerId, 'invoice', 'record-payment', {
				documentId: ids.second,
				paidOn: '2026-09-12',
				amount: { value: '119.00', currency: 'EUR' },
				reference: { system: 'belege', id: '01J0000000000000000000000G' }
			})
		).rejects.toMatchObject({ code: 'SCOPE_MISSING' });
		await expect(recorder.call(providerId, 'invoice', 'list-issued', {})).rejects.toMatchObject({
			code: 'SCOPE_MISSING'
		});
		await expect(stranger.call(providerId, 'invoice', 'list-issued', {})).rejects.toMatchObject({
			code: 'SCOPE_MISSING'
		});
	});

	it('offers the new scopes in its manifest, so an app can pair for them', async () => {
		await expect(
			provider.createInvitation({ scopes: [SCOPES.issuedRead, SCOPES.paymentRecord] })
		).resolves.toMatchObject({ uri: expect.stringMatching(/^web\+ucep:pair\?/) });
	});
	it('lists an invoice written after it was paid as paid, with no due day', async () => {
		const record = issue(
			{
				...withoutId(emptyDraft({ issueDate: '2026-12-01' })),
				customer: { name: 'Beispiel Kunde GmbH', address: 'Beispielweg 2\n54321 Beispielstadt' },
				paidOn: '2026-11-28',
				paidVia: 'Bitcoin',
				paidReference: 'TX-0000-EXAMPLE',
				lines: [emptyLine({ description: 'Beratung', unitPrice: '10000', vatRate: 19 })]
			},
			{
				number: 'RE-2026-0099',
				issuer: settings.issuer,
				issuedBy: 'did:key:z6MkInvoiceProviderSpec',
				issuedAt: '2026-12-01T09:00:00.000Z'
			}
		);
		const id = (await store.invoices.put(withoutId(record))).id;
		const { invoices } = await reader.call(providerId, 'invoice', 'list-issued', {
			since: '2026-12-01'
		});
		const listed = invoices.find((/** @type {any} */ i) => i.documentId === id);
		expect(listed.dueOn).toBeUndefined();
		expect(listed.total).toEqual({ value: '119.00', currency: 'EUR' });
		expect(listed.paid).toEqual({ value: '119.00', currency: 'EUR' });
		expect(listed.payments).toEqual([
			{
				paidOn: '2026-11-28',
				amount: { value: '119.00', currency: 'EUR' },
				reference: { system: 'invoice', id: 'paid-at-issue' }
			}
		]);
	});
});

describe('get-xml, called directly', () => {
	it('sends the XRechnung inline only while the answer fits the connection', async () => {
		const invoices = memoryCollection();
		const commands = invoiceCommands({
			store: /** @type {any} */ ({ invoices }),
			settings: () => settings,
			t
		});
		/** @returns {Promise<any>} */
		const get = (/** @type {string} */ documentId, /** @type {boolean} */ limited) =>
			commands['get-xml'].handler({ argsJson: { documentId }, limited });
		const small = await invoices.put(
			issued({ number: 'RE-2026-0001', issueDate: '2026-09-20', gross: 100, xrechnung: true })
		);
		const large = await invoices.put(
			issued({
				number: 'RE-2026-0002',
				issueDate: '2026-09-20',
				gross: 100,
				xrechnung: true,
				lines: 100
			})
		);

		// A one-line XRechnung comes through the relay.
		expect((await get(small.id, true)).base64).toEqual(expect.any(String));
		// Even the largest one sent there leaves its answer within 64 KiB.
		expect(Math.ceil(INLINE_XML_LIMIT.limited / 3) * 4 + 1024).toBeLessThan(64 * 1024);
		// A hundred lines do not: named there, sent on a direct connection.
		const relayed = await get(large.id, true);
		expect(relayed.size).toBeGreaterThan(INLINE_XML_LIMIT.limited);
		expect(relayed).toMatchObject({ mime: 'application/xml', sha256: expect.any(String) });
		expect(relayed.base64).toBeUndefined();
		const direct = await get(large.id, false);
		expect(direct).toMatchObject({ sha256: relayed.sha256, base64: expect.any(String) });
	});
});

describe('an invitation the app’s human confirms', () => {
	it('pairs once the code the other app shows is typed in', async () => {
		const [appNode, otherNode] = await Promise.all([node('confirming'), node('other')]);
		try {
			const confirming = createInvoiceProvider({
				libp2p: appNode,
				store: /** @type {any} */ ({ invoices: memoryCollection(), settings: memoryCollection() }),
				settings: () => settings,
				t
			});
			await confirming.start();
			/** @type {any} */ let pending = null;
			confirming.events.addEventListener(
				'pairing:pending',
				(/** @type {any} */ e) => (pending = e.detail)
			);
			const other = createConsumer({ libp2p: otherNode, label: 'Belege, Telefon' });
			await other.start();
			const { uri } = await confirming.createInvitation({ scopes: [SCOPES.read] });
			/** @type {any} */ let shown = null;
			const pairing = other.pairWithInvitation(uri, {
				onCode: (/** @type {string} */ c) => (shown = c)
			});
			await expect.poll(() => pending !== null && shown !== null).toBe(true);
			expect(shown).toBe(pending.sas);
			await confirming.approve(pending.id, { code: shown });
			expect((await pairing).scopes).toEqual([SCOPES.read]);
			expect((await confirming.grants()).map((g) => g.label)).toEqual(['Belege, Telefon']);
		} finally {
			await Promise.all([appNode.stop(), otherNode.stop()]);
		}
	});
});

describe('the grant and invitation store', () => {
	it('drops fields that are undefined: the sealed log cannot store them', async () => {
		const settings = memoryCollection();
		const invitations = collectionKeyValue(/** @type {any} */ (settings), 'ucep/invitation/');
		await invitations.set('i', {
			invitationId: 'i',
			decision: 'approved',
			approvedScopes: undefined
		});
		const [stored] = await settings.list();
		expect(Object.keys(stored.value)).toEqual(['invitationId', 'decision']);
	});
});

describe('create-draft (0.5.0): another app proposes, the person issues', () => {
	/** @type {any} */ let node_;
	/** @type {any} */ let books;
	/** @type {any} */ let noDraft;
	/** @type {any} */ let otherNode;

	/** A made-up payment that came in without an invoice. */
	const proposal = {
		customer: { name: 'Beispiel Kunde GmbH', address: 'Kundenweg 7\n54321 Beispielstadt' },
		prices: 'gross',
		lines: [
			{ description: 'Hosting, September 2026', unitPrice: { value: '119.00', currency: 'EUR' } }
		],
		paid: { on: '2026-09-20', via: 'Überweisung', reference: 'TX-0000-EXAMPLE' },
		reference: { system: 'belege', id: '01J00000000000000000000P01' }
	};

	beforeAll(async () => {
		settings = {
			issuer: { name: 'Wolkenfabrik Hosting UG', address: 'Musterstraße 1\n12345 Musterstadt' },
			taxMode: 'standard',
			paymentTermsDays: 14
		};
		[node_, otherNode] = await Promise.all([node('proposer'), node('no-draft')]);
		books = createConsumer({ libp2p: node_, label: 'Belege, Büro' });
		noDraft = createConsumer({ libp2p: otherNode, label: 'Nur lesen' });
		await books.start();
		await noDraft.start();
		const { uri } = await provider.createInvitation({
			scopes: [SCOPES.draft, SCOPES.read, SCOPES.issuedRead]
		});
		await books.pairWithInvitation(uri);
		const other = await provider.createInvitation({ scopes: [SCOPES.read] });
		await noDraft.pairWithInvitation(other.uri);
	});

	afterAll(async () => {
		await Promise.all([node_?.stop(), otherNode?.stop()]);
	});

	it('stores a draft marked with who proposed it, once per reference', async () => {
		const first = await books.call(providerId, 'invoice', 'create-draft', proposal);
		expect(first).toEqual({ documentId: expect.any(String), state: 'draft' });
		const again = await books.call(providerId, 'invoice', 'create-draft', proposal);
		expect(again).toEqual(first);

		const draft = await store.invoices.get(first.documentId);
		expect(draft).toMatchObject({
			state: 'draft',
			taxMode: 'standard',
			paidOn: '2026-09-20',
			paidAmount: '11900',
			proposal: {
				label: 'Belege, Büro',
				reference: { system: 'belege', id: '01J00000000000000000000P01' }
			}
		});
		expect(draft.number).toBeUndefined();
		expect(draft.lines[0].unitPrice).toBe('10000');

		// Not issued, so no number and no PDF yet.
		expect(
			await books.call(providerId, 'invoice', 'status', { documentId: first.documentId })
		).toEqual({ documentId: first.documentId, kind: 'invoice', state: 'draft' });
		await expect(
			books.call(providerId, 'invoice', 'get-pdf', { documentId: first.documentId })
		).rejects.toMatchObject({ code: 'INVALID_ARGUMENTS' });
	});

	it('names the wrong argument, and needs the scope', async () => {
		await expect(
			books.call(providerId, 'invoice', 'create-draft', { ...proposal, lines: [] })
		).rejects.toMatchObject({ code: 'INVALID_ARGUMENTS', data: { field: 'lines' } });
		await expect(
			noDraft.call(providerId, 'invoice', 'create-draft', proposal)
		).rejects.toMatchObject({ code: 'SCOPE_MISSING' });
	});

	it('issued by the person: the number, the PDF, and the payment under the reference', async () => {
		const { documentId } = await books.call(providerId, 'invoice', 'create-draft', proposal);
		const draft = await store.invoices.get(documentId);
		await store.invoices.put(
			issue(draft, {
				number: 'RE-2026-0200',
				issuer: settings.issuer,
				issuedBy: 'did:key:z6MkInvoiceProviderSpec',
				issuedAt: '2026-09-26T09:00:00.000Z'
			})
		);
		expect(await books.call(providerId, 'invoice', 'status', { documentId })).toEqual({
			documentId,
			kind: 'invoice',
			state: 'issued',
			number: 'RE-2026-0200'
		});
		const pdf = await books.call(providerId, 'invoice', 'get-pdf', { documentId });
		expect(pdf.mime).toBe('application/pdf');
		// The same booking again: the invoice, not a second draft.
		expect(await books.call(providerId, 'invoice', 'create-draft', proposal)).toEqual({
			documentId,
			state: 'issued'
		});
		const { invoices } = await books.call(providerId, 'invoice', 'list-issued', {
			since: '2026-09-26'
		});
		const listed = invoices.find((/** @type {any} */ i) => i.documentId === documentId);
		expect(listed.total).toEqual({ value: '119.00', currency: 'EUR' });
		expect(listed.paid).toEqual({ value: '119.00', currency: 'EUR' });
		expect(listed.payments).toEqual([
			{
				paidOn: '2026-09-20',
				amount: { value: '119.00', currency: 'EUR' },
				reference: { system: 'belege', id: '01J00000000000000000000P01' }
			}
		]);
	});
});
