// What Verbindungen shows of the UCEP node's network. Made-up peer ids and
// relay names; the addresses are spelled as libp2p 3 reports them.
import { describe, expect, it } from 'vitest';
import { KINDS, connectionKind, networkOf, partsOf, relayOf, shortHost, shortId } from './peers.js';

const SELF = '12D3KooWSe1fSe1fSe1fSe1fSe1fSe1fSe1fSe1fSe1fSe1fSe1f';
const RELAY_A = '12D3KooWRe1aRe1aRe1aRe1aRe1aRe1aRe1aRe1aRe1aRe1aRe1a';
const RELAY_B = '12D3KooWRe1bRe1bRe1bRe1bRe1bRe1bRe1bRe1bRe1bRe1bRe1b';
const APP = '12D3KooWAppAppAppAppAppAppAppAppAppAppAppAppAppAppApp';
const BOOK = '12D3KooWBookBookBookBookBookBookBookBookBookBookBook';

const RELAY_A_ADDR = `/dns4/relay-a.example.com/tcp/443/tls/ws/p2p/${RELAY_A}`;
const RELAY_B_ADDR = `/dns4/relay-b.example.com/tcp/443/wss/p2p/${RELAY_B}`;

describe('shortId', () => {
	it('keeps the start and the end of a peer id', () => {
		expect(shortId(SELF)).toBe('12D3Koo…Se1f');
	});

	it('leaves a short text as it is, and nothing as nothing', () => {
		expect(shortId('12D3KooWAbc')).toBe('12D3KooWAbc');
		expect(shortId(undefined)).toBe('');
		expect(shortId(null)).toBe('');
	});
});

describe('shortHost', () => {
	it('shortens only the labels longer than a short peer id', () => {
		expect(shortHost('203-0-113-7.k51qzi5uqu5dexampleexampleexample.libp2p.direct')).toBe(
			'203-0-113-7.k51qzi5…mple.libp2p.direct'
		);
		expect(shortHost('relay-a.example.com')).toBe('relay-a.example.com');
	});
});

describe('partsOf', () => {
	it('pairs each protocol with its value', () => {
		expect(partsOf('/ip4/127.0.0.1/tcp/4001/ws')).toEqual([
			{ name: 'ip4', value: '127.0.0.1' },
			{ name: 'tcp', value: '4001' },
			{ name: 'ws' }
		]);
	});

	it('takes a host named like a protocol as a host', () => {
		expect(partsOf('/dns4/ws/tcp/443/wss')).toEqual([
			{ name: 'dns4', value: 'ws' },
			{ name: 'tcp', value: '443' },
			{ name: 'wss' }
		]);
	});

	it('reads a Multiaddr through its string', () => {
		const addr = { toString: () => '/webrtc/p2p/' + APP };
		expect(partsOf(addr)).toEqual([{ name: 'webrtc' }, { name: 'p2p', value: APP }]);
	});
});

describe('connectionKind', () => {
	it('a relay over a TLS WebSocket, either spelling: WebSocket', () => {
		expect(connectionKind({ remoteAddr: RELAY_A_ADDR })).toBe('websocket');
		expect(connectionKind({ remoteAddr: RELAY_B_ADDR })).toBe('websocket');
		expect(connectionKind({ remoteAddr: `/ip4/127.0.0.1/tcp/4001/ws/p2p/${RELAY_A}` })).toBe(
			'websocket'
		);
	});

	it('another browser through the relay: circuit', () => {
		expect(
			connectionKind({
				remoteAddr: `${RELAY_A_ADDR}/p2p-circuit/p2p/${APP}`,
				limits: { bytes: 131072n, seconds: 120 }
			})
		).toBe('circuit');
		// the relayed connection the other side opened, as it reaches us
		expect(connectionKind({ remoteAddr: `/p2p/${RELAY_A}/p2p-circuit/p2p/${APP}` })).toBe(
			'circuit'
		);
	});

	it('a limited connection is relayed, whatever its address says', () => {
		expect(connectionKind({ remoteAddr: `/p2p/${APP}`, limits: { seconds: 120 } })).toBe('circuit');
	});

	it('WebRTC set up through the relay, dialled by either side: direct', () => {
		expect(connectionKind({ remoteAddr: `${RELAY_A_ADDR}/p2p-circuit/webrtc/p2p/${APP}` })).toBe(
			'webrtc'
		);
		expect(connectionKind({ remoteAddr: `/webrtc/p2p/${APP}` })).toBe('webrtc');
		expect(
			connectionKind({
				remoteAddr: `/ip4/198.51.100.7/udp/4001/webrtc-direct/certhash/uEiAexample/p2p/${APP}`
			})
		).toBe('webrtc');
	});

	it('anything else: other', () => {
		expect(connectionKind({ remoteAddr: `/ip4/198.51.100.7/tcp/4001/p2p/${APP}` })).toBe('other');
		expect(connectionKind({ remoteAddr: '' })).toBe('other');
	});

	it('names every kind in KINDS, best first', () => {
		expect(KINDS).toEqual(['webrtc', 'websocket', 'circuit', 'other']);
	});
});

describe('relayOf', () => {
	it('finds the relay’s peer id and name', () => {
		expect(relayOf(RELAY_A_ADDR)).toEqual({ id: RELAY_A, host: 'relay-a.example.com' });
		expect(relayOf(`/ip4/127.0.0.1/tcp/4001/ws/p2p/${RELAY_B}`)).toEqual({
			id: RELAY_B,
			host: '127.0.0.1'
		});
	});

	it('an address without a peer id has none', () => {
		expect(relayOf('/dns4/relay-a.example.com/tcp/443/wss')).toEqual({
			id: '',
			host: 'relay-a.example.com'
		});
	});
});

/** @param {string} remotePeer @param {string} remoteAddr @param {object} [more] */
const conn = (remotePeer, remoteAddr, more = {}) => ({
	remotePeer: { toString: () => remotePeer },
	remoteAddr: { toString: () => remoteAddr },
	status: 'open',
	...more
});

describe('networkOf', () => {
	it('before any relay answers: each relay away, nobody connected', () => {
		expect(networkOf({ relays: [RELAY_A_ADDR, RELAY_B_ADDR], connections: [], addrs: [] })).toEqual(
			{
				relays: [
					{
						addr: RELAY_A_ADDR,
						id: RELAY_A,
						short: '12D3Koo…Re1a',
						host: 'relay-a.example.com',
						state: 'away'
					},
					{
						addr: RELAY_B_ADDR,
						id: RELAY_B,
						short: '12D3Koo…Re1b',
						host: 'relay-b.example.com',
						state: 'away'
					}
				],
				peers: []
			}
		);
	});

	it('a relay connected without a reservation, one with', () => {
		const { relays, peers } = networkOf({
			relays: [RELAY_A_ADDR, RELAY_B_ADDR],
			connections: [conn(RELAY_A, RELAY_A_ADDR), conn(RELAY_B, RELAY_B_ADDR)],
			addrs: [
				`${RELAY_B_ADDR}/p2p-circuit/p2p/${SELF}`,
				`${RELAY_B_ADDR}/p2p-circuit/webrtc/p2p/${SELF}`
			]
		});
		expect(relays.map((r) => r.state)).toEqual(['connected', 'reserved']);
		expect(peers).toEqual([
			{ id: RELAY_A, short: '12D3Koo…Re1a', relay: true, kind: 'websocket', also: [] },
			{ id: RELAY_B, short: '12D3Koo…Re1b', relay: true, kind: 'websocket', also: [] }
		]);
	});

	it('takes the reservation from an own address that names the relay by its id alone', () => {
		const { relays } = networkOf({
			relays: [RELAY_A_ADDR],
			connections: [conn(RELAY_A, RELAY_A_ADDR)],
			addrs: [`/dns4/other-name.example.com/tcp/443/wss/p2p/${RELAY_A}/p2p-circuit/p2p/${SELF}`]
		});
		expect(relays[0].state).toBe('reserved');
	});

	it('a relay without a peer id is reserved by its own address, never connected', () => {
		const addr = '/dns4/relay-a.example.com/tcp/443/wss';
		expect(networkOf({ relays: [addr], connections: [], addrs: [] }).relays[0].state).toBe('away');
		expect(
			networkOf({ relays: [addr], connections: [], addrs: [`${addr}/p2p-circuit/p2p/${SELF}`] })
				.relays[0].state
		).toBe('reserved');
	});

	it('the apps through the relay and directly, relays first, then by id', () => {
		const { peers } = networkOf({
			relays: [RELAY_A_ADDR],
			connections: [
				conn(BOOK, `${RELAY_A_ADDR}/p2p-circuit/p2p/${BOOK}`, { limits: { seconds: 120 } }),
				conn(RELAY_A, RELAY_A_ADDR),
				conn(APP, `/webrtc/p2p/${APP}`),
				conn(APP, `/p2p/${RELAY_A}/p2p-circuit/p2p/${APP}`, { limits: { seconds: 120 } })
			],
			addrs: []
		});
		expect(peers).toEqual([
			{ id: RELAY_A, short: '12D3Koo…Re1a', relay: true, kind: 'websocket', also: [] },
			// after the upgrade to WebRTC the circuit stays open a while
			{ id: APP, short: '12D3Koo…pApp', relay: false, kind: 'webrtc', also: ['circuit'] },
			{ id: BOOK, short: '12D3Koo…Book', relay: false, kind: 'circuit', also: [] }
		]);
	});

	it('leaves out connections that are closing, and counts two of one kind once', () => {
		const { peers, relays } = networkOf({
			relays: [RELAY_A_ADDR],
			connections: [
				conn(RELAY_A, RELAY_A_ADDR, { status: 'closing' }),
				conn(APP, `/webrtc/p2p/${APP}`),
				conn(APP, `/webrtc/p2p/${APP}`)
			],
			addrs: []
		});
		expect(relays[0].state).toBe('away');
		expect(peers).toEqual([
			{ id: APP, short: '12D3Koo…pApp', relay: false, kind: 'webrtc', also: [] }
		]);
	});

	it('lists a relay given twice once', () => {
		const { relays } = networkOf({
			relays: [RELAY_A_ADDR, RELAY_A_ADDR],
			connections: [],
			addrs: []
		});
		expect(relays).toHaveLength(1);
	});

	it('shows no address of another peer', () => {
		const { peers } = networkOf({
			relays: [RELAY_A_ADDR],
			connections: [conn(APP, `/ip4/198.51.100.7/udp/4001/webrtc-direct/p2p/${APP}`)],
			addrs: []
		});
		expect(JSON.stringify(peers)).not.toContain('198.51.100.7');
	});
});
