// The libp2p node UCEP runs on (Le-Space/ucep-spec §5.1: browser and mobile
// over a relay).
//
// Apart from the node under Helia and OrbitDB (network.js), which talks to
// nobody: the books never leave this browser, only the commands a paired app
// sends and their answers do. This node dials the relay over a TLS WebSocket,
// takes a reservation there so another browser can reach it through the relay,
// and accepts WebRTC so the two can talk directly once they have met. Noise
// encrypts every connection end to end; the relay sees ciphertext.
//
// Pairing by QR code without any relay is the next step: the alpha module
// @le-space/libp2p-webrtc-qr (Le-Space/simple-todo uses it) exchanges the
// signed WebRTC signaling out of band as QR codes, so two devices in one room
// need no relay at all. Not wired in yet.
//
// Its key is derived from the passkey's PRF answer (database-keys.js,
// `derivePeerKeySeed`), so the peer id a paired app knows stays the same from
// one unlock to the next and on every device the passkey is synced to. It is
// never written anywhere.

import { createLibp2p } from 'libp2p';
import { noise } from '@chainsafe/libp2p-noise';
import { yamux } from '@chainsafe/libp2p-yamux';
import { identify, identifyPush } from '@libp2p/identify';
import { webSockets } from '@libp2p/websockets';
import { webRTC } from '@libp2p/webrtc';
import { circuitRelayTransport } from '@libp2p/circuit-relay-v2';
import { generateKeyPairFromSeed } from '@libp2p/crypto/keys';
import { FaultTolerance } from '@libp2p/interface';
import {
	createAlephRelayCache,
	discoverAlephBootstrapMultiaddrsCached,
	relayCacheKey
} from '@le-space/aleph-bootstrap';

/**
 * Where the relays come from: the Le-Space relays register their current
 * addresses on Aleph (Le-Space/relay-button, @le-space/aleph-bootstrap), as
 * POST messages in the shared channel `simple-todo` under the ref
 * `simple-todo-bootstrap`. Anybody can post there, so a registration counts
 * only when its owner authorization is signed by one of the accounts that run
 * the Le-Space relays, and the relay's own key vouches for it too — the
 * dual-key attestation @le-space/aleph-bootstrap checks, as Le-Space/pad and
 * deContact use it. A relay deployed again comes back with a new peer id, a
 * new `*.2n6.me` name and a new publishing key; its owner stays, so the app
 * finds it without a new build. (Until 0.4.0 the app trusted fixed publishing
 * keys, and lost every relay with the redeploys.)
 *
 * Trusting a relay is about metadata and availability, not about content:
 * every connection through it is encrypted end to end (Noise), and a relay
 * cannot pose as the app (Noise checks the peer id, the invitation names it).
 * A stranger's relay could still see who connects when, or refuse to relay.
 */
export const ALEPH_RELAY_SCOPE = Object.freeze({
	// The kind of relay the app can use.
	profile: 'orbitdb-relay',
	// A deployed relay registers as `relay:orbitdb-relay:orbitdb-relay:<instance>`;
	// the name finds it on whatever instance it runs, and keeps out the
	// throwaway relays smoke and E2E runs register in the same channel.
	registrationId: 'relay:orbitdb-relay:orbitdb-relay'
});

/**
 * The Aleph accounts that run Le Space's relays, as in Le-Space/pad and
 * Le-Space/simple-todo. A mistyped address would restrict nothing (the
 * package skips it), so net.spec.js checks each one's EIP-55 checksum.
 */
export const TRUSTED_RELAY_OWNERS = Object.freeze([
	// relay-button
	'0x28129bdDa64310221480d4eF903446b0cdFD4BEb',
	// orbitdb-relay
	'0x2bd014B41FEa490320187b5FAdf413dab88f7628'
]);

/**
 * A relay address a browser on an https page can dial: a TLS WebSocket by
 * name, with the relay's peer id.
 *
 * @param {string} addr
 */
export const browserDialable = (addr) =>
	/^\/dns[46]?\/[^/]+\/tcp\/\d+\/(tls\/ws|wss)\/p2p\/[1-9A-HJ-NP-Za-km-z]+$/.test(addr);

/**
 * One address per relay, of those a browser can dial, IPv4 by name first, in
 * the order the relays come. The node takes a reservation on each and an
 * invitation names this node through each, so a relay listed twice would
 * only double both.
 *
 * @param {readonly string[]} addrs
 * @returns {string[]}
 */
export function onePerRelay(addrs) {
	/** @type {Map<string, string[]>} */
	const byPeer = new Map();
	for (const addr of addrs.map(String).filter(browserDialable)) {
		const peer = addr.slice(addr.lastIndexOf('/p2p/') + '/p2p/'.length);
		byPeer.set(peer, [...(byPeer.get(peer) ?? []), addr]);
	}
	return [...byPeer.values()].map((list) => list.find((a) => a.startsWith('/dns4/')) ?? list[0]);
}

/**
 * A promise's value, or null when it fails or takes longer than `ms`.
 *
 * @template T
 * @param {Promise<T> | null | undefined} promise
 * @param {number} ms
 * @returns {Promise<T | null>}
 */
async function within(promise, ms) {
	if (!promise) return null;
	/** @type {ReturnType<typeof setTimeout> | undefined} */
	let timer;
	const late = new Promise((resolve) => {
		timer = setTimeout(() => resolve(null), ms);
	});
	try {
		return /** @type {T | null} */ (await Promise.race([promise.catch(() => null), late]));
	} finally {
		clearTimeout(timer);
	}
}

/**
 * The relays to use: the configured ones (VITE_RELAY_ADDRS, comma-separated;
 * the browser specs set it), else the Le-Space relays Aleph lists now, else
 * those it listed on an earlier start — remembered in this browser as the
 * signed records, checked again on every load and dropped after a day — else
 * none, and the app is not reachable until the next unlock.
 *
 * Aleph is asked on every start (api.aleph.im, then api2 and api3 when it does
 * not answer). The start waits for its answer up to `timeoutMs` when relays are
 * remembered, else up to `coldTimeoutMs`: then there is nothing else to use.
 *
 * @param {{
 *   configured?: string,
 *   fetch?: typeof fetch,
 *   owners?: readonly string[],
 *   cache?: import('@le-space/aleph-bootstrap').AlephRelayCache,
 *   timeoutMs?: number,
 *   coldTimeoutMs?: number
 * }} [options] `fetch`, `owners` and `cache` for the specs
 * @returns {Promise<string[]>}
 */
export async function relayAddrs({
	configured = import.meta.env?.VITE_RELAY_ADDRS,
	fetch: fetchImpl,
	owners = TRUSTED_RELAY_OWNERS,
	cache,
	timeoutMs = 8000,
	coldTimeoutMs = 30000
} = {}) {
	const list = String(configured ?? '')
		.split(',')
		.map((addr) => addr.trim())
		.filter(Boolean);
	if (list.length > 0) return list;
	try {
		const found = await discoverAlephBootstrapMultiaddrsCached({
			...ALEPH_RELAY_SCOPE,
			trustedOwnerAddresses: owners,
			browserDialableOnly: true,
			refresh: 'always',
			...(fetchImpl ? { fetch: fetchImpl } : {}),
			// The cache is told the owners too: what it remembered is checked
			// again on every load. Its key names the scope.
			cache:
				cache ??
				createAlephRelayCache({
					key: relayCacheKey(ALEPH_RELAY_SCOPE),
					trustedOwnerAddresses: owners
				})
		});
		const remembered = onePerRelay(found.addrs);
		const wait = remembered.length > 0 ? timeoutMs : coldTimeoutMs;
		const fresh = onePerRelay((await within(found.refreshed, wait))?.addrs ?? []);
		return fresh.length > 0 ? fresh : remembered;
	} catch {
		// Neither Aleph nor this browser's memory has a relay.
		return [];
	}
}

/**
 * The addresses an invitation carries: this node through each of its relays
 * (and WebRTC through them), not the dozens of private addresses a relay also
 * reports, which make the QR code dense and help nobody outside its network.
 *
 * @param {any} node
 * @param {string[]} relays
 */
export function invitationAddrs(node, relays) {
	const self = node.peerId.toString();
	const wanted = new Set(
		relays.flatMap((relay) => [
			`${relay}/p2p-circuit/p2p/${self}`,
			`${relay}/p2p-circuit/webrtc/p2p/${self}`
		])
	);
	return node
		.getMultiaddrs()
		.map(String)
		.filter((/** @type {string} */ addr) => wanted.has(addr));
}

/** A relay on this machine, as the browser specs start one. @param {string} addr */
export const isLocal = (addr) => /\/(ip4\/127\.|ip6\/::1\/|dns4\/localhost\/)/.test(addr);

/**
 * How many reservations the relay transport makes at a time: as many as there
 * are relays, so that none waits behind another.
 *
 * libp2p's default is one at a time, and @libp2p/circuit-relay-v2 (4.2.19)
 * empties the queue each time a reservation is done on a node that looks for
 * no further relays – ours. A second relay's reservation that waits in the
 * queue at that moment is dropped and never settles: `listen` on that relay
 * does not return, and the node never finishes starting ("Verbindung wird
 * aufgebaut …" for ever, with two relays that answer at about the same time).
 * A refresh waiting behind another one is lost the same way; the reservation
 * then runs out at the relay while this node still names it.
 *
 * @param {readonly string[]} relays
 * @returns {import('@libp2p/circuit-relay-v2').CircuitRelayTransportInit}
 */
export function relayTransportOptions(relays) {
	return { reservationConcurrency: Math.max(relays.length, 1) };
}

/**
 * How large an identify message this node reads. libp2p's default is 8 KiB,
 * and a larger message is dropped whole: the peer is connected, yet nothing is
 * known about what it serves, and since UCEP finds extensions through identify
 * only, pairing ends in UNKNOWN_EXTENSION. An address book on two relays is
 * above 8 KiB without doing anything unusual: each relay lends it a dozen
 * addresses, each of them once more for WebRTC, and identify carries the list
 * twice, plain and in the signed peer record – 48 addresses, about 10 KiB. A
 * provider on one test relay stays far below, so no spec with one relay shows
 * it.
 */
export const IDENTIFY_MAX_MESSAGE_SIZE = 65_536;

/**
 * identify, and identify-push: a consumer already connected learns at once
 * that the extension is served (UCEP finds extensions through identify only).
 * Both read what the other side sends with the same limit.
 */
export function identifyServices() {
	return {
		identify: identify({ maxMessageSize: IDENTIFY_MAX_MESSAGE_SIZE }),
		identifyPush: identifyPush({ maxMessageSize: IDENTIFY_MAX_MESSAGE_SIZE })
	};
}

/**
 * @param {{ privateKey: any, relays: string[] }} params
 * @returns {import('libp2p').Libp2pOptions<any>}
 */
export function ucepLibp2pConfig({ privateKey, relays }) {
	return {
		privateKey,
		addresses: {
			// A reservation on each relay, and WebRTC for the direct connection
			// the relay helps to set up.
			listen: [...relays.map((relay) => `${relay}/p2p-circuit`), '/webrtc']
		},
		transports: [webSockets(), webRTC(), circuitRelayTransport(relayTransportOptions(relays))],
		// A relay that is down must not keep the node from starting on the others.
		transportManager: { faultTolerance: FaultTolerance.NO_FATAL },
		connectionEncrypters: [noise()],
		streamMuxers: [yamux()],
		connectionManager: {
			// Every connection a paired app opens through the relay comes from
			// the relay's address. @le-space/ucep from 0.2.0-draft.1 reuses its
			// relayed connection, which keeps it far below libp2p's default of
			// five a second; the margin is for consumers on 0.2.0-draft.0, which
			// opened one per call and were refused from the sixth.
			inboundConnectionThreshold: 100
		},
		// A browser does not dial private addresses by default; the specs'
		// relay is on 127.0.0.1.
		...(relays.some(isLocal) ? { connectionGater: { denyDialMultiaddr: () => false } } : {}),
		services: identifyServices()
	};
}

/**
 * How long the node may take to start. A relay that is down costs the few
 * seconds libp2p waits for it, on all relays at once; far beyond that the
 * start is stuck, and the person is told so and can try again.
 */
export const START_TIMEOUT_MS = 30_000;

/** The node did not finish starting within the time it is given. */
export class UcepStartTimeoutError extends Error {
	constructor() {
		super('The UCEP node did not start in time');
		this.name = 'UcepStartTimeoutError';
	}
}

/**
 * Start the node on the key derived from the passkey.
 *
 * A start that never ends would leave the app at "Verbindung wird aufgebaut …"
 * with nothing to do but reload, so it gets `timeoutMs`. libp2p cannot stop a
 * node that is still starting; one that comes up after all is stopped then, so
 * that it does not stay connected under this app's peer id.
 *
 * @param {{
 *   seed: Uint8Array,
 *   relays: string[],
 *   timeoutMs?: number,
 *   create?: (config: import('libp2p').Libp2pOptions<any>) => Promise<any>
 * }} params `relays` from `relayAddrs`; `timeoutMs` and `create` for the specs
 */
export async function startUcepNode({
	seed,
	relays,
	timeoutMs = START_TIMEOUT_MS,
	create = createLibp2p
}) {
	const privateKey = await generateKeyPairFromSeed('Ed25519', seed);
	const starting = create(ucepLibp2pConfig({ privateKey, relays }));
	/** @type {ReturnType<typeof setTimeout> | undefined} */
	let timer;
	const late = new Promise((_, reject) => {
		timer = setTimeout(() => reject(new UcepStartTimeoutError()), timeoutMs);
	});
	try {
		return await Promise.race([starting, late]);
	} catch (error) {
		starting.then((node) => node.stop()).catch(() => {});
		throw error;
	} finally {
		clearTimeout(timer);
	}
}

/**
 * Whether another browser can reach this node: a relay holds a reservation
 * for it, which shows as an address of its own through that relay. Merely
 * being connected to the relay is not enough — a dial before the reservation
 * is refused.
 *
 * @param {any} node
 */
export function reachable(node) {
	return node
		.getMultiaddrs()
		.some((/** @type {any} */ addr) => addr.toString().includes('/p2p-circuit/'));
}
