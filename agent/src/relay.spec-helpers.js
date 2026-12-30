// A circuit relay and a UCEP provider in Node, for the tool's specs.
import { createLibp2p } from 'libp2p';
import { noise } from '@chainsafe/libp2p-noise';
import { yamux } from '@chainsafe/libp2p-yamux';
import { identify, identifyPush } from '@libp2p/identify';
import { webSockets } from '@libp2p/websockets';
import { circuitRelayServer, circuitRelayTransport } from '@libp2p/circuit-relay-v2';
import { generateKeyPairFromSeed } from '@libp2p/crypto/keys';
import { createProvider } from '@le-space/ucep';

/** @param {any} relay */
export const relayAddr = (relay) => relay.getMultiaddrs()[0].toString();

const common = {
	connectionEncrypters: [noise()],
	streamMuxers: [yamux()]
};

export const startRelay = () =>
	createLibp2p({
		...common,
		addresses: { listen: ['/ip4/127.0.0.1/tcp/0/ws'] },
		transports: [webSockets()],
		services: { identify: identify(), relay: circuitRelayServer() }
	});

export const scopes = ['invoice:draft:create', 'invoice:document:read', 'invoice:issued:read'];
const appKey = new Uint8Array(32).fill(7);

/**
 * The invoice app's part of the protocol, on one relay, under the same peer id
 * every time.
 *
 * @param {string} relay
 * @param {{ grants: any, drafts: any[] }} books
 */
export async function startApp(relay, { grants, drafts }) {
	const libp2p = await createLibp2p({
		...common,
		privateKey: await generateKeyPairFromSeed('Ed25519', appKey),
		addresses: { listen: [`${relay}/p2p-circuit`] },
		// As in the app: every call of the tool is a new connection, and all of
		// them come from the relay's address.
		connectionManager: { inboundConnectionThreshold: 100 },
		transports: [webSockets(), circuitRelayTransport()],
		services: { identify: identify(), identifyPush: identifyPush() }
	});
	const provider = createProvider({
		libp2p,
		store: { grants },
		confirmInvitations: true,
		manifest: {
			id: 'invoice',
			name: 'Rechnungen',
			version: '0.5.0',
			scopes: scopes.map((name) => ({ name, description: name }))
		},
		commands: {
			'create-draft': {
				scope: 'invoice:draft:create',
				idempotent: true,
				handler: async (/** @type {any} */ { argsJson, grant }) => {
					drafts.push({ args: argsJson, label: grant.label });
					return { documentId: 'DOC1', state: 'draft' };
				}
			},
			status: {
				scope: 'invoice:document:read',
				handler: async (/** @type {any} */ { argsJson }) => ({ ...argsJson, state: 'draft' })
			}
		}
	});
	await provider.start();
	const invite = async (/** @type {string[]} */ offered) =>
		(
			await provider.createInvitation({
				scopes: offered,
				addrs: [`${relay}/p2p-circuit/p2p/${libp2p.peerId}`]
			})
		).uri;
	return { provider, invite, stop: () => libp2p.stop() };
}
