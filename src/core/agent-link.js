/**
 * How the app finds an AI agent on the same computer (agent/, docs/agent.md),
 * and how each of the two knows that the other is the right one. Used by both
 * sides, so there is one definition.
 *
 * A browser cannot be called, so the app calls the agent. The agent listens on
 * 127.0.0.1 only, once it has said that it is ready, and shows a line:
 *
 *   invoice-agent:<port>/<certhash>/<peer id>/<secret>
 *
 * The person pastes it into the app once. It names no host: a line can lead
 * nowhere but to this computer. The peer id tells the app whom it must meet
 * (Noise proves it). The secret tells the agent that the app is the one the
 * person gave the line to: any web page may try a port on 127.0.0.1, and one
 * that posed as the invoice app would be sent the proposals. The app does not
 * send the secret but a proof bound to both peer ids, in one message on
 * AGENT_HELLO_PROTOCOL. With it comes a UCEP invitation; the agent uses it to
 * pair as ucep-auth.md §5.1 describes. After that the peer ids are enough.
 */

import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { base64urlnopad } from '@scure/base';

export const AGENT_HELLO_PROTOCOL = '/le-space/invoice-agent/1.0.0';

const LINE =
	/^invoice-agent:(\d{4,5})\/(u[A-Za-z0-9_-]{46})\/(12D3KooW[1-9A-HJ-NP-Za-km-z]{44})\/([A-Za-z0-9_-]{22})$/;

/** Longer than a hello with an invitation ever is; more is not read. */
const MESSAGE_MAX_BYTES = 8 * 1024;

/**
 * Where an agent is on this computer: what the app keeps of the line.
 *
 * @typedef {{ port: number, certhash: string, peerId: string }} AgentPlace
 */

/** @param {AgentPlace & { secret: string }} agent */
export const encodeAgentLine = ({ port, certhash, peerId, secret }) =>
	`invoice-agent:${port}/${certhash}/${peerId}/${secret}`;

/**
 * The agent a pasted line names, or null when it is no such line. White space
 * around it and line breaks a chat window put into it do not matter.
 *
 * @param {unknown} text
 * @returns {(AgentPlace & { secret: string }) | null}
 */
export function parseAgentLine(text) {
	const match = LINE.exec(String(text ?? '').replace(/[\s`]/g, ''));
	if (!match) return null;
	const port = Number(match[1]);
	if (port < 1024 || port > 65535) return null;
	return { port, certhash: match[2], peerId: match[3], secret: match[4] };
}

/** @param {any} value @returns {AgentPlace | null} what the app kept, or null */
export function agentPlaceOf(value) {
	if (!value || typeof value !== 'object') return null;
	const line = encodeAgentLine({ ...value, secret: 'A'.repeat(22) });
	const parsed = parseAgentLine(line);
	return parsed && { port: parsed.port, certhash: parsed.certhash, peerId: parsed.peerId };
}

/**
 * The two ways to the agent, since no browser takes both: WebRTC-Direct, which
 * Chromium opens without asking the person, and a WebSocket, which Firefox
 * opens on 127.0.0.1 where it does not do WebRTC.
 *
 * @param {AgentPlace} place
 */
export const agentAddrs = ({ port, certhash, peerId }) => ({
	webrtc: `/ip4/127.0.0.1/udp/${port}/webrtc-direct/certhash/${certhash}/p2p/${peerId}`,
	websocket: `/ip4/127.0.0.1/tcp/${port}/ws/p2p/${peerId}`
});

/** 16 random bytes for one line. */
export const newAgentSecret = () =>
	base64urlnopad.encode(crypto.getRandomValues(new Uint8Array(16)));

/**
 * What proves that `app` was given the line: bound to both peer ids, so it is
 * worth nothing to anybody else who sees it.
 *
 * @param {string} secret
 * @param {{ agent: string, app: string }} peers their peer ids
 */
export const agentProof = (secret, { agent, app }) =>
	base64urlnopad.encode(
		hmac(
			sha256,
			new TextEncoder().encode(secret),
			new TextEncoder().encode(`le-space/invoice-agent hello 1\n${agent}\n${app}`)
		)
	);

/** Compares without telling by its time where two texts differ. @param {unknown} a @param {string} b */
export function sameProof(a, b) {
	if (typeof a !== 'string' || a.length !== b.length) return false;
	let different = 0;
	for (let i = 0; i < b.length; i++) different |= a.charCodeAt(i) ^ b.charCodeAt(i);
	return different === 0;
}

/**
 * One message on a libp2p stream: JSON and a line feed.
 *
 * @param {{ send: (data: Uint8Array) => unknown }} stream
 * @param {any} value
 */
export const sendMessage = (stream, value) =>
	void stream.send(new TextEncoder().encode(`${JSON.stringify(value)}\n`));

/**
 * @param {AsyncIterable<any>} stream chunks as Uint8Array or Uint8ArrayList
 * @returns {Promise<any>} throws when there is no whole message
 */
export async function readMessage(stream) {
	const decoder = new TextDecoder('utf-8', { fatal: true });
	let text = '';
	let size = 0;
	for await (const chunk of stream) {
		const bytes = chunk.subarray();
		size += bytes.byteLength;
		if (size > MESSAGE_MAX_BYTES) throw new Error('message too long');
		text += decoder.decode(bytes, { stream: true });
		const end = text.indexOf('\n');
		if (end !== -1) return JSON.parse(text.slice(0, end));
	}
	throw new Error('the stream ended before the message did');
}
