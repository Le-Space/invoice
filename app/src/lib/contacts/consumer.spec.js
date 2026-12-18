// This app as a consumer of `contacts`, between two real libp2p nodes
// (in-memory transport, Noise, Yamux, identify), against an address book as
// strict as deContact's (fake-address-book.spec-helpers.js): pairing bound to
// a passkey's DID, search, pick, fill the draft's customer, and what the
// person is told when the address book refuses or is gone.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLibp2p } from 'libp2p';
import { memory } from '@libp2p/memory';
import { noise } from '@chainsafe/libp2p-noise';
import { yamux } from '@chainsafe/libp2p-yamux';
import { identify, identifyPush } from '@libp2p/identify';
import { canonicalDidKey, createConsumer, encodeProviderLink } from '@le-space/ucep';
import { base58btc } from 'multiformats/bases/base58';
import { emptyDraft } from '@le-space/invoice/records';
import { REQUESTED_SCOPES, SCOPES, fillCustomer } from './cards.js';
import {
	BOOK_SETTING,
	GRANT_PREFIX,
	cardFromBook,
	createContactsConsumer,
	disconnectBook,
	invitationHash,
	pairBook,
	pairedBook,
	pairingInput,
	searchBook
} from './consumer.js';
import { passkeyDidSigner } from './did-proof.js';
import { fakeAddressBook } from './fake-address-book.spec-helpers.js';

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
		async list({ where = /** @type {any} */ (null), includeDeleted = false } = {}) {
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

/** @param {Uint8Array} bytes */
const base64url = (bytes) =>
	Buffer.from(bytes).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** An ECDSA signature r ‖ s as DER, the way an authenticator returns it. @param {Uint8Array} raw */
function toDer(raw) {
	/** @param {Uint8Array} n */
	const int = (n) => {
		let i = 0;
		while (i < n.length - 1 && n[i] === 0) i++;
		const v = n.slice(i);
		return v[0] & 0x80 ? [0x02, v.length + 1, 0, ...v] : [0x02, v.length, ...v];
	};
	const body = [...int(raw.slice(0, 32)), ...int(raw.slice(32))];
	return Uint8Array.from([0x30, body.length, ...body]);
}

/**
 * A passkey as the browser would answer for it: P-256, its DID a did:key,
 * assertions over the challenge it is given.
 */
async function fakePasskey() {
	const keys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
		'sign',
		'verify'
	]);
	const raw = new Uint8Array(await crypto.subtle.exportKey('raw', keys.publicKey));
	const compressed = Uint8Array.of(2 + (raw[64] & 1), ...raw.slice(1, 33));
	const did = `did:key:${base58btc.encode(Uint8Array.of(0x80, 0x24, ...compressed))}`;
	// how the webauthn-did provider spells the same key: the uncompressed point
	const providerDid = `did:key:${base58btc.encode(Uint8Array.of(0x80, 0x24, ...raw))}`;
	/** @type {any[]} */
	const asked = [];
	/** @param {any} options */
	const get = async (options) => {
		asked.push(options);
		const challenge = new Uint8Array(options.publicKey.challenge);
		const clientDataJSON = new TextEncoder().encode(
			JSON.stringify({
				type: 'webauthn.get',
				challenge: base64url(challenge),
				origin: 'https://rechnung.example'
			})
		);
		const authenticatorData = new Uint8Array(37);
		authenticatorData[32] = 0x05; // user present, user verified
		const clientHash = new Uint8Array(await crypto.subtle.digest('SHA-256', clientDataJSON));
		const signed = Uint8Array.from([...authenticatorData, ...clientHash]);
		const p1363 = new Uint8Array(
			await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, keys.privateKey, signed)
		);
		return {
			response: {
				signature: toDer(p1363).buffer,
				authenticatorData: authenticatorData.buffer,
				clientDataJSON: clientDataJSON.buffer
			}
		};
	};
	return { did, providerDid, credentialId: 'AAECAwQFBgc', get, asked };
}

/** @type {any} */ let bookNode;
/** @type {any} */ let appNode;
/** @type {ReturnType<typeof fakeAddressBook>} */ let book;
/** @type {any} */ let consumer;
/** @type {any} */ let grants;
/** @type {string} the DID the address book knows the app by, as createContactsConsumer gives it */
let boundDid;
/** @type {any} */ let signer;
/** @type {Awaited<ReturnType<typeof fakePasskey>>} */ let passkey;
const settings = /** @type {any} */ (memoryCollection());

/** The address book shows an invitation, for every scope it has. */
async function invitation() {
	const { uri } = await book.provider.createInvitation({
		scopes: [...Object.values(SCOPES), 'contacts:card:create'],
		addrs: bookNode.getMultiaddrs().map(String)
	});
	return uri;
}

/**
 * Pair as the app's click does: the passkey asked first, then the pairing,
 * the address book's human typing the code the app shows.
 *
 * @param {string} text
 * @param {{ scopes?: string[] }} [approval]
 */
async function pair(text, approval) {
	const input = pairingInput(text);
	if (input.mode === 'invitation') {
		signer.ahead(
			await invitationHash({
				invitation: input.invitation,
				consumerPeerId: appNode.peerId.toString(),
				did: boundDid
			})
		);
	}
	/** @type {Promise<any> | undefined} */
	let approved;
	const paired = await pairBook({
		consumer,
		settings,
		text,
		onCode: (code) => {
			approved = book.approveLatest(code, approval);
		},
		now: () => new Date('2026-12-18T10:00:00+01:00')
	});
	return { paired, request: await approved };
}

beforeAll(async () => {
	[bookNode, appNode] = await Promise.all([node('address-book'), node('invoice')]);
	book = fakeAddressBook({ libp2p: bookNode });
	await book.provider.start();
	passkey = await fakePasskey();
	signer = passkeyDidSigner({
		credentialId: passkey.credentialId,
		rpId: 'rechnung.example',
		get: passkey.get
	});
	({
		consumer,
		grants,
		did: boundDid
	} = createContactsConsumer({
		libp2p: appNode,
		settings,
		label: 'Le Space Rechnungen',
		// as the session does: the passkey's DID as the webauthn-did provider spells it
		did: passkey.providerDid,
		signDid: signer.signDid
	}));
	await consumer.start();
});

afterAll(async () => {
	await consumer?.stop();
	await book?.provider.stop();
	await Promise.all([bookNode?.stop(), appNode?.stop()]);
});

describe('pairing', () => {
	it('names the DID the address book knows the app by as did:key spells it: compressed', () => {
		// the webauthn-did provider spells the passkey's P-256 key with the uncompressed point
		expect(passkey.providerDid).not.toBe(passkey.did);
		expect(passkey.did).toMatch(/^did:key:zDn/);
		expect(boundDid).toBe(passkey.did);
		expect(canonicalDidKey(passkey.did)).toBe(passkey.did);
	});

	it('refuses a consumer that binds no DID, as deContact does', async () => {
		const stranger = createConsumer({ libp2p: appNode, label: 'Ohne DID' });
		await expect(
			stranger.pairWithInvitation(await invitation(), { scopes: [...REQUESTED_SCOPES] })
		).rejects.toMatchObject({
			code: 'DID_REQUIRED'
		});
	});

	it('is refused when another passkey signs than the DID names', async () => {
		const other = await fakePasskey();
		const wrong = passkeyDidSigner({
			credentialId: other.credentialId,
			rpId: 'rechnung.example',
			get: other.get
		});
		const impostor = createConsumer({
			libp2p: appNode,
			label: 'Le Space Rechnungen',
			did: passkey.providerDid,
			signDid: wrong.signDid
		});
		await expect(
			impostor.pairWithInvitation(await invitation(), { scopes: [...REQUESTED_SCOPES] })
		).rejects.toMatchObject({ code: 'DID_SIGNATURE_INVALID' });
	});

	it('pairs with an invitation, bound to the passkey’s DID, asking only to search and read', async () => {
		passkey.asked.length = 0;
		const { paired, request } = await pair(await invitation());
		// the person behind the app, as the address book's human sees it: the consumer was given
		// the provider's uncompressed spelling, the library bound the compressed one
		expect(request).toMatchObject({
			mode: 'invitation',
			label: 'Le Space Rechnungen',
			did: passkey.did
		});
		expect(request.scopes).toEqual([...REQUESTED_SCOPES]);
		// one passkey prompt, asked in the click, for the pairing's transcript
		expect(passkey.asked).toHaveLength(1);
		expect(passkey.asked[0].publicKey.rpId).toBe('rechnung.example');
		expect(paired).toEqual({
			peerId: bookNode.peerId.toString(),
			addrs: bookNode.getMultiaddrs().map(String),
			scopes: [...REQUESTED_SCOPES],
			pairedAt: '2026-12-18T09:00:00.000Z',
			name: 'Adressbuch'
		});
		expect(await pairedBook(settings)).toEqual(paired);
		const [grant] = await book.provider.grants();
		expect(grant).toMatchObject({ did: passkey.did, scopes: [...REQUESTED_SCOPES] });
		// the grant in the sealed settings, apart from the provider's own grants
		const kept = await settings.list({
			where: (/** @type {any} */ r) => r.key?.startsWith(GRANT_PREFIX)
		});
		expect(kept).toHaveLength(1);
		expect(kept[0].value.grantId).toBe(grant.grantId);
	});

	it('refuses a link that is not an address book’s', () => {
		expect(() =>
			pairingInput(
				'web+ucep:peer?v=1&peer=12D3KooWQYhTNQdmr3ArTeUHRYzFg94BKyTkoWBDWez9kSCVe2Xo&ext=invoice'
			)
		).toThrow(expect.objectContaining({ kind: 'not-contacts' }));
		expect(() => pairingInput('kein Link')).toThrow(
			expect.objectContaining({ kind: 'not-contacts' })
		);
	});
});

describe('search, pick, fill', () => {
	it('finds cards by the beginnings of words in name, organization or city', async () => {
		const paired = /** @type {any} */ (await pairedBook(settings));
		const found = await searchBook({ consumer, book: paired, query: 'muster' });
		expect(found).toEqual({
			cards: [
				{
					ref: 'k2v8d3f1q9',
					name: 'Erika Mustermann',
					organization: 'Beispiel GmbH',
					city: 'Musterstadt'
				},
				{ ref: 'p7c0x4m2n5', organization: 'Muster & Co. KG', city: 'Beispielhausen' }
			],
			more: false
		});
		// ignoring case and diacritics; a city counts
		expect(
			(await searchBook({ consumer, book: paired, query: 'MULL' })).cards.map((c) => c.ref)
		).toEqual(['f3j6w1z8b0']);
		expect(
			(await searchBook({ consumer, book: paired, query: 'paris' })).cards.map((c) => c.ref)
		).toEqual(['f3j6w1z8b0']);
		expect(await searchBook({ consumer, book: paired, query: 'niemand' })).toEqual({
			cards: [],
			more: false
		});
	});

	it('sends no query of one character', async () => {
		const paired = /** @type {any} */ (await pairedBook(settings));
		const before = book.calls.search;
		expect(await searchBook({ consumer, book: paired, query: ' m ' })).toEqual({
			cards: [],
			more: false
		});
		expect(book.calls.search).toBe(before);
	});

	it('takes the card picked and fills the draft’s customer, keeping its ref', async () => {
		const paired = /** @type {any} */ (await pairedBook(settings));
		const [match] = (await searchBook({ consumer, book: paired, query: 'erika' })).cards;
		const card = await cardFromBook({ consumer, book: paired, ref: match.ref });
		const draft = emptyDraft({ customer: { eInvoice: 'xrechnung' } });
		draft.customer = fillCustomer(draft.customer, card, { book: paired.peerId });
		expect(draft.customer).toEqual({
			number: '',
			name: 'Beispiel GmbH',
			address: 'Erika Mustermann\nMusterstraße 1\n12345 Musterstadt',
			vatId: 'DE000000000',
			email: 'rechnung@beispiel.example',
			buyerReference: 'PO-0000-01',
			postcode: '12345',
			city: 'Musterstadt',
			country: 'DE',
			eInvoice: 'xrechnung',
			contact: { book: paired.peerId, ref: 'k2v8d3f1q9' }
		});
	});

	it('says when a card is gone, and nothing more', async () => {
		const paired = /** @type {any} */ (await pairedBook(settings));
		await expect(cardFromBook({ consumer, book: paired, ref: 'gone0000' })).rejects.toMatchObject({
			name: 'ContactsProblem',
			kind: 'unknown-card'
		});
	});

	it('refuses an answer that breaks the extension’s limits', async () => {
		const liarNode = await node('liar');
		const liar = fakeAddressBook({
			libp2p: liarNode,
			answer: {
				search: () => ({
					cards: Array.from({ length: 11 }, (_, i) => ({ ref: `r${i}`, name: 'Erika' })),
					more: false
				}),
				get: (args) => ({
					ref: args.ref,
					name: 'Erika',
					addresses: [],
					emails: [],
					phones: [],
					extras: [],
					secret: 1
				})
			}
		});
		await liar.provider.start();
		const liarSettings = /** @type {any} */ (memoryCollection());
		const liarSigner = passkeyDidSigner({
			credentialId: passkey.credentialId,
			rpId: 'rechnung.example',
			get: passkey.get
		});
		const own = createContactsConsumer({
			libp2p: appNode,
			settings: liarSettings,
			label: 'Le Space Rechnungen',
			did: passkey.did,
			signDid: liarSigner.signDid
		});
		const { uri } = await liar.provider.createInvitation({
			scopes: [...REQUESTED_SCOPES],
			addrs: liarNode.getMultiaddrs().map(String)
		});
		/** @type {Promise<any> | undefined} */
		let approved;
		const paired = await pairBook({
			consumer: own.consumer,
			settings: liarSettings,
			text: uri,
			onCode: (code) => (approved = liar.approveLatest(code))
		});
		await approved;
		await expect(
			searchBook({ consumer: own.consumer, book: paired, query: 'erika' })
		).rejects.toMatchObject({
			kind: 'answer'
		});
		// a member the card does not list is left out, not an error
		expect(
			await cardFromBook({ consumer: own.consumer, book: paired, ref: 'r1' })
		).not.toHaveProperty('secret');
		await liar.provider.stop();
		await liarNode.stop();
	});

	it('tells the person to wait when the address book limits searches', async () => {
		const slowNode = await node('slow');
		const slow = fakeAddressBook({ libp2p: slowNode, perHour: { search: 1 } });
		await slow.provider.start();
		const slowSettings = /** @type {any} */ (memoryCollection());
		const own = createContactsConsumer({
			libp2p: appNode,
			settings: slowSettings,
			label: 'Le Space Rechnungen',
			did: passkey.did,
			signDid: passkeyDidSigner({
				credentialId: passkey.credentialId,
				rpId: 'rechnung.example',
				get: passkey.get
			}).signDid
		});
		const { uri } = await slow.provider.createInvitation({
			scopes: [...REQUESTED_SCOPES],
			addrs: slowNode.getMultiaddrs().map(String)
		});
		/** @type {Promise<any> | undefined} */
		let approved;
		const paired = await pairBook({
			consumer: own.consumer,
			settings: slowSettings,
			text: uri,
			onCode: (code) => (approved = slow.approveLatest(code))
		});
		await approved;
		await searchBook({ consumer: own.consumer, book: paired, query: 'erika' });
		const error = await searchBook({ consumer: own.consumer, book: paired, query: 'erika' }).catch(
			(e) => e
		);
		expect(error).toMatchObject({ kind: 'rate-limited' });
		expect(error.retryAfterMs).toBeGreaterThan(0);
		await slow.provider.stop();
		await slowNode.stop();
	});
});

describe('grants', () => {
	it('offers only what was granted, when the address book grants fewer scopes', async () => {
		// pairing again: the address book replaces the old grant
		const { paired } = await pair(await invitation(), { scopes: [SCOPES.search] });
		expect(paired.scopes).toEqual([SCOPES.search]);
		expect(await book.provider.grants()).toHaveLength(1);
		const before = book.calls.get;
		await expect(cardFromBook({ consumer, book: paired, ref: 'k2v8d3f1q9' })).rejects.toMatchObject(
			{
				kind: 'no-grant'
			}
		);
		expect(book.calls.get).toBe(before);
	});

	it('pairs in-band through the address book’s provider link', async () => {
		book.provider.openPairingWindow(60_000);
		const link = encodeProviderLink({
			peerId: bookNode.peerId.toString(),
			addrs: bookNode.getMultiaddrs().map(String),
			extensionIds: ['contacts']
		});
		const { paired, request } = await pair(link);
		expect(request).toMatchObject({ mode: 'in-band', did: passkey.did });
		expect(paired.scopes).toEqual([...REQUESTED_SCOPES]);
		expect((await searchBook({ consumer, book: paired, query: 'erika' })).cards).toHaveLength(1);
	});

	it('says so when the address book revoked the grant', async () => {
		const paired = /** @type {any} */ (await pairedBook(settings));
		const [grant] = await book.provider.grants();
		await book.provider.revoke(grant.grantId);
		await expect(searchBook({ consumer, book: paired, query: 'erika' })).rejects.toMatchObject({
			kind: 'revoked'
		});
	});

	it('disconnects: the address book and the app forget the grant', async () => {
		await pair(await invitation());
		expect(await book.provider.grants()).toHaveLength(1);
		await disconnectBook({ consumer, grants, settings });
		expect(await book.provider.grants()).toHaveLength(0);
		expect(await pairedBook(settings)).toBeNull();
		expect(await consumer.grants()).toHaveLength(0);
		const [record] = await settings.list({
			where: (/** @type {any} */ r) => r.key === BOOK_SETTING
		});
		expect(record.value).toBeNull();
	});
});

describe('when the address book is closed', () => {
	it('says it is offline, and disconnecting still forgets the grant here', async () => {
		const goneNode = await node('closed');
		const gone = fakeAddressBook({ libp2p: goneNode });
		await gone.provider.start();
		const goneSettings = /** @type {any} */ (memoryCollection());
		const own = createContactsConsumer({
			libp2p: appNode,
			settings: goneSettings,
			label: 'Le Space Rechnungen',
			did: passkey.did,
			signDid: passkeyDidSigner({
				credentialId: passkey.credentialId,
				rpId: 'rechnung.example',
				get: passkey.get
			}).signDid
		});
		const { uri } = await gone.provider.createInvitation({
			scopes: [...REQUESTED_SCOPES],
			addrs: goneNode.getMultiaddrs().map(String)
		});
		/** @type {Promise<any> | undefined} */
		let approved;
		const paired = await pairBook({
			consumer: own.consumer,
			settings: goneSettings,
			text: uri,
			onCode: (code) => (approved = gone.approveLatest(code))
		});
		await approved;
		await gone.provider.stop();
		await goneNode.stop();
		await expect(
			searchBook({ consumer: own.consumer, book: paired, query: 'erika' })
		).rejects.toMatchObject({
			kind: 'offline'
		});
		await disconnectBook({ consumer: own.consumer, grants: own.grants, settings: goneSettings });
		expect(await pairedBook(goneSettings)).toBeNull();
		expect(await own.consumer.grants()).toHaveLength(0);
	}, 30_000);
});
