// The way to the invoice app on this computer, without a relay and without the
// internet: the agent waits on 127.0.0.1, and the app calls it, since nobody
// can call a browser. Over the connection the app opened, UCEP runs as over
// any other: the app is the provider, the agent proposes.
//
// Who may come: the app the person gave the agent's line to, and later the
// same app by its peer id (@le-space/invoice/agent-link). Anybody else who
// finds the port gets as far as identify and is told nothing.

import { createLibp2p } from 'libp2p';
import { noise } from '@chainsafe/libp2p-noise';
import { yamux } from '@chainsafe/libp2p-yamux';
import { generateKeyPairFromSeed } from '@libp2p/crypto/keys';
import { webRTCDirect } from '@libp2p/webrtc';
import { webSockets } from '@libp2p/websockets';
import { createConsumer, parseInvitation } from '@le-space/ucep';
import {
	AGENT_HELLO_PROTOCOL,
	agentProof,
	encodeAgentLine,
	newAgentSecret,
	readMessage,
	sameProof,
	sendMessage
} from '@le-space/invoice/agent-link';
import { EXTENSION, SCOPES, answered, identifyServices } from './app.js';
import { AgentError } from './common.js';
import { HOST, doorOf, isFree } from './door.js';

/** A hello is there within this time, or whoever came has none. */
const HELLO_TIMEOUT_MS = 10_000;
/** How often `connected` is asked while waiting. */
const LOOK_EVERY_MS = 150;

/** @param {number} ms */
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Wait for the app: from now on it can reach the agent, until `stop`.
 *
 * @param {{ state: ReturnType<typeof import('./state.js').openState>, label: string }} options
 */
export async function openDoor({ state, label }) {
	const { port, certificate } = await doorOf(state);
	if (!(await isFree(port))) {
		throw new AgentError(
			`Port ${port} on this computer is taken, most likely by another session of this agent that already waits for the invoice app. Only one can. End the other one, then try again.`
		);
	}
	const libp2p = await createLibp2p({
		privateKey: await generateKeyPairFromSeed('Ed25519', await state.peerSeed()),
		addresses: {
			listen: [`/ip4/${HOST}/udp/${port}/webrtc-direct`, `/ip4/${HOST}/tcp/${port}/ws`]
		},
		transports: [
			// No STUN server: there is nothing to learn from outside.
			webRTCDirect({ rtcConfiguration: { iceServers: [] }, certificate }),
			webSockets()
		],
		// It is called and calls nobody.
		connectionGater: { denyDialMultiaddr: () => true },
		connectionEncrypters: [noise()],
		streamMuxers: [yamux()],
		services: identifyServices()
	});
	const self = libp2p.peerId.toString();
	const consumer = createConsumer({ libp2p, label, store: { grants: state.grants } });
	await consumer.start();

	let secret = newAgentSecret();

	const hasGrant = async (/** @type {string} */ peerId) =>
		(await consumer.grants()).some(
			(g) => g.providerPeerId === peerId && g.extensionId === EXTENSION
		);

	/**
	 * What the app says first: with a line the person pasted, or as one the
	 * agent is paired with already.
	 *
	 * @param {any} hello
	 * @param {string} app the peer that said it, as Noise proved it
	 * @returns {Promise<{ ok: boolean, reason?: 'line' | 'invitation' }>}
	 */
	async function greeted(hello, app) {
		// Paired before and both still know it: nothing to grant again. A second
		// grant would make the app take a repeated proposal for a new one.
		const known = hello?.known === true && (await hasGrant(app));
		const line = sameProof(hello?.proof, agentProof(secret, { agent: self, app }));
		if (!line && !(known && hello.proof === undefined)) return { ok: false, reason: 'line' };
		if (!known) {
			if (typeof hello.invitation !== 'string') return { ok: false, reason: 'invitation' };
			const invited = parseInvitation(hello.invitation);
			if (invited.providerPeerId !== app || invited.extensionId !== EXTENSION) {
				return { ok: false, reason: 'invitation' };
			}
			await consumer.pairWithInvitation(hello.invitation, { scopes: [...SCOPES] });
		}
		// The line has done its work and opens nothing any more.
		if (line) secret = newAgentSecret();
		// Where it is reached through a relay (app.js) is kept.
		if ((await state.provider())?.peerId !== app) {
			await state.setProvider({ peerId: app, addrs: [] });
		}
		return { ok: true };
	}

	await libp2p.handle(
		AGENT_HELLO_PROTOCOL,
		async (/** @type {any} */ stream, /** @type {any} */ connection) => {
			const late = setTimeout(() => stream.abort(new Error('no hello')), HELLO_TIMEOUT_MS);
			try {
				const hello = await readMessage(stream);
				clearTimeout(late);
				sendMessage(stream, await greeted(hello, connection.remotePeer.toString()));
				await stream.close();
			} catch (error) {
				stream.abort(error instanceof Error ? error : new Error(String(error)));
			} finally {
				clearTimeout(late);
			}
		},
		{ maxInboundStreams: 2 }
	);

	/** Whether the paired app is connected and takes proposals now. */
	async function connected() {
		const app = await state.provider();
		if (!app || !(await hasGrant(app.peerId))) return false;
		const open = libp2p
			.getConnections()
			.some((c) => c.status === 'open' && c.remotePeer.toString() === app.peerId);
		return (
			open &&
			(await consumer.catalogue()).some(
				(e) => e.peerId === app.peerId && e.extensionId === EXTENSION && e.status === 'online'
			)
		);
	}

	return {
		/** What the person pastes into the app; good for one pairing. */
		line: () => encodeAgentLine({ port, certhash: certificate.certhash, peerId: self, secret }),

		/** Whether an app was paired with this agent before. */
		async paired() {
			const app = await state.provider();
			return Boolean(app && (await hasGrant(app.peerId)));
		},

		connected,

		/**
		 * @param {number} ms
		 * @param {AbortSignal} [signal]
		 * @returns {Promise<boolean>} whether the app came within that time
		 */
		async wait(ms, signal) {
			const until = Date.now() + ms;
			while (!(await connected())) {
				if (signal?.aborted || Date.now() >= until) return false;
				await pause(LOOK_EVERY_MS);
			}
			return true;
		},

		/** @param {string} command @param {any} args */
		async call(command, args) {
			const app = await state.provider();
			return answered(consumer.call(app?.peerId ?? '', EXTENSION, command, args));
		},

		/** The app ended the pairing: the next line makes a new one. */
		async forget() {
			await state.forgetGrants();
			await state.forgetProvider();
		},

		async stop() {
			await consumer.stop();
			await libp2p.stop();
		}
	};
}
