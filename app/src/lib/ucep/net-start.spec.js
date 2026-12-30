// The UCEP node against what it met on the Le-Space relays: two relays that
// answer at about the same time, and an address book whose identify message
// is larger than libp2p reads by default. With one relay on this machine, as
// the browser specs start it, neither shows. Real libp2p nodes; made-up hosts.
import { afterEach, describe, expect, it } from 'vitest';
import { createLibp2p } from 'libp2p';
import { noise } from '@chainsafe/libp2p-noise';
import { yamux } from '@chainsafe/libp2p-yamux';
import { identify } from '@libp2p/identify';
import { memory } from '@libp2p/memory';
import { webSockets } from '@libp2p/websockets';
import { circuitRelayServer } from '@libp2p/circuit-relay-v2';
import { generateKeyPair } from '@libp2p/crypto/keys';
import { peerIdFromPrivateKey } from '@libp2p/peer-id';
import { multiaddr } from '@multiformats/multiaddr';
import {
	IDENTIFY_MAX_MESSAGE_SIZE,
	UcepStartTimeoutError,
	identifyServices,
	relayTransportOptions,
	startUcepNode
} from './net.js';

/** libp2p's default `identify({ maxMessageSize })`. */
const LIBP2P_DEFAULT = 8192;

/** @type {any[]} */
const nodes = [];
afterEach(async () => {
	await Promise.all(nodes.splice(0).map((node) => node.stop().catch(() => {})));
});

/** @template T @param {T} node @returns {T} */
const kept = (node) => (nodes.push(node), node);

const seed = () => crypto.getRandomValues(new Uint8Array(32));

/** A relay on this machine, over WebSocket as the app dials one. */
async function relay() {
	return kept(
		await createLibp2p({
			addresses: { listen: ['/ip4/127.0.0.1/tcp/0/ws'] },
			transports: [webSockets()],
			connectionEncrypters: [noise()],
			streamMuxers: [yamux()],
			services: { identify: identify(), relay: circuitRelayServer() }
		})
	);
}

describe('starting on more than one relay', () => {
	it('makes as many reservations at a time as there are relays', () => {
		expect(relayTransportOptions(['a', 'b'])).toEqual({ reservationConcurrency: 2 });
		expect(relayTransportOptions(['a', 'b', 'c'])).toEqual({ reservationConcurrency: 3 });
		expect(relayTransportOptions([])).toEqual({ reservationConcurrency: 1 });
	});

	it('starts when two relays answer at the same moment, with a reservation on each', async () => {
		// With libp2p's one reservation at a time this start never ends: the
		// second relay's reservation is dropped from the queue while it waits.
		const relays = (await Promise.all([relay(), relay()])).map((r) => String(r.getMultiaddrs()[0]));
		const node = kept(await startUcepNode({ seed: seed(), relays, timeoutMs: 10_000 }));
		const own = node.getMultiaddrs().map(String);
		for (const addr of relays) {
			expect(own).toContain(`${addr}/p2p-circuit/p2p/${node.peerId}`);
		}
	}, 15_000);

	it('gives up a start that does not end, and stops a node that comes up after all', async () => {
		/** @type {(node: any) => void} */
		let comeUp = () => {};
		const create = () => new Promise((resolve) => (comeUp = resolve));
		await expect(
			startUcepNode({ seed: seed(), relays: [], timeoutMs: 20, create })
		).rejects.toBeInstanceOf(UcepStartTimeoutError);
		let stopped = false;
		comeUp({ stop: async () => void (stopped = true) });
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(stopped).toBe(true);
	});

	it('passes on why a start failed', async () => {
		const create = async () => {
			throw new Error('no transport');
		};
		await expect(startUcepNode({ seed: seed(), relays: [], create })).rejects.toThrow(
			'no transport'
		);
	});
});

describe('identify', () => {
	it('reads a message larger than libp2p’s default, as an address book on two relays sends it', async () => {
		// Two relays, a dozen addresses each, each once more for WebRTC: 48, and
		// identify carries them twice (plain and in the signed peer record).
		const announce = [];
		for (let r = 0; r < 2; r++) {
			const relayId = peerIdFromPrivateKey(await generateKeyPair('Ed25519')).toString();
			for (let a = 0; a < 12; a++) {
				const through = `/dns4/made-up-relay-${r}-address-${a}.example.com/tcp/443/tls/ws/p2p/${relayId}/p2p-circuit`;
				announce.push(through, `${through}/webrtc`);
			}
		}
		const at = `/memory/address-book-${Math.random().toString(36).slice(2)}`;
		const book = kept(
			await createLibp2p({
				addresses: { listen: [at], announce },
				transports: [memory()],
				connectionEncrypters: [noise()],
				streamMuxers: [yamux()],
				services: { identify: identify() }
			})
		);
		const app = kept(
			await createLibp2p({
				transports: [memory()],
				connectionEncrypters: [noise()],
				streamMuxers: [yamux()],
				services: identifyServices()
			})
		);
		/** @type {Promise<any>} */
		const identified = new Promise((resolve) =>
			app.addEventListener('peer:identify', (/** @type {any} */ evt) => resolve(evt.detail))
		);
		await app.dial(multiaddr(at));
		const told = await identified;

		expect(told.peerId.toString()).toBe(book.peerId.toString());
		expect(told.listenAddrs).toHaveLength(48);
		// the premise: this message is one libp2p's default would have dropped
		const addressBytes = told.listenAddrs.reduce(
			(/** @type {number} */ sum, /** @type {any} */ addr) => sum + addr.bytes.length,
			0
		);
		expect(2 * addressBytes).toBeGreaterThan(LIBP2P_DEFAULT);
		expect(IDENTIFY_MAX_MESSAGE_SIZE).toBeGreaterThan(2 * addressBytes);
	});
});
