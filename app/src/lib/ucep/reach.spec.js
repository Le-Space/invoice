// Whether a paired app is there (reach.js): called through every relay this
// app uses, there when one call gets through. Made-up relays; the peer ids are
// real ones, as a multiaddr holds no other.
import { describe, expect, it } from 'vitest';
import { generateKeyPair } from '@libp2p/crypto/keys';
import { peerIdFromPrivateKey } from '@libp2p/peer-id';
import { REACH_TIMEOUT_MS, reachPeer } from './reach.js';

const peerId = async () => peerIdFromPrivateKey(await generateKeyPair('Ed25519')).toString();

/** A node that notes what it is asked to dial. @param {(addrs: string[]) => Promise<unknown>} answer */
function nodeThat(answer) {
	/** @type {{ addrs: string[], signal: AbortSignal }[]} */
	const dialled = [];
	return {
		dialled,
		/** @param {any[]} addrs @param {{ signal: AbortSignal }} options */
		dial(addrs, { signal }) {
			dialled.push({ addrs: addrs.map(String), signal });
			return answer(addrs.map(String));
		}
	};
}

describe('reachPeer', () => {
	it('calls the peer through each relay, and is there when the call gets through', async () => {
		const [relayA, relayB, peer] = await Promise.all([peerId(), peerId(), peerId()]);
		const relays = [
			`/dns4/relay-a.example.com/tcp/443/tls/ws/p2p/${relayA}`,
			`/dns4/relay-b.example.com/tcp/443/wss/p2p/${relayB}`
		];
		const node = nodeThat(async () => ({}));
		expect(await reachPeer(node, relays, peer)).toBe(true);
		expect(node.dialled).toHaveLength(1);
		expect(node.dialled[0].addrs).toEqual(
			relays.map((relay) => `${relay}/p2p-circuit/p2p/${peer}`)
		);
	});

	it('gives up after a while', async () => {
		const [relay, peer] = await Promise.all([peerId(), peerId()]);
		const node = nodeThat(async () => ({}));
		await reachPeer(node, [`/dns4/relay-a.example.com/tcp/443/wss/p2p/${relay}`], peer);
		expect(node.dialled[0].signal).toBeInstanceOf(AbortSignal);
		expect(node.dialled[0].signal.aborted).toBe(false);
		expect(REACH_TIMEOUT_MS).toBeGreaterThanOrEqual(5000);
		expect(REACH_TIMEOUT_MS).toBeLessThanOrEqual(15000);
	});

	it('is not there when the call fails', async () => {
		const [relay, peer] = await Promise.all([peerId(), peerId()]);
		const node = nodeThat(async () => {
			throw new Error('NO_RESERVATION');
		});
		expect(
			await reachPeer(node, [`/dns4/relay-a.example.com/tcp/443/wss/p2p/${relay}`], peer)
		).toBe(false);
	});

	it('calls nobody without a relay', async () => {
		const node = nodeThat(async () => ({}));
		expect(await reachPeer(node, [], await peerId())).toBe(false);
		expect(node.dialled).toEqual([]);
	});
});
