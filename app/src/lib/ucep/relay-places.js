// Keeping a place at every relay (ucep/net.js starts the node on them).
//
// libp2p asks a relay that is named as a listen address for a place once,
// when the node starts (circuit-relay-v2's listener). When the connection to
// the relay goes – another network, a laptop that slept, a relay that was
// restarted – libp2p drops the place and the node's address through that
// relay, and does not ask again. A relay that did not answer at the start is
// not asked later either. Without a place no paired app reaches this one,
// until the page is loaded anew.
//
// So this asks again: soon after a place is lost, then after longer and
// longer waits, for as long as the node runs.

import { multiaddr } from '@multiformats/multiaddr';
import { holdsPlace } from './peers.js';

/** The wait before the first new try at a relay; doubled after every try that brought no place. */
export const RETRY_FIRST_MS = 2_000;

/** The longest wait between two tries at one relay. */
export const RETRY_MAX_MS = 5 * 60_000;

/** How long calling a relay may take, and as long again asking it for the place. */
export const RELAY_CALL_MS = 15_000;

/**
 * The relays the node has no address of its own through.
 *
 * @param {readonly string[]} relays the relays' addresses, each ending in `/p2p/<relay>`
 * @param {readonly unknown[]} addrs the node's `getMultiaddrs()`
 * @returns {string[]}
 */
export function relaysWithoutPlace(relays, addrs) {
	const own = addrs.map(String);
	return [...new Set(relays.map(String))].filter((relay) => !holdsPlace(relay, own));
}

/**
 * @param {Promise<unknown>} work
 * @param {number} ms
 */
function within(work, ms) {
	/** @type {ReturnType<typeof setTimeout> | undefined} */
	let timer;
	const late = new Promise((_, reject) => {
		timer = setTimeout(() => reject(new Error('took too long')), ms);
	});
	return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

/**
 * Watch the node's places and ask a relay again when one is missing.
 *
 * A try calls the relay first and asks for the place only when it answers:
 *
 * - every `transportManager.listen()` leaves a listener behind in libp2p,
 *   which is never taken away again (closing one drops the places at all
 *   relays, `cancelReservations`), so a relay that is away must not cost one
 *   per try;
 * - a reservation that fails because the relay cannot be dialled puts the
 *   relay on a list libp2p never asks again (`relayFilter`, emptied only
 *   while it looks for relays itself, which a node that names its relays
 *   never does). With the connection open before the place is asked for,
 *   that dial does not happen.
 *
 * @param {any} node the started UCEP node
 * @param {readonly string[]} relays the relays it was started with
 * @param {{ firstMs?: number, maxMs?: number, callMs?: number }} [options]
 * @returns {{ retryNow: () => void, stop: () => void }} `retryNow`: ask every
 *   relay without a place at once, with the short wait again (the browser says
 *   the network is back); `stop`: before the node is stopped
 */
export function keepRelayPlaces(node, relays, options = {}) {
	const { firstMs = RETRY_FIRST_MS, maxMs = RETRY_MAX_MS, callMs = RELAY_CALL_MS } = options;
	/** @type {Map<string, { wait: number, timer: ReturnType<typeof setTimeout> | null, asking: boolean }>} */
	const tries = new Map(
		[...new Set(relays.map(String))].map((relay) => [
			relay,
			{ wait: firstMs, timer: null, asking: false }
		])
	);
	let stopped = false;

	/** @param {string} relay */
	async function ask(relay) {
		const state = tries.get(relay);
		if (stopped || !state || state.asking) return;
		state.asking = true;
		try {
			await node.dial(multiaddr(relay), { signal: AbortSignal.timeout(callMs) });
			// The node is started fault-tolerant (net.js): a relay that refuses
			// does not throw here, it just leaves no address behind.
			await within(
				node.components.transportManager.listen([multiaddr(`${relay}/p2p-circuit`)]),
				callMs
			);
		} catch {
			// Not there, or not yet: asked again after the wait.
		} finally {
			state.asking = false;
		}
		look();
	}

	/** Plan a try at every relay without a place; forget the waits of those that hold one. */
	function look() {
		if (stopped) return;
		const without = new Set(relaysWithoutPlace(relays, node.getMultiaddrs()));
		for (const [relay, state] of tries) {
			if (!without.has(relay)) {
				if (state.timer) clearTimeout(state.timer);
				state.timer = null;
				state.wait = firstMs;
				continue;
			}
			if (state.timer || state.asking) continue;
			const wait = state.wait;
			state.wait = Math.min(state.wait * 2, maxMs);
			state.timer = setTimeout(() => {
				state.timer = null;
				ask(relay);
			}, wait);
		}
	}

	function retryNow() {
		if (stopped) return;
		for (const relay of relaysWithoutPlace(relays, node.getMultiaddrs())) {
			const state = tries.get(relay);
			if (!state || state.asking) continue;
			if (state.timer) clearTimeout(state.timer);
			state.timer = null;
			state.wait = firstMs;
			ask(relay);
		}
	}

	// A place goes with the relay's connection, or when renewing it fails:
	// either changes the node's addresses.
	node.addEventListener('connection:close', look);
	node.addEventListener('self:peer:update', look);
	look();

	return {
		retryNow,
		stop() {
			stopped = true;
			node.removeEventListener('connection:close', look);
			node.removeEventListener('self:peer:update', look);
			for (const state of tries.values()) {
				if (state.timer) clearTimeout(state.timer);
				state.timer = null;
			}
		}
	};
}
