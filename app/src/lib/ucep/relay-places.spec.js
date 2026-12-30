// The UCEP node after it lost a relay: libp2p drops the place with the
// relay's connection and never asks for it again, so relay-places.js does.
// First against real libp2p nodes and relays on this machine, then the waits
// between two tries against a node that only counts. Made-up hosts.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createLibp2p } from 'libp2p';
import { noise } from '@chainsafe/libp2p-noise';
import { yamux } from '@chainsafe/libp2p-yamux';
import { identify } from '@libp2p/identify';
import { webSockets } from '@libp2p/websockets';
import { circuitRelayServer, circuitRelayTransport } from '@libp2p/circuit-relay-v2';
import { generateKeyPair } from '@libp2p/crypto/keys';
import { multiaddr } from '@multiformats/multiaddr';
import { startUcepNode } from './net.js';
import { keepRelayPlaces, relaysWithoutPlace } from './relay-places.js';

/** @type {any[]} */
const nodes = [];
/** @type {{ stop: () => void }[]} */
const keepers = [];
afterEach(async () => {
	vi.useRealTimers();
	for (const keeper of keepers.splice(0)) keeper.stop();
	await Promise.all(nodes.splice(0).map((node) => node.stop().catch(() => {})));
});

/** @template T @param {T} node @returns {T} */
const kept = (node) => (nodes.push(node), node);

/** @param {ReturnType<typeof keepRelayPlaces>} keeper */
const keptKeeper = (keeper) => (keepers.push(keeper), keeper);

const seed = () => crypto.getRandomValues(new Uint8Array(32));

/**
 * A relay on this machine, over WebSocket as the app dials one. With the key
 * and the port of one that was stopped it is that relay again, restarted.
 *
 * @param {any} [privateKey]
 * @param {number} [port]
 */
async function relay(privateKey, port = 0) {
	return kept(
		await createLibp2p({
			...(privateKey ? { privateKey } : {}),
			addresses: { listen: [`/ip4/127.0.0.1/tcp/${port}/ws`] },
			transports: [webSockets()],
			connectionEncrypters: [noise()],
			streamMuxers: [yamux()],
			services: { identify: identify(), relay: circuitRelayServer() }
		})
	);
}

/** @param {any} node */
const addrOf = (node) => String(node.getMultiaddrs()[0]);

/** @param {string} addr */
const portOf = (addr) => Number(addr.split('/tcp/')[1].split('/')[0]);

/** @param {any} node */
const ownAddrs = (node) => node.getMultiaddrs().map(String).sort();

/**
 * @param {any} node
 * @param {string[]} relays
 * @param {string[]} without the relays expected to hold no place
 */
const placesSettle = (node, relays, without) =>
	vi.waitFor(() => expect(relaysWithoutPlace(relays, node.getMultiaddrs())).toEqual(without), {
		timeout: 8_000,
		interval: 25
	});

/**
 * The relays without a place at the moment a connection of the node closed:
 * libp2p drops the place before it tells of the closed connection.
 *
 * @param {any} node
 * @param {string[]} relays
 * @returns {Promise<string[]>}
 */
function nextLoss(node, relays) {
	return new Promise((resolve) => {
		const closed = () => {
			const without = relaysWithoutPlace(relays, node.getMultiaddrs());
			if (!without.length) return;
			node.removeEventListener('connection:close', closed);
			resolve(without);
		};
		node.addEventListener('connection:close', closed);
	});
}

describe('which relays hold no place', () => {
	const one = '/dns4/made-up-relay-one.example.com/tcp/443/tls/ws/p2p/12D3KooWRelayOne';
	const two = '/dns4/made-up-relay-two.example.com/tcp/443/tls/ws/p2p/12D3KooWRelayTwo';

	it('names every relay the node has no address through', () => {
		expect(relaysWithoutPlace([one, two], [])).toEqual([one, two]);
		expect(relaysWithoutPlace([one, two], [`${one}/p2p-circuit/p2p/12D3KooWSelf`])).toEqual([two]);
		expect(
			relaysWithoutPlace(
				[one, two],
				[`${one}/p2p-circuit/p2p/12D3KooWSelf`, `${two}/p2p-circuit/p2p/12D3KooWSelf`]
			)
		).toEqual([]);
	});

	it('knows a relay by its id, whatever address the place came back under', () => {
		// a relay names all its addresses in a reservation, not only the one dialled
		const other = '/ip4/203.0.113.7/tcp/4001/ws/p2p/12D3KooWRelayOne/p2p-circuit/p2p/12D3KooWSelf';
		expect(relaysWithoutPlace([one, two], [other])).toEqual([two]);
	});

	it('does not take a WebRTC address through one relay for a place at the other', () => {
		const viaOne = `${one}/p2p-circuit/webrtc/p2p/12D3KooWSelf`;
		expect(relaysWithoutPlace([one, two], [viaOne])).toEqual([two]);
	});

	it('counts a relay named twice once', () => {
		expect(relaysWithoutPlace([one, one], [])).toEqual([one]);
	});
});

describe('a place that was lost, with real relays', () => {
	it('is asked for again after the relay hung up, and the node is reached through it again', async () => {
		const [a, b] = await Promise.all([relay(), relay()]);
		const relays = [a, b].map(addrOf);
		const node = kept(await startUcepNode({ seed: seed(), relays, timeoutMs: 10_000 }));
		const before = ownAddrs(node);
		keptKeeper(keepRelayPlaces(node, relays, { firstMs: 50 }));

		const loss = nextLoss(node, relays);
		await a.hangUp(node.peerId);
		expect(await loss).toEqual([relays[0]]);
		await placesSettle(node, relays, []);
		// the same addresses as before, none of them twice
		expect(ownAddrs(node)).toEqual(before);

		const caller = kept(
			await createLibp2p({
				transports: [webSockets(), circuitRelayTransport()],
				connectionEncrypters: [noise()],
				streamMuxers: [yamux()],
				services: { identify: identify() }
			})
		);
		const connection = await caller.dial(multiaddr(`${relays[0]}/p2p-circuit/p2p/${node.peerId}`));
		expect(String(connection.remotePeer)).toBe(String(node.peerId));
	}, 20_000);

	it('is asked for again each time, not only the first', async () => {
		const [a, b] = await Promise.all([relay(), relay()]);
		const relays = [a, b].map(addrOf);
		const node = kept(await startUcepNode({ seed: seed(), relays, timeoutMs: 10_000 }));
		const before = ownAddrs(node);
		keptKeeper(keepRelayPlaces(node, relays, { firstMs: 50 }));

		for (const hungUp of [a, b, a]) {
			const loss = nextLoss(node, relays);
			await hungUp.hangUp(node.peerId);
			expect(await loss).toEqual([addrOf(hungUp)]);
			await placesSettle(node, relays, []);
		}
		expect(ownAddrs(node)).toEqual(before);
	}, 30_000);

	it('is taken at a relay that was not there at the start, once it is', async () => {
		const key = await generateKeyPair('Ed25519');
		const [a, late] = await Promise.all([relay(), relay(key)]);
		const relays = [a, late].map(addrOf);
		await late.stop();
		const node = kept(await startUcepNode({ seed: seed(), relays, timeoutMs: 10_000 }));
		expect(relaysWithoutPlace(relays, node.getMultiaddrs())).toEqual([relays[1]]);
		keptKeeper(keepRelayPlaces(node, relays, { firstMs: 50, maxMs: 200 }));

		await relay(key, portOf(relays[1]));
		await placesSettle(node, relays, []);
	}, 20_000);

	it('comes back at both relays when both were gone', async () => {
		const keys = [await generateKeyPair('Ed25519'), await generateKeyPair('Ed25519')];
		const [a, b] = await Promise.all(keys.map((key) => relay(key)));
		const relays = [a, b].map(addrOf);
		const node = kept(await startUcepNode({ seed: seed(), relays, timeoutMs: 10_000 }));
		const before = ownAddrs(node);
		keptKeeper(keepRelayPlaces(node, relays, { firstMs: 50, maxMs: 200 }));

		await Promise.all([a.stop(), b.stop()]);
		await placesSettle(node, relays, relays);
		await Promise.all(keys.map((key, at) => relay(key, portOf(relays[at]))));
		await placesSettle(node, relays, []);
		expect(ownAddrs(node)).toEqual(before);
	}, 20_000);
});

describe('the waits between two tries', () => {
	const one = '/dns4/made-up-relay-one.example.com/tcp/443/tls/ws/p2p/12D3KooWRelayOne';
	const two = '/dns4/made-up-relay-two.example.com/tcp/443/tls/ws/p2p/12D3KooWRelayTwo';

	/**
	 * A node that only counts: which relay was called when, and which was
	 * asked for a place. A relay in `there` answers and gives one.
	 *
	 * @param {string[]} [there]
	 */
	function countingNode(there = []) {
		const started = Date.now();
		/** @type {string[]} */
		const own = [];
		/** @type {Map<string, Set<() => void>>} */
		const listeners = new Map();
		const state = {
			there: new Set(there),
			/** @type {{ relay: string, at: number }[]} */
			calls: [],
			/** @type {string[]} */
			asked: [],
			own,
			listeners,
			/** @param {string} relay */
			lose(relay) {
				own.splice(0, own.length, ...own.filter((a) => !a.startsWith(relay)));
				for (const tell of listeners.get('self:peer:update') ?? []) tell();
			}
		};
		const node = {
			getMultiaddrs: () => own,
			/** @param {any} addr */
			dial: async (addr) => {
				state.calls.push({ relay: String(addr), at: Date.now() - started });
				if (!state.there.has(String(addr))) throw new Error('away');
			},
			components: {
				transportManager: {
					/** @param {any[]} addrs */
					listen: async (addrs) => {
						for (const addr of addrs.map(String)) {
							state.asked.push(addr);
							own.push(`${addr}/p2p/12D3KooWSelf`);
						}
					}
				}
			},
			/** @param {string} name @param {() => void} tell */
			addEventListener: (name, tell) =>
				listeners.set(name, (listeners.get(name) ?? new Set()).add(tell)),
			/** @param {string} name @param {() => void} tell */
			removeEventListener: (name, tell) => listeners.get(name)?.delete(tell)
		};
		return { node, state };
	}

	it('grow after every try that brought no place, up to the longest', async () => {
		vi.useFakeTimers();
		const { node, state } = countingNode();
		keptKeeper(keepRelayPlaces(node, [one], { firstMs: 1_000, maxMs: 8_000 }));
		await vi.advanceTimersByTimeAsync(40_000);
		// after 1 s, then 2, 4, 8, and 8 again and again
		expect(state.calls.map((call) => call.at)).toEqual([
			1_000, 3_000, 7_000, 15_000, 23_000, 31_000, 39_000
		]);
	});

	it('do not let one relay wait for the other', async () => {
		vi.useFakeTimers();
		const { node, state } = countingNode([two]);
		keptKeeper(keepRelayPlaces(node, [one, two], { firstMs: 1_000, maxMs: 8_000 }));
		await vi.advanceTimersByTimeAsync(3_500);
		expect(state.calls).toEqual([
			{ relay: one, at: 1_000 },
			{ relay: two, at: 1_000 },
			{ relay: one, at: 3_000 }
		]);
		expect(state.asked).toEqual([`${two}/p2p-circuit`]);
	});

	it('asks a relay for a place only once it answered the call', async () => {
		vi.useFakeTimers();
		const { node, state } = countingNode();
		keptKeeper(keepRelayPlaces(node, [one], { firstMs: 1_000, maxMs: 8_000 }));
		await vi.advanceTimersByTimeAsync(8_000);
		expect(state.calls.length).toBe(3);
		// every listen leaves a listener behind in libp2p: none for a relay that is away
		expect(state.asked).toEqual([]);

		state.there.add(one);
		await vi.advanceTimersByTimeAsync(8_000);
		expect(state.asked).toEqual([`${one}/p2p-circuit`]);
		// it holds its place now: no further call
		const calls = state.calls.length;
		await vi.advanceTimersByTimeAsync(60_000);
		expect(state.calls.length).toBe(calls);
	});

	it('start short again once the place was held', async () => {
		vi.useFakeTimers();
		const { node, state } = countingNode();
		keptKeeper(keepRelayPlaces(node, [one], { firstMs: 1_000, maxMs: 8_000 }));
		await vi.advanceTimersByTimeAsync(7_000); // tried after 1, 3 and 7 s; the next wait is 8 s
		state.there.add(one);
		await vi.advanceTimersByTimeAsync(8_000); // held from 15 s on
		expect(state.asked.length).toBe(1);

		state.there.delete(one);
		state.lose(one);
		await vi.advanceTimersByTimeAsync(1_000);
		expect(state.calls.at(-1)).toEqual({ relay: one, at: 16_000 });
	});

	it('are cut short when the network is back', async () => {
		vi.useFakeTimers();
		const { node, state } = countingNode();
		const keeper = keptKeeper(keepRelayPlaces(node, [one], { firstMs: 1_000, maxMs: 60_000 }));
		await vi.advanceTimersByTimeAsync(7_500); // tried after 1, 3 and 7 s; the next try would be at 15 s
		expect(state.calls.length).toBe(3);

		state.there.add(one);
		keeper.retryNow();
		await vi.advanceTimersByTimeAsync(0);
		expect(state.calls.at(-1)).toEqual({ relay: one, at: 7_500 });
		expect(state.asked).toEqual([`${one}/p2p-circuit`]);
	});

	it('end when the keeper is stopped', async () => {
		vi.useFakeTimers();
		const { node, state } = countingNode();
		const keeper = keptKeeper(keepRelayPlaces(node, [one], { firstMs: 1_000, maxMs: 8_000 }));
		await vi.advanceTimersByTimeAsync(1_500);
		expect(state.calls.length).toBe(1);

		keeper.stop();
		keeper.retryNow();
		await vi.advanceTimersByTimeAsync(60_000);
		expect(state.calls.length).toBe(1);
		expect([...state.listeners.values()].every((set) => set.size === 0)).toBe(true);
	});
});
