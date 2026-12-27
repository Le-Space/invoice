// Which relays the app uses: the configured ones, else the Le-Space relays on
// Aleph whose owner authorization is signed by one of our accounts, else the
// ones remembered from an earlier start. Made-up keys, hosts and peer ids; the
// registrations are signed for real, and @le-space/aleph-bootstrap checks them.
import { describe, expect, it } from 'vitest';
import { secp256k1 } from '@noble/curves/secp256k1.js';
import { generateKeyPair } from '@libp2p/crypto/keys';
import { peerIdFromPrivateKey } from '@libp2p/peer-id';
import {
	buildRelayBootstrapPostContent,
	createAlephRelayCache,
	memoryRelayCacheStorage,
	relayCacheKey,
	signRelayBootstrapAuthorization,
	signRelayBootstrapProof
} from '@le-space/aleph-bootstrap';
import { alephAddressOf, alephSign, toChecksumAddress } from '../aleph-signer.js';
import {
	ALEPH_RELAY_SCOPE,
	TRUSTED_RELAY_OWNERS,
	browserDialable,
	onePerRelay,
	relayAddrs
} from './net.js';

const PEER_A = '12D3KooWAaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const PEER_B = '12D3KooWBbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';

/** A relay of its own: a real Ed25519 peer id (the signatures cover it) and its address. */
async function relay() {
	const peerId = peerIdFromPrivateKey(await generateKeyPair('Ed25519')).toString();
	return {
		peerId,
		addr: `/dns4/made-up-relay-${peerId.slice(-6).toLowerCase()}.example.com/tcp/443/tls/ws/p2p/${peerId}`
	};
}

/** A key and its address, as the relay's owner or its publisher holds them. */
function account() {
	const key = secp256k1.utils.randomSecretKey();
	return { key, address: alephAddressOf(key) };
}

/** @param {Uint8Array} key */
const signer = (key) => async (/** @type {string} */ _address, /** @type {string} */ payload) =>
	alephSign(key, payload);

/**
 * An Aleph post as `/api/v0/posts.json` lists it: a relay registration that
 * `owner` authorized and the relay's publishing key signed.
 *
 * @param {{ key: Uint8Array, address: string }} owner
 * @param {{ peerId: string, addr: string }} at
 * @param {{ registrationId?: string, profile?: string }} [scope]
 */
async function registration(owner, at, scope = {}) {
	const publisher = account();
	const registrationId =
		scope.registrationId ?? `${ALEPH_RELAY_SCOPE.registrationId}:${'a'.repeat(64)}`;
	const profile = scope.profile ?? ALEPH_RELAY_SCOPE.profile;
	const base = { publisherAddress: publisher.address, peerId: at.peerId, registrationId, profile };
	// The relay's proof and the registration name the same moment, to the millisecond.
	const updatedAt = Math.floor(Date.now() / 1000) * 1000;
	const authorization = await signRelayBootstrapAuthorization({
		...base,
		ownerAddress: owner.address,
		signer: signer(owner.key)
	});
	const relayProof = await signRelayBootstrapProof({
		...base,
		multiaddrs: [at.addr],
		updatedAt,
		signer: signer(publisher.key)
	});
	// The whole post's content: its `content` is the registration.
	const built = buildRelayBootstrapPostContent({
		...base,
		sender: publisher.address,
		multiaddrs: [at.addr],
		ownerAddress: owner.address,
		authorization,
		relayProof,
		// `now` becomes the registration's updatedAt as it is, so milliseconds.
		now: updatedAt
	});
	return {
		hash: `post-${registrationId.slice(-8)}`,
		item_hash: `post-${registrationId.slice(-8)}`,
		address: built.address,
		ref: 'simple-todo-bootstrap',
		type: built.type,
		time: updatedAt / 1000,
		content: built.content
	};
}

/** Aleph answering with these posts. @param {any[]} posts */
const aleph = (posts) =>
	/** @type {typeof globalThis.fetch} */ (
		async () =>
			new Response(
				JSON.stringify({
					posts,
					pagination_page: 1,
					pagination_per_page: 20,
					pagination_total: posts.length
				}),
				{ status: 200, headers: { 'content-type': 'application/json' } }
			)
	);

const down = /** @type {typeof globalThis.fetch} */ (async () => Promise.reject(new Error('down')));

/** A cache that lives as long as the spec, told the owners as the app's is. @param {readonly string[]} owners */
const memoryCache = (owners) =>
	createAlephRelayCache({
		key: relayCacheKey(ALEPH_RELAY_SCOPE),
		storage: memoryRelayCacheStorage(),
		trustedOwnerAddresses: owners
	});

describe('the relays the app trusts', () => {
	it('are owned by the two Le-Space accounts, each written with a valid checksum', () => {
		// A mistyped owner would restrict nothing: the package skips it.
		expect(TRUSTED_RELAY_OWNERS).toHaveLength(2);
		for (const owner of TRUSTED_RELAY_OWNERS) {
			expect(owner).toMatch(/^0x[0-9a-fA-F]{40}$/);
			expect(toChecksumAddress(owner)).toBe(owner);
		}
	});

	it('are orbitdb-relays under the production name, on any instance', () => {
		expect(ALEPH_RELAY_SCOPE).toEqual({
			profile: 'orbitdb-relay',
			registrationId: 'relay:orbitdb-relay:orbitdb-relay'
		});
	});
});

describe('onePerRelay', () => {
	it('keeps one address a browser can dial per relay, IPv4 by name first', () => {
		expect(
			onePerRelay([
				`/ip4/10.0.0.1/tcp/9092/ws/p2p/${PEER_A}`,
				`/dns6/a.example.com/tcp/443/tls/ws/p2p/${PEER_A}`,
				`/dns4/a.example.com/tcp/443/tls/ws/p2p/${PEER_A}`,
				`/dns4/b.example.com/tcp/443/wss/p2p/${PEER_B}`,
				`/dns4/b.example.com/tcp/4002/ws/p2p/${PEER_B}`
			])
		).toEqual([
			`/dns4/a.example.com/tcp/443/tls/ws/p2p/${PEER_A}`,
			`/dns4/b.example.com/tcp/443/wss/p2p/${PEER_B}`
		]);
		expect(onePerRelay([])).toEqual([]);
	});

	it('takes only what a browser on an https page can dial', () => {
		expect(browserDialable(`/dns4/a.example.com/tcp/443/tls/ws/p2p/${PEER_A}`)).toBe(true);
		expect(browserDialable(`/dns4/a.example.com/tcp/443/wss/p2p/${PEER_A}`)).toBe(true);
		expect(browserDialable(`/dns4/a.example.com/tcp/4002/ws/p2p/${PEER_A}`)).toBe(false);
		expect(browserDialable(`/ip4/1.2.3.4/tcp/443/tls/ws/p2p/${PEER_A}`)).toBe(false);
		expect(browserDialable('/dns4/a.example.com/tcp/443/tls/ws')).toBe(false);
	});
});

describe('relayAddrs', () => {
	it('uses the configured relays first, as the browser specs do, without asking Aleph', async () => {
		const configured = `/ip4/127.0.0.1/tcp/4492/ws/p2p/${PEER_A}, /ip4/127.0.0.1/tcp/4493/ws/p2p/${PEER_B}`;
		let asked = false;
		const counting = /** @type {typeof globalThis.fetch} */ (
			async () => {
				asked = true;
				return new Response('{}');
			}
		);
		expect(await relayAddrs({ configured, fetch: counting })).toEqual([
			`/ip4/127.0.0.1/tcp/4492/ws/p2p/${PEER_A}`,
			`/ip4/127.0.0.1/tcp/4493/ws/p2p/${PEER_B}`
		]);
		expect(asked).toBe(false);
	});

	it('finds a relay whose owner authorization one of the trusted accounts signed', async () => {
		const owner = account();
		const at = await relay();
		const owners = [owner.address];
		const fetch = aleph([await registration(owner, at)]);
		expect(await relayAddrs({ configured: '', fetch, owners, cache: memoryCache(owners) })).toEqual(
			[at.addr]
		);
	});

	it('refuses a relay signed by any other owner, even when it names ours', async () => {
		const stranger = account();
		const at = await relay();
		const honest = await registration(stranger, at);
		const claiming = await registration(stranger, at);
		claiming.content.ownerAddress = TRUSTED_RELAY_OWNERS[1];
		// The control: trusted, the stranger's relay is found.
		const theirs = [stranger.address];
		expect(
			await relayAddrs({
				configured: '',
				fetch: aleph([honest]),
				owners: theirs,
				cache: memoryCache(theirs)
			})
		).toEqual([at.addr]);
		// Under our owners it is not, whatever its registration says.
		for (const post of [honest, claiming]) {
			expect(
				await relayAddrs({
					configured: '',
					fetch: aleph([post]),
					cache: memoryCache(TRUSTED_RELAY_OWNERS)
				})
			).toEqual([]);
		}
	});

	it('takes the production relay, not the throwaway relays of smoke and E2E runs or other kinds', async () => {
		const owner = account();
		const owners = [owner.address];
		const [production, e2e, other] = [await relay(), await relay(), await relay()];
		const fetch = aleph([
			await registration(owner, e2e, {
				registrationId: `relay:orbitdb-relay:orbitdb-relay-e2e-1:${'b'.repeat(64)}`
			}),
			await registration(owner, other, {
				registrationId: `relay:uc-go-peer:uc-go-peer:${'c'.repeat(64)}`,
				profile: 'uc-go-peer'
			}),
			await registration(owner, production)
		]);
		expect(await relayAddrs({ configured: '', fetch, owners, cache: memoryCache(owners) })).toEqual(
			[production.addr]
		);
	});

	it('uses the relays remembered from an earlier start when Aleph does not answer', async () => {
		const owner = account();
		const at = await relay();
		const owners = [owner.address];
		const cache = memoryCache(owners);
		const fetch = aleph([await registration(owner, at)]);
		expect(await relayAddrs({ configured: '', fetch, owners, cache })).toEqual([at.addr]);
		expect(await relayAddrs({ configured: '', fetch: down, owners, cache })).toEqual([at.addr]);
	});

	it('does not wait long for a slow Aleph when relays are remembered, longer when none are', async () => {
		const owner = account();
		const owners = [owner.address];
		const [before, now] = [await relay(), await relay()];
		const cache = memoryCache(owners);
		await relayAddrs({
			configured: '',
			fetch: aleph([await registration(owner, before)]),
			owners,
			cache
		});
		const answer = aleph([await registration(owner, now)]);
		/** @type {typeof globalThis.fetch} */
		const slow = async (...args) => {
			await new Promise((resolve) => setTimeout(resolve, 300));
			return answer(...args);
		};
		expect(await relayAddrs({ configured: '', fetch: slow, owners, cache, timeoutMs: 20 })).toEqual(
			[before.addr]
		);
		const empty = memoryCache(owners);
		expect(
			await relayAddrs({
				configured: '',
				fetch: slow,
				owners,
				cache: empty,
				timeoutMs: 20,
				coldTimeoutMs: 3000
			})
		).toEqual([now.addr]);
	});

	it('has no relay when neither Aleph nor this browser knows one', async () => {
		expect(
			await relayAddrs({ configured: '', fetch: down, cache: memoryCache(TRUSTED_RELAY_OWNERS) })
		).toEqual([]);
	});
});
