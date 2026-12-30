// The way to an AI agent on this computer (agent/, @le-space/invoice/agent-link):
// a libp2p node of its own that calls one agent on 127.0.0.1 and nobody else.
//
// Apart from the node that goes through a relay (ucep/net.js), so that using a
// local agent takes the app neither to Aleph nor to a relay. It runs on the
// same key: the app has one peer id, and a pairing holds on either way. And
// apart from the node under OrbitDB (network.js), like that one: only commands
// and their answers go here, never the books.

import { createLibp2p } from 'libp2p';
import { noise } from '@chainsafe/libp2p-noise';
import { yamux } from '@chainsafe/libp2p-yamux';
import { webSockets } from '@libp2p/websockets';
import { webRTCDirect } from '@libp2p/webrtc';
import { generateKeyPairFromSeed } from '@libp2p/crypto/keys';
import { multiaddr } from '@multiformats/multiaddr';
import { memoryStore } from '@le-space/ucep';
import {
	AGENT_HELLO_PROTOCOL,
	agentAddrs,
	agentProof,
	readMessage,
	sendMessage
} from '@le-space/invoice/agent-link';
import { identifyServices } from '../ucep/net.js';
import { SCOPES, createInvoiceProvider } from '../ucep/provider.js';

/** One way that leads nowhere may take this long; one that works takes a moment. */
const DIAL_TIMEOUT_MS = 4000;
/** The agent answers once it has paired, over the same connection. */
const HELLO_TIMEOUT_MS = 20_000;

/**
 * What the person is told, by `kind`: `away` nobody answers there, `line` the
 * agent does not take this line (any more), `stranger` the agent does not know
 * this app and needs a line, `other`.
 */
export class AgentProblem extends Error {
	/** @param {'away' | 'line' | 'stranger' | 'other'} kind @param {string} [message] */
	constructor(kind, message = kind) {
		super(message);
		this.name = 'AgentProblem';
		this.kind = kind;
	}
}

/**
 * @param {{ privateKey: any, place: import('@le-space/invoice/agent-link').AgentPlace }} params
 * @returns {import('libp2p').Libp2pOptions<any>}
 */
export function agentLibp2pConfig({ privateKey, place }) {
	const ways = Object.values(agentAddrs(place));
	return {
		privateKey,
		addresses: { listen: [] },
		// No STUN server: the agent is on this computer.
		transports: [webSockets(), webRTCDirect({ rtcConfiguration: { iceServers: [] } })],
		connectionGater: {
			// A browser's default refuses 127.0.0.1. This node may go there, to
			// this one agent, and nowhere else.
			denyDialMultiaddr: (addr) => !ways.includes(addr.toString()),
			denyInboundConnection: () => true
		},
		connectionEncrypters: [noise()],
		streamMuxers: [yamux()],
		services: identifyServices()
	};
}

/**
 * Whether this browser asks the person before a page may open a WebSocket to
 * this computer (Chromium's local network access). Then WebRTC goes first,
 * which it does not ask about; elsewhere the WebSocket does, since Firefox
 * has no WebRTC on 127.0.0.1 and would have to run out of time first.
 *
 * @param {Pick<Permissions, 'query'> | undefined} permissions
 */
export async function asksBeforeWebSocket(permissions = globalThis.navigator?.permissions) {
	if (!permissions) return false;
	for (const name of ['loopback-network', 'local-network-access']) {
		try {
			const { state } = await permissions.query({ name: /** @type {any} */ (name) });
			return state !== 'granted';
		} catch {
			// This browser does not know the name.
		}
	}
	return false;
}

/** @param {any} node @param {import('@le-space/invoice/agent-link').AgentPlace} place */
async function dialAgent(node, place) {
	const { webrtc, websocket } = agentAddrs(place);
	const ways = (await asksBeforeWebSocket()) ? [webrtc, websocket] : [websocket, webrtc];
	// One after the other: libp2p joins two dials to one peer into one.
	for (const way of ways) {
		try {
			return await node.dial(multiaddr(way), { signal: AbortSignal.timeout(DIAL_TIMEOUT_MS) });
		} catch {
			// The other way may lead there.
		}
	}
	throw new AgentProblem('away');
}

/**
 * Call the agent and get to know each other. Afterwards it is paired and can
 * send commands, until `stop` or until it goes away.
 *
 * @param {{
 *   seed: Uint8Array,
 *   place: import('@le-space/invoice/agent-link').AgentPlace,
 *   secret?: string,
 *   store: any,
 *   settings: () => any,
 *   t: (key: string) => string,
 *   onEnd?: () => void
 * }} options `secret` from a pasted line; without it the agent must know this
 *   app already. `onEnd` when the agent went away by itself
 */
export async function reachAgent({ seed, place, secret, store, settings, t, onEnd }) {
	const node = await createLibp2p(
		agentLibp2pConfig({ privateKey: await generateKeyPairFromSeed('Ed25519', seed), place })
	);
	let over = false;
	const stop = async () => {
		over = true;
		await provider.stop().catch(() => {});
		await node.stop();
	};
	const provider = createInvoiceProvider({
		libp2p: node,
		store,
		settings,
		t,
		// Here no six digits: whoever is at the other end is the agent whose
		// line the person pasted (Noise proves its peer id), and the invitation
		// goes to nobody else. It is kept in memory only, apart from the ones
		// made to be passed on, which do wait for the digits.
		confirmInvitations: false,
		invitations: memoryStore()
	});
	try {
		// Before the call: the agent learns with identify what is served here.
		await provider.start();
		const connection = await dialAgent(node, place);
		const self = node.peerId.toString();
		const known = (await provider.grants()).some((g) => g.consumerPeerId === place.peerId);
		const hello = secret
			? {
					proof: agentProof(secret, { agent: place.peerId, app: self }),
					known,
					invitation: (
						await provider.createInvitation({
							scopes: [SCOPES.draft, SCOPES.read],
							addrs: []
						})
					).uri
				}
			: { known };
		const stream = await connection.newStream(AGENT_HELLO_PROTOCOL, {
			signal: AbortSignal.timeout(HELLO_TIMEOUT_MS)
		});
		const late = setTimeout(() => stream.abort(new Error('no answer')), HELLO_TIMEOUT_MS);
		try {
			sendMessage(stream, hello);
			const answer = await readMessage(stream);
			if (answer?.ok !== true) {
				throw new AgentProblem(!secret ? 'stranger' : answer?.reason === 'line' ? 'line' : 'other');
			}
			await stream.close();
		} finally {
			clearTimeout(late);
		}
		node.addEventListener('connection:close', () => {
			if (over || node.getConnections().length > 0) return;
			void stop();
			onEnd?.();
		});
		return { provider, stop };
	} catch (error) {
		await stop();
		throw error instanceof AgentProblem
			? error
			: new AgentProblem('other', error instanceof Error ? error.message : String(error));
	}
}
