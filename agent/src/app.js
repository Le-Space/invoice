// The way to the invoice app: a libp2p node that listens nowhere, dials the
// relay the app is on, and speaks UCEP to the app through it, encrypted end to
// end. It runs for one command and stops. It carries no OrbitDB, no Bitswap
// and no gossipsub: the books stay in the app, and only a proposal goes there.

import { createLibp2p } from 'libp2p';
import { noise } from '@chainsafe/libp2p-noise';
import { yamux } from '@chainsafe/libp2p-yamux';
import { identify, identifyPush } from '@libp2p/identify';
import { webSockets } from '@libp2p/websockets';
import { circuitRelayTransport } from '@libp2p/circuit-relay-v2';
import { generateKeyPairFromSeed } from '@libp2p/crypto/keys';
import {
	TIMEOUTS,
	UcepError,
	createConsumer,
	encodeProviderLink,
	parseInvitation
} from '@le-space/ucep';
import { currentRelays } from './relays.js';

export const EXTENSION = 'invoice';

/** What the tool asks for, whatever the invitation offers: nothing else. */
export const SCOPES = Object.freeze(['invoice:draft:create', 'invoice:document:read']);

/**
 * An app on two relays sends more than the 8 KiB libp2p reads by default, and
 * is then taken for one that serves nothing (app/src/lib/ucep/net.js).
 */
const IDENTIFY_MAX_MESSAGE_SIZE = 65_536;

/**
 * How long one dial may take. libp2p gives an address six seconds, for the
 * relay, the way through it and the handshake with the app together. On a slow
 * line (half a second there and back, as over a VPN) that is too short, and an
 * app that is there counts as closed. UCEP waits this long for a peer as well.
 */
const DIAL_TIMEOUT_MS = TIMEOUTS.online;

/** Something the person or the agent can act on; `exit` is the exit code. */
export class AgentError extends Error {
	constructor(/** @type {string} */ message, /** @type {number} */ exit = 1) {
		super(message);
		this.name = 'AgentError';
		this.exit = exit;
	}
}

/** The exit code for "not reached": the same command may work later. */
export const NOT_REACHED = 3;

const notReached = () =>
	new AgentError(
		'The invoice app was not reached. Open it, unlock it, and run the same command again.',
		NOT_REACHED
	);

/**
 * An answer of the app, also a refusal, or "not reached": whatever else goes
 * wrong here is libp2p saying in its own words that the connection failed.
 *
 * @template T
 * @param {Promise<T>} asked
 * @returns {Promise<T>}
 */
const answered = (asked) =>
	asked.catch((error) => {
		throw error instanceof UcepError ? error : notReached();
	});

/**
 * Run `work` with a consumer on the tool's own key, and stop the node after.
 *
 * @template T
 * @param {{ state: ReturnType<typeof import('./state.js').openState>, label: string }} options
 * @param {(consumer: ReturnType<typeof createConsumer>) => Promise<T>} work
 * @returns {Promise<T>}
 */
async function withConsumer({ state, label }, work) {
	const libp2p = await createLibp2p({
		privateKey: await generateKeyPairFromSeed('Ed25519', await state.peerSeed()),
		addresses: { listen: [] },
		connectionManager: { dialTimeout: DIAL_TIMEOUT_MS, addressDialTimeout: DIAL_TIMEOUT_MS },
		transports: [webSockets(), circuitRelayTransport()],
		connectionEncrypters: [noise()],
		streamMuxers: [yamux()],
		services: {
			identify: identify({ maxMessageSize: IDENTIFY_MAX_MESSAGE_SIZE }),
			identifyPush: identifyPush({ maxMessageSize: IDENTIFY_MAX_MESSAGE_SIZE })
		}
	});
	const consumer = createConsumer({ libp2p, label, store: { grants: state.grants } });
	try {
		await consumer.start();
		return await work(consumer);
	} finally {
		await consumer.stop();
		await libp2p.stop();
	}
}

/**
 * Pair with the app by an invitation it made.
 *
 * @param {{
 *   state: ReturnType<typeof import('./state.js').openState>,
 *   invitation: string,
 *   label: string,
 *   onCode: (code: string) => void
 * }} options
 */
export async function pair({ state, invitation, label, onCode }) {
	let invited;
	try {
		invited = parseInvitation(invitation);
	} catch {
		// Not the text itself: an invitation carries a secret.
		throw new AgentError('This is not an invitation of the invoice app (web+ucep:pair?…).');
	}
	if (invited.extensionId !== EXTENSION) {
		throw new AgentError(`This invitation is for "${invited.extensionId}", not for invoices.`);
	}
	const scopes = SCOPES.filter((scope) => invited.scopes.includes(scope));
	if (!scopes.includes(SCOPES[0])) {
		throw new AgentError('This invitation does not offer the right to propose drafts.');
	}
	return withConsumer({ state, label }, async (consumer) => {
		const grant = await answered(consumer.pairWithInvitation(invitation, { scopes, onCode }));
		await state.setProvider({ peerId: invited.providerPeerId, addrs: invited.addrs });
		return grant;
	});
}

/**
 * Reach the paired app and run `work` with a way to call it.
 *
 * It is looked for where it was last, then on the relays there are now; found
 * there, that is remembered. The pairing holds wherever the app is.
 *
 * @template T
 * @param {{ state: ReturnType<typeof import('./state.js').openState>, env: NodeJS.ProcessEnv }} options
 * @param {(app: {
 *   call: (command: string, args: any) => Promise<any>,
 *   unpair: () => Promise<boolean>
 * }) => Promise<T>} work
 * @returns {Promise<T>}
 */
export async function withApp({ state, env }, work) {
	const provider = await state.provider();
	if (!provider) throw new AgentError('Not paired yet. Run: invoice-agent pair');
	const { peerId } = provider;
	return withConsumer({ state, label: '' }, async (consumer) => {
		const reached = async (/** @type {string[]} */ addrs) => {
			if (addrs.length === 0) return false;
			const link = encodeProviderLink({ peerId, addrs, extensionIds: [EXTENSION] });
			const found = await consumer.addProvider(link);
			return found.reachable && found.extensions.length > 0;
		};
		if (!(await reached(provider.addrs))) {
			const addrs = (await currentRelays(env)).map((r) => `${r}/p2p-circuit/p2p/${peerId}`);
			if (!(await reached(addrs))) {
				throw notReached();
			}
			await state.setProvider({ peerId, addrs });
		}
		return work({
			call: (command, args) => answered(consumer.call(peerId, EXTENSION, command, args)),
			unpair: () => answered(consumer.unpair(peerId, EXTENSION))
		});
	});
}
