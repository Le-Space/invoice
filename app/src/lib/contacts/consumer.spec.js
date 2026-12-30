// This app as a consumer of `contacts`, between two real libp2p nodes
// (in-memory transport, Noise, Yamux, identify), against an address book as
// strict as deContact's (fake-address-book.spec-helpers.js): pairing bound to
// a passkey's DID, search, pick, fill the draft's customer, a form link for a
// new customer, the card of a customer typed in (`add`) and the queue it
// waits in, and what the person is told when the address book refuses or is
// gone.
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLibp2p } from 'libp2p';
import { memory } from '@libp2p/memory';
import { noise } from '@chainsafe/libp2p-noise';
import { yamux } from '@chainsafe/libp2p-yamux';
import { identify, identifyPush } from '@libp2p/identify';
import { UcepError, canonicalDidKey, createConsumer, encodeProviderLink } from '@le-space/ucep';
import { base58btc } from 'multiformats/bases/base58';
import { emptyDraft } from '@le-space/invoice/records';
import { REQUESTED_SCOPES, SCOPES, fillCustomer } from './cards.js';
import {
	BOOK_SETTING,
	ContactsProblem,
	GRANT_PREFIX,
	addToBook,
	askFormLink,
	cardFromBook,
	createContactsConsumer,
	disconnectBook,
	formLinkFromBook,
	invitationHash,
	newRequestId,
	pairBook,
	pairedBook,
	pairingInput,
	problemOf,
	searchBook
} from './consumer.js';
import { addArgsOf, cardOfTyped, newCardId } from './added-card.js';
import { forgetCard, linkSentCard, queueCard, sendWaiting, waitingCards } from './outbox.js';
import { OUTBOX_PREFIX } from './keys.js';
import { BILLING_TEMPLATE_CID } from './form-link.js';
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

/** This app's billing template, as the person downloads it and adds it to the address book. */
const templateFile = new Uint8Array(
	readFileSync(new URL('./billing-template.json', import.meta.url))
);
const DAY = 24 * 60 * 60_000;
/** @param {number} ms */
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/** The app's wait between `form-link` requests, short: it ignores how long it was asked to wait. */
const quickly = () => sleep(20);

/** The address book shows an invitation, for every scope it has. */
async function invitation() {
	const { uri } = await book.provider.createInvitation({
		scopes: [...Object.values(SCOPES)],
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
	// deContact's times for `form-link`, shorter
	book = fakeAddressBook({
		libp2p: bookNode,
		times: { fetchWait: 30, retryFetching: 50, retryAsking: 50 }
	});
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

	it('pairs with an invitation, bound to the passkey’s DID, asking only for what it uses', async () => {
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

	it('says that the address book was reached when it does not serve contacts, not that it is closed', async () => {
		// what the library throws when the peer's identify names no `contacts`
		// extension: it serves none, or its identify message never arrived
		const reached = {
			pairWithInvitation: async () => {
				throw new UcepError('UNKNOWN_EXTENSION');
			}
		};
		await expect(
			pairBook({ consumer: reached, settings, text: await invitation(), onCode: () => {} })
		).rejects.toMatchObject({ name: 'ContactsProblem', kind: 'not-serving' });
		// a call after pairing keeps it as `offline`: the card waits and goes again
		expect(problemOf(new UcepError('UNKNOWN_EXTENSION'))).toMatchObject({ kind: 'offline' });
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
				}),
				formLink: () => ({
					link: 'http://adressbuch.example/#/form/did:key:z6MkBeispiel?k=geheim',
					expiresAt: new Date(Date.now() + 14 * DAY).toISOString()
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
		// a form link that is no https URL; the problem does not repeat it
		const refused = await formLinkFromBook({
			consumer: own.consumer,
			book: paired,
			requestId: newRequestId()
		}).catch((error) => error);
		expect(refused).toMatchObject({ kind: 'answer' });
		expect(String(refused.message)).not.toContain('geheim');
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

describe('a new customer by link', () => {
	it('is not fetched from the app: the address book says so, and the person adds the file', async () => {
		const paired = /** @type {any} */ (await pairedBook(settings));
		expect(paired.scopes).toContain(SCOPES.formLink);
		// this app serves no block over Bitswap, so the address book cannot fetch the template
		await expect(
			askFormLink({ consumer, book: paired, label: 'Wolkenfabrik', wait: quickly })
		).rejects.toMatchObject({ kind: 'template-unreachable' });
		expect(book.calls.formLink.at(-1)).toMatchObject({
			template: BILLING_TEMPLATE_CID,
			label: 'Wolkenfabrik'
		});
		expect(book.links).toHaveLength(0);
		// the person adds the file the app offers, in the address book's settings
		expect(await book.addTemplateFile(templateFile)).toBe(BILLING_TEMPLATE_CID);
		const made = await askFormLink({
			consumer,
			book: paired,
			label: '  Wolkenfabrik Hosting GmbH\n',
			wait: quickly
		});
		expect(made.link).toMatch(/^https:\/\/adressbuch\.example\/#/);
		expect(Date.parse(made.expiresAt) - Date.now()).toBeGreaterThan(13 * DAY);
		expect(book.links.at(-1)).toMatchObject({
			link: made.link,
			cid: BILLING_TEMPLATE_CID,
			label: 'Wolkenfabrik Hosting GmbH',
			state: 'open'
		});
	});

	it('gets the same link for the same requestId, and another for another request', async () => {
		const paired = /** @type {any} */ (await pairedBook(settings));
		const before = book.links.length;
		const requestId = newRequestId();
		const first = await formLinkFromBook({ consumer, book: paired, requestId });
		const again = await formLinkFromBook({ consumer, book: paired, requestId });
		expect(again).toEqual(first);
		const other = await formLinkFromBook({ consumer, book: paired, requestId: newRequestId() });
		expect(other.link).not.toBe(first.link);
		expect(book.links).toHaveLength(before + 2);
	});

	it('finds the card the new customer filled in, by search, and fills the draft from it', async () => {
		const paired = /** @type {any} */ (await pairedBook(settings));
		const made = await askFormLink({
			consumer,
			book: paired,
			label: 'Wolkenfabrik',
			wait: quickly
		});
		const ref = book.fillForm(made.link, {
			name: 'Wolfgang Beispiel',
			organization: 'Wolkenfabrik Hosting GmbH',
			addresses: [
				{
					label: 'work',
					street: 'Musterstraße 1',
					postalCode: '12345',
					city: 'Musterstadt',
					country: 'DE'
				}
			],
			emails: [{ label: 'work', value: 'rechnung@wolkenfabrik.example' }],
			extras: [
				{ key: 'vat-id', label: 'USt-IdNr.', value: 'DE000000000' },
				{ key: 'buyer-reference', label: 'Käuferreferenz oder Leitweg-ID', value: 'PO-0000-02' }
			]
		});
		const found = await searchBook({ consumer, book: paired, query: 'wolken' });
		expect(found.cards).toEqual([
			{
				ref,
				name: 'Wolfgang Beispiel',
				organization: 'Wolkenfabrik Hosting GmbH',
				city: 'Musterstadt'
			}
		]);
		const card = await cardFromBook({ consumer, book: paired, ref });
		const customer = fillCustomer(emptyDraft().customer, card, { book: paired.peerId });
		expect(customer).toMatchObject({
			name: 'Wolkenfabrik Hosting GmbH',
			vatId: 'DE000000000',
			buyerReference: 'PO-0000-02',
			email: 'rechnung@wolkenfabrik.example',
			country: 'DE'
		});
	});

	it('waits while the address book fetches the template and asks its person, asking with a new requestId each time', async () => {
		const paired = /** @type {any} */ (await pairedBook(settings));
		book.removeTemplate(BILLING_TEMPLATE_CID);
		// another peer has the block, slower than the address book waits
		book.network.fetchTemplate = async () => {
			await sleep(80);
			return templateFile;
		};
		const firstCall = book.calls.formLink.length;
		/** @type {number[]} */
		const waits = [];
		const asked = askFormLink({
			consumer,
			book: paired,
			label: 'Wolkenfabrik',
			onPending: (ms) => waits.push(ms),
			wait: quickly
		});
		while (!book.question()) await sleep(10);
		book.answerQuestion(true);
		const made = await asked;
		expect(made.link).toMatch(/^https:/);
		expect(waits.length).toBeGreaterThanOrEqual(2);
		// the address book's 50 ms are raised to the app's floor of a second
		expect(waits.every((ms) => ms === 1000)).toBe(true);
		const ids = book.calls.formLink.slice(firstCall).map((call) => call.requestId);
		expect(new Set(ids).size).toBe(ids.length);
		expect(book.hasTemplate(BILLING_TEMPLATE_CID)).toBe(true);
	});

	it('gives up after a while when the address book keeps asking to wait', async () => {
		const paired = /** @type {any} */ (await pairedBook(settings));
		book.removeTemplate(BILLING_TEMPLATE_CID);
		/** @type {() => void} */
		let release = () => {};
		book.network.fetchTemplate = () =>
			new Promise((resolve) => (release = () => resolve(templateFile)));
		await expect(
			askFormLink({ consumer, book: paired, wait: quickly, patienceMs: 1500 })
		).rejects.toMatchObject({ kind: 'template-pending' });
		// the fetch ends later, and the person adds the template
		release();
		while (!book.question()) await sleep(10);
		book.answerQuestion(true);
	});

	it('stops when the person declines the template, and says so', async () => {
		const paired = /** @type {any} */ (await pairedBook(settings));
		book.removeTemplate(BILLING_TEMPLATE_CID);
		book.network.fetchTemplate = async () => templateFile;
		const asked = askFormLink({ consumer, book: paired, wait: quickly });
		while (!book.question()) await sleep(10);
		book.answerQuestion(false);
		await expect(asked).rejects.toMatchObject({ kind: 'template-declined' });
		// declined for this app until the person adds it in the address book's settings
		await book.addTemplateFile(templateFile);
		book.network.fetchTemplate = async () => {
			throw new Error('no peer has the block');
		};
		expect((await askFormLink({ consumer, book: paired, wait: quickly })).link).toMatch(/^https:/);
	});

	it('says when the address book holds as many open links for this app as it allows', async () => {
		const paired = /** @type {any} */ (await pairedBook(settings));
		const open = book.links.filter((it) => it.state === 'open').length;
		for (let i = open; i < 50; i++) {
			await formLinkFromBook({ consumer, book: paired, requestId: newRequestId() });
		}
		await expect(askFormLink({ consumer, book: paired, wait: quickly })).rejects.toMatchObject({
			kind: 'too-many-links'
		});
	});
});

/** The card a customer typed in the draft makes, checked as before it is queued. */
function typedCard(/** @type {import('./added-card.js').TypedCustomer} */ typed) {
	const checked = addArgsOf({
		id: 'checked',
		card: cardOfTyped(typed, { vatId: 'USt-IdNr.', buyerReference: 'Käuferreferenz' })
	});
	if (!checked.ok) throw new Error(`refused at ${checked.field}`);
	return checked.card;
}

const BEISPIELWERK = {
	givenName: 'Wolfgang',
	familyName: 'Beispiel',
	organization: 'Beispielwerk Nord GmbH',
	street: 'Musterstraße 1',
	postalCode: '12345',
	city: 'Musterstadt',
	country: 'DE',
	email: 'rechnung@beispielwerk.example',
	vatId: 'DE000000000',
	buyerReference: 'PO-0000-02'
};

describe('a new customer typed in', () => {
	it('is added as a card, marked with the app, and the search finds it', async () => {
		const paired = /** @type {any} */ (await pairedBook(settings));
		expect(paired.scopes).toContain(SCOPES.create);
		const id = newCardId();
		const ref = await addToBook({ consumer, book: paired, id, card: typedCard(BEISPIELWERK) });
		expect(ref).toMatch(/^[A-Za-z0-9_-]{1,64}$/);
		const [mark] = book.added().filter((it) => it.card.ref === ref);
		expect(mark).toMatchObject({ label: 'Le Space Rechnungen' });
		// the address book makes the name from its parts
		expect(mark.card.name).toBe('Wolfgang Beispiel');
		const found = await searchBook({ consumer, book: paired, query: 'beispielwerk' });
		expect(found.cards).toEqual([
			{
				ref,
				name: 'Wolfgang Beispiel',
				organization: 'Beispielwerk Nord GmbH',
				city: 'Musterstadt'
			}
		]);
		const card = await cardFromBook({ consumer, book: paired, ref });
		const customer = fillCustomer(emptyDraft().customer, card, { book: paired.peerId });
		expect(customer).toMatchObject({
			name: 'Beispielwerk Nord GmbH',
			vatId: 'DE000000000',
			buyerReference: 'PO-0000-02',
			email: 'rechnung@beispielwerk.example',
			contact: { book: paired.peerId, ref }
		});
	});

	it('is one card however often it is sent with its id, whatever the card holds then', async () => {
		const paired = /** @type {any} */ (await pairedBook(settings));
		const id = newCardId();
		const before = book.added().length;
		const first = await addToBook({
			consumer,
			book: paired,
			id,
			card: typedCard({ organization: 'Einmal GmbH' })
		});
		const again = await addToBook({
			consumer,
			book: paired,
			id,
			card: typedCard({ organization: 'Zweimal GmbH' })
		});
		expect(again).toBe(first);
		expect(book.added()).toHaveLength(before + 1);
		expect(book.calls.add.filter((it) => it.id === id)).toHaveLength(2);
	});

	it('is always a new card, also when the address book holds one with the same name', async () => {
		const paired = /** @type {any} */ (await pairedBook(settings));
		const ref = await addToBook({
			consumer,
			book: paired,
			id: newCardId(),
			card: typedCard({ organization: 'Muster & Co. KG', city: 'Beispielhausen' })
		});
		expect(ref).not.toBe('p7c0x4m2n5');
		const found = await searchBook({ consumer, book: paired, query: 'muster co' });
		expect(found.cards.map((it) => it.ref)).toEqual(expect.arrayContaining(['p7c0x4m2n5', ref]));
	});

	it('is refused at the member that breaks a rule, as the address book names it', async () => {
		const paired = /** @type {any} */ (await pairedBook(settings));
		const card = /** @type {any} */ ({
			organization: 'Beispiel GmbH',
			addresses: [],
			emails: [{ label: 'work', value: 'rechnung@' }],
			phones: [],
			extras: []
		});
		await expect(
			addToBook({ consumer, book: paired, id: newCardId(), card })
		).rejects.toMatchObject({ kind: 'card-invalid', field: '/card/emails/0/value' });
	});

	it('tells a pause the address book asks for, and a refused card, apart', () => {
		expect(
			problemOf(
				new UcepError('RATE_LIMITED', 'at most 100 an hour', {
					data: { reason: 'too-many-cards', retryAfterMs: 1234 }
				})
			)
		).toMatchObject({ kind: 'too-many-cards', retryAfterMs: 1234 });
		expect(
			problemOf(
				new UcepError('INVALID_ARGUMENTS', 'x', {
					data: { field: '/card/name', reason: 'card-invalid' }
				})
			)
		).toMatchObject({ kind: 'card-invalid', field: '/card/name' });
		expect(
			problemOf(new UcepError('INVALID_ARGUMENTS', 'x', { data: { field: '/id' } }))
		).toMatchObject({ kind: 'other' });
	});

	it('refuses an answer without a ref in the spec’s form', async () => {
		const liarNode = await node('liar-add');
		const liar = fakeAddressBook({ libp2p: liarNode, answer: { add: () => ({ ref: '../1' }) } });
		await liar.provider.start();
		const liarSettings = /** @type {any} */ (memoryCollection());
		const own = createContactsConsumer({
			libp2p: appNode,
			settings: liarSettings,
			label: 'Le Space Rechnungen',
			did: passkey.did,
			signDid: passkeyDidSigner({
				credentialId: passkey.credentialId,
				rpId: 'rechnung.example',
				get: passkey.get
			}).signDid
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
			addToBook({
				consumer: own.consumer,
				book: paired,
				id: newCardId(),
				card: typedCard({ organization: 'Beispiel GmbH' })
			})
		).rejects.toMatchObject({ kind: 'answer' });
		await liar.provider.stop();
		await liarNode.stop();
	}, 30_000);
});

describe('the queue of cards for the address book', () => {
	/** `send` as the session gives it: `add` with the card's own id. */
	const sendTo =
		(/** @type {any} */ paired) => (/** @type {import('./outbox.js').WaitingCard} */ waiting) =>
			addToBook({ consumer, book: paired, id: waiting.id, card: waiting.card });

	it('keeps the cards in the settings and sends them oldest first, each once', async () => {
		const paired = /** @type {any} */ (await pairedBook(settings));
		const queue = /** @type {any} */ (memoryCollection());
		let at = Date.parse('2026-12-18T10:00:00Z');
		const names = ['Erste GmbH', 'Zweite GmbH', 'Dritte GmbH'];
		// queued in this order, written in another: the order is the queue's
		for (const name of [names[2], names[0], names[1]]) {
			await queueCard(queue, {
				id: newCardId(),
				book: paired.peerId,
				card: typedCard({ organization: name }),
				now: () => at + names.indexOf(name) * 1000
			});
		}
		at += 10_000;
		expect((await waitingCards(queue)).map((it) => it.card.organization)).toEqual(names);
		const before = book.added().length;
		/** @type {string[]} */
		const sent = [];
		const result = await sendWaiting({
			settings: queue,
			book: paired.peerId,
			send: sendTo(paired),
			onSent: (waiting) => {
				sent.push(/** @type {string} */ (waiting.card.organization));
			}
		});
		expect(result).toEqual({ sent: 3 });
		expect(sent).toEqual(names);
		expect(
			book
				.added()
				.slice(before)
				.map((it) => it.card.organization)
		).toEqual(names);
		expect(await waitingCards(queue)).toEqual([]);
		// gone from the settings: emptied and marked deleted
		const kept = await queue.list({ includeDeleted: true });
		expect(kept).toHaveLength(3);
		for (const record of kept) {
			expect(record.key.startsWith(OUTBOX_PREFIX)).toBe(true);
			expect(record).toMatchObject({ value: null, deleted: true });
		}
		// nothing left to send
		expect(
			await sendWaiting({ settings: queue, book: paired.peerId, send: sendTo(paired) })
		).toEqual({ sent: 0 });
	});

	it('sends a card again with its id after a lost answer: one card', async () => {
		const paired = /** @type {any} */ (await pairedBook(settings));
		const queue = /** @type {any} */ (memoryCollection());
		const { id } = await queueCard(queue, {
			id: newCardId(),
			book: paired.peerId,
			card: typedCard({ organization: 'Verloren GmbH' })
		});
		const before = book.added().length;
		// the address book took the card, but its answer never came
		const lost = await sendWaiting({
			settings: queue,
			book: paired.peerId,
			send: async (waiting) => {
				await sendTo(paired)(waiting);
				throw new ContactsProblem('offline');
			}
		});
		expect(lost).toEqual({ sent: 0, stopped: 'offline' });
		const [waiting] = await waitingCards(queue);
		expect(waiting).toMatchObject({ id, state: 'waiting', problem: { kind: 'offline' } });
		/** @type {string[]} */
		const refs = [];
		await sendWaiting({
			settings: queue,
			book: paired.peerId,
			send: sendTo(paired),
			onSent: (_, ref) => {
				refs.push(ref);
			}
		});
		expect(book.added()).toHaveLength(before + 1);
		expect(refs).toEqual([book.added()[before].card.ref]);
		expect(await waitingCards(queue)).toEqual([]);
	});

	it('survives the address book being closed and the app reloaded, and goes on the next contact', async () => {
		const paired = /** @type {any} */ (await pairedBook(settings));
		const queue = /** @type {any} */ (memoryCollection());
		await queueCard(queue, {
			id: newCardId(),
			book: paired.peerId,
			card: typedCard({ organization: 'Später GmbH' }),
			invoice: '01JDRAFT0000000000000000000'
		});
		const before = book.added().length;
		await book.provider.stop();
		try {
			const closed = await sendWaiting({
				settings: queue,
				book: paired.peerId,
				send: sendTo(paired)
			});
			expect(closed).toEqual({ sent: 0, stopped: 'offline' });
		} finally {
			await book.provider.start();
		}
		// a reload: nothing in memory, the queue read back from the settings
		const [waiting] = await waitingCards(queue);
		expect(waiting).toMatchObject({
			state: 'waiting',
			invoice: '01JDRAFT0000000000000000000',
			problem: { kind: 'offline' }
		});
		expect(
			await sendWaiting({ settings: queue, book: paired.peerId, send: sendTo(paired) })
		).toEqual({ sent: 1 });
		expect(book.added()).toHaveLength(before + 1);
		expect(book.added()[before].card.organization).toBe('Später GmbH');
	});

	it('sets a card the address book refuses aside, says what was wrong, and goes on', async () => {
		const paired = /** @type {any} */ (await pairedBook(settings));
		const queue = /** @type {any} */ (memoryCollection());
		const bad = await queueCard(queue, {
			id: newCardId(),
			book: paired.peerId,
			// a card the app's own check would have stopped: as if the address book's rules were stricter
			card: /** @type {any} */ ({
				organization: 'Beispiel GmbH',
				addresses: [],
				emails: [{ label: 'work', value: 'rechnung@' }],
				phones: [],
				extras: []
			}),
			now: () => 1000
		});
		await queueCard(queue, {
			id: newCardId(),
			book: paired.peerId,
			card: typedCard({ organization: 'Danach GmbH' }),
			now: () => 2000
		});
		expect(
			await sendWaiting({ settings: queue, book: paired.peerId, send: sendTo(paired) })
		).toEqual({ sent: 1 });
		const [refused] = await waitingCards(queue);
		expect(refused).toMatchObject({
			id: bad.id,
			state: 'refused',
			problem: { kind: 'card-invalid', field: '/card/emails/0/value' }
		});
		// never sent again on its own
		const calls = book.calls.add.length;
		expect(
			await sendWaiting({ settings: queue, book: paired.peerId, send: sendTo(paired) })
		).toEqual({ sent: 0 });
		expect(book.calls.add).toHaveLength(calls);
		// the person discards it
		await forgetCard(queue, bad.id);
		expect(await waitingCards(queue)).toEqual([]);
	});

	it('waits as long as the address book asks, keeping the order', async () => {
		const queue = /** @type {any} */ (memoryCollection());
		let now = 1_000_000;
		for (const name of ['Erste GmbH', 'Zweite GmbH']) {
			await queueCard(queue, {
				id: newCardId(),
				book: 'peer',
				card: typedCard({ organization: name }),
				now: () => now++
			});
		}
		/** @type {string[]} */
		let tried = [];
		let full = true;
		const send = async (/** @type {any} */ waiting) => {
			tried.push(waiting.card.organization);
			if (full) {
				throw new ContactsProblem('too-many-cards', 'at most 100 an hour', {
					retryAfterMs: 60_000
				});
			}
			return `ref-${tried.length}`;
		};
		expect(await sendWaiting({ settings: queue, book: 'peer', send, now: () => now })).toEqual({
			sent: 0,
			stopped: 'too-many-cards',
			retryAt: now + 60_000
		});
		expect(tried).toEqual(['Erste GmbH']);
		const [first] = await waitingCards(queue);
		expect(first).toMatchObject({
			problem: { kind: 'too-many-cards' },
			retryAt: new Date(now + 60_000).toISOString()
		});
		// asked again too early: nothing is sent
		tried = [];
		full = false;
		now += 30_000;
		expect(
			await sendWaiting({ settings: queue, book: 'peer', send, now: () => now })
		).toMatchObject({
			sent: 0,
			stopped: 'rate-limited'
		});
		expect(tried).toEqual([]);
		now += 31_000;
		expect(await sendWaiting({ settings: queue, book: 'peer', send, now: () => now })).toEqual({
			sent: 2
		});
		expect(tried).toEqual(['Erste GmbH', 'Zweite GmbH']);
	});

	it('keeps the card when the grant does not allow it, and says so', async () => {
		const paired = /** @type {any} */ (await pairedBook(settings));
		const queue = /** @type {any} */ (memoryCollection());
		await queueCard(queue, {
			id: newCardId(),
			book: paired.peerId,
			card: typedCard({ organization: 'Beispiel GmbH' })
		});
		const narrower = { ...paired, scopes: [SCOPES.search, SCOPES.read] };
		const calls = book.calls.add.length;
		expect(
			await sendWaiting({ settings: queue, book: paired.peerId, send: sendTo(narrower) })
		).toEqual({ sent: 0, stopped: 'no-grant' });
		expect(book.calls.add).toHaveLength(calls);
		expect((await waitingCards(queue))[0]).toMatchObject({
			state: 'waiting',
			problem: { kind: 'no-grant' }
		});
	});

	it('sends only the cards of the address book asked', async () => {
		const queue = /** @type {any} */ (memoryCollection());
		await queueCard(queue, { id: 'a', book: 'other-book', card: typedCard({ organization: 'A' }) });
		const send = async () => {
			throw new Error('not this one');
		};
		expect(await sendWaiting({ settings: queue, book: 'peer', send })).toEqual({ sent: 0 });
		expect(await waitingCards(queue)).toHaveLength(1);
	});

	it('gives the ref to the draft the customer was typed in, never to an issued invoice', async () => {
		const invoices = /** @type {any} */ (memoryCollection());
		const draft = await invoices.put({
			id: '01JDRAFT0000000000000000001',
			state: 'draft',
			customer: { name: 'Beispiel GmbH', contactPending: 'card-1' }
		});
		const changed = await invoices.put({
			id: '01JDRAFT0000000000000000002',
			state: 'draft',
			customer: { name: 'Andere GmbH', contact: { book: 'peer', ref: 'old' } }
		});
		const issued = await invoices.put({
			id: '01JISSUED000000000000000003',
			state: 'issued',
			customer: { name: 'Beispiel GmbH', contactPending: 'card-3' }
		});
		/** @param {string} id @param {string} invoice */
		const waiting = (id, invoice) =>
			/** @type {import('./outbox.js').WaitingCard} */ ({
				id,
				book: 'peer',
				card: typedCard({ organization: 'Beispiel GmbH' }),
				invoice,
				queuedAt: '2026-12-18T10:00:00.000Z',
				state: 'waiting'
			});
		expect(await linkSentCard(invoices, waiting('card-1', draft.id), 'q4w9e2r7t1')).toBe(true);
		expect((await invoices.get(draft.id)).customer).toEqual({
			name: 'Beispiel GmbH',
			contact: { book: 'peer', ref: 'q4w9e2r7t1' }
		});
		// the person took another customer since: theirs stays
		expect(await linkSentCard(invoices, waiting('card-2', changed.id), 'x')).toBe(false);
		expect((await invoices.get(changed.id)).customer.contact.ref).toBe('old');
		// issued: never rewritten
		expect(await linkSentCard(invoices, waiting('card-3', issued.id), 'y')).toBe(false);
		expect((await invoices.get(issued.id)).customer).toEqual({
			name: 'Beispiel GmbH',
			contactPending: 'card-3'
		});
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
		// no form links either: nothing is asked
		const asked = book.calls.formLink.length;
		await expect(askFormLink({ consumer, book: paired, wait: quickly })).rejects.toMatchObject({
			kind: 'no-grant'
		});
		expect(book.calls.formLink).toHaveLength(asked);
		// no cards added either: nothing is sent
		const sent = book.calls.add.length;
		await expect(
			addToBook({ consumer, book: paired, id: newCardId(), card: typedCard({ familyName: 'X' }) })
		).rejects.toMatchObject({ kind: 'no-grant' });
		expect(book.calls.add).toHaveLength(sent);
	});

	it('pairs again for form links: the new grant replaces the old one', async () => {
		const { paired: old } = await pair(await invitation(), {
			scopes: [SCOPES.search, SCOPES.read]
		});
		expect(old.scopes).not.toContain(SCOPES.formLink);
		const [oldGrant] = await book.provider.grants();
		const { paired } = await pair(await invitation());
		expect(paired.scopes).toEqual([...REQUESTED_SCOPES]);
		const grantsNow = await book.provider.grants();
		expect(grantsNow).toHaveLength(1);
		expect(grantsNow[0].grantId).not.toBe(oldGrant.grantId);
		expect(
			(await formLinkFromBook({ consumer, book: paired, requestId: newRequestId() })).link
		).toMatch(/^https:/);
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
		// no answer came: asking again with the same requestId gets a link a lost answer carried
		await expect(
			askFormLink({ consumer: own.consumer, book: paired, requestId: 'asked-before-0001' })
		).rejects.toMatchObject({ kind: 'offline', requestId: 'asked-before-0001' });
		await disconnectBook({ consumer: own.consumer, grants: own.grants, settings: goneSettings });
		expect(await pairedBook(goneSettings)).toBeNull();
		expect(await own.consumer.grants()).toHaveLength(0);
	}, 30_000);
});
