// What Verbindungen shows of the UCEP node's network (ucep/net.js): each relay
// in use and whether it holds a reservation for this node, and the peers the
// node is connected to now, each with how — through a relay, WebRTC directly,
// or a WebSocket. Pure (peers.spec.js): session.svelte.js hands it the node's
// connections and own addresses on every libp2p event that changes them.
//
// Addresses stay off the screen: another browser's address may hold its IP
// address. Only a relay's name (or, for the specs' relay on this machine, its
// IP address) may show; it is public anyway.
//
// After Le-Space/deContact's src/lib/network/peer-list.js, smaller: this node
// has three transports and dials nobody but its relays and the apps that
// reach it.

/**
 * How a connection runs: `webrtc` directly between the two browsers (a relay
 * only helped to set it up), `websocket` (how the node reaches its relays),
 * `circuit` through a relay, `other` for anything this node does not dial.
 *
 * @typedef {'webrtc' | 'websocket' | 'circuit' | 'other'} ConnectionKind
 */

/**
 * A relay in use: `reserved` when it holds a reservation (other apps can reach
 * this one through it), `connected` while the node is connected to it without
 * one yet, `away` when it is not connected at all.
 *
 * @typedef {{ addr: string, id: string, short: string, host: string,
 *   state: 'reserved' | 'connected' | 'away' }} RelayState
 */

/**
 * A peer the node is connected to now: whether it is one of the relays, and
 * how it is reached — the best of its connections, then the others still open
 * (a circuit stays open for a while after the upgrade to WebRTC).
 *
 * @typedef {{ id: string, short: string, relay: boolean, kind: ConnectionKind,
 *   also: ConnectionKind[] }} PeerState
 */

/**
 * The connection kinds, best first.
 * @type {readonly ConnectionKind[]}
 */
export const KINDS = Object.freeze(['webrtc', 'websocket', 'circuit', 'other']);

/** multiaddr protocols followed by a value (`/ip4/127.0.0.1`, `/p2p/12D3Koo…`) */
const WITH_VALUE = new Set([
	'ip4',
	'ip6',
	'ip6zone',
	'ipcidr',
	'dns',
	'dns4',
	'dns6',
	'dnsaddr',
	'tcp',
	'udp',
	'p2p',
	'ipfs',
	'sni',
	'certhash',
	'memory',
	'http-path'
]);

/** the protocols that name where an address goes */
const HOSTS = ['dns4', 'dns6', 'dns', 'dnsaddr', 'ip4', 'ip6'];

/**
 * A multiaddr as its parts: `/ip4/127.0.0.1/tcp/1/ws` →
 * `[{ name: 'ip4', value: '127.0.0.1' }, { name: 'tcp', value: '1' }, { name: 'ws' }]`.
 * A host named like a protocol (`/dns4/ws/…`) stays a value.
 *
 * @param {unknown} address a string or a Multiaddr
 * @returns {{ name: string, value?: string }[]}
 */
export function partsOf(address) {
	const tokens = String(address ?? '')
		.split('/')
		.filter(Boolean);
	/** @type {{ name: string, value?: string }[]} */
	const parts = [];
	for (let i = 0; i < tokens.length; i++) {
		const name = tokens[i];
		parts.push(WITH_VALUE.has(name) ? { name, value: tokens[++i] } : { name });
	}
	return parts;
}

/**
 * `12D3KooWAbCd…WxYz` → `12D3Koo…WxYz`: enough to tell peers apart on screen;
 * the whole id is in the title and copied by the button.
 *
 * @param {unknown} id
 */
export function shortId(id) {
	const text = String(id ?? '');
	return text.length > 14 ? `${text.slice(0, 7)}…${text.slice(-4)}` : text;
}

/**
 * A relay's name short enough for one line: each label longer than a short
 * peer id shortened like one. A short name stays as it is.
 *
 * @param {unknown} host
 */
export function shortHost(host) {
	return String(host ?? '')
		.split('.')
		.map((label) => shortId(label))
		.join('.');
}

/**
 * How one connection runs, from the address of its other end:
 *
 * - `<relay>/p2p-circuit/webrtc/p2p/<peer>` (this node dialled) or
 *   `/webrtc/p2p/<peer>` (the other did): WebRTC, direct — the relay's name
 *   is in the address only because it carried the signalling;
 * - any other `/p2p-circuit` address, or a connection libp2p limits (a relayed
 *   one, whatever its address says): through a relay;
 * - `/ws`, `/wss`, `/tls/ws`: a WebSocket, as to the relays;
 * - else `other`.
 *
 * @param {{ remoteAddr: unknown, limits?: unknown }} connection
 * @returns {ConnectionKind}
 */
export function connectionKind({ remoteAddr, limits }) {
	const names = partsOf(remoteAddr).map((part) => part.name);
	const circuit = names.lastIndexOf('p2p-circuit');
	const after = circuit === -1 ? names : names.slice(circuit + 1);
	if (after.includes('webrtc') || after.includes('webrtc-direct')) return 'webrtc';
	if (circuit !== -1 || limits != null) return 'circuit';
	if (names.includes('ws') || names.includes('wss')) return 'websocket';
	return 'other';
}

/**
 * A relay address's peer id and the name (or IP address) it is dialled by.
 *
 * @param {string} addr
 * @returns {{ id: string, host: string }}
 */
export function relayOf(addr) {
	const parts = partsOf(addr);
	const id = parts.filter((part) => part.name === 'p2p').at(-1)?.value ?? '';
	const host = parts.find((part) => HOSTS.includes(part.name))?.value ?? '';
	return { id, host };
}

/** @param {ConnectionKind} kind */
const rank = (kind) => KINDS.indexOf(kind);

/**
 * Whether the node has an address of its own through this relay
 * (`<relay>/p2p-circuit/p2p/<self>`): the relay holds a place for it, and
 * other apps reach it there.
 *
 * @param {string} relay the relay's address, ending in `/p2p/<relay>`
 * @param {readonly string[]} own the node's own addresses, as text
 */
export function holdsPlace(relay, own) {
	const { id } = relayOf(relay);
	return own.some(
		(a) =>
			a.startsWith(`${relay}/p2p-circuit`) || Boolean(id && a.includes(`/p2p/${id}/p2p-circuit`))
	);
}

/**
 * The relays in use and the peers connected now.
 *
 * A relay holds a reservation when the node has an address of its own through
 * it (`<relay>/p2p-circuit/p2p/<self>`): what `reachable` in net.js asks of
 * any relay, here per relay. Connections that are closing are left out.
 *
 * @param {{
 *   relays: readonly string[],
 *   connections: readonly { remotePeer: unknown, remoteAddr: unknown, limits?: unknown, status?: string }[],
 *   addrs: readonly unknown[]
 * }} state the relays the node was started with (net.js `relayAddrs`), its
 *   `getConnections()` and its `getMultiaddrs()`
 * @returns {{ relays: RelayState[], peers: PeerState[] }} the relays in the
 *   order given; the peers relays first, then by id
 */
export function networkOf({ relays, connections, addrs }) {
	const open = connections.filter((c) => c.status === undefined || c.status === 'open');
	const own = addrs.map(String);

	/** @type {Map<string, ConnectionKind[]>} */
	const byPeer = new Map();
	for (const connection of open) {
		const id = String(connection.remotePeer);
		byPeer.set(id, [...(byPeer.get(id) ?? []), connectionKind(connection)]);
	}

	const relayStates = [...new Set(relays.map(String))].map((addr) => {
		const { id, host } = relayOf(addr);
		const reserved = holdsPlace(addr, own);
		/** @type {RelayState['state']} */
		const state = reserved ? 'reserved' : id && byPeer.has(id) ? 'connected' : 'away';
		return { addr, id, short: shortId(id), host, state };
	});

	const relayIds = new Set(relayStates.map((r) => r.id).filter(Boolean));
	const peers = [...byPeer].map(([id, list]) => {
		const kinds = [...new Set(list)].sort((a, b) => rank(a) - rank(b));
		return {
			id,
			short: shortId(id),
			relay: relayIds.has(id),
			kind: kinds[0],
			also: kinds.slice(1)
		};
	});
	peers.sort((a, b) => (a.relay === b.relay ? a.id.localeCompare(b.id) : a.relay ? -1 : 1));

	return { relays: relayStates, peers };
}
