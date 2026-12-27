// Whether a paired app is there now. This app is the one called: nothing
// tells it that Belege was opened. So it calls, through the relays both are
// reached by; an app that is open holds a reservation at one of them.

import { multiaddr } from '@multiformats/multiaddr';

/** Longer than a relayed dial takes; a closed app's relay answers at once. */
export const REACH_TIMEOUT_MS = 8000;

/**
 * @param {{ dial: (addrs: any[], options: { signal: AbortSignal }) => Promise<unknown> }} node
 * @param {string[]} relays the relays' addresses, each ending in `/p2p/<relay>`
 * @param {string} peerId
 * @returns {Promise<boolean>}
 */
export async function reachPeer(node, relays, peerId) {
	if (!relays.length) return false;
	try {
		await node.dial(
			relays.map((relay) => multiaddr(`${relay}/p2p-circuit/p2p/${peerId}`)),
			{ signal: AbortSignal.timeout(REACH_TIMEOUT_MS) }
		);
		return true;
	} catch {
		return false;
	}
}
