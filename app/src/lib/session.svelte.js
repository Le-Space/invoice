// After Le-Space/belege (app/src/lib/session.svelte.js) at 9a40d22, published
// here under AGPL-3.0-or-later by its author. Kept: the passkey flow (create,
// restore, unlock) and the lazy start of Helia and OrbitDB. Changed: the
// state is an invoice list's — invoices, customers and the invoice settings.
//
// App-wide state: who is signed in, and the records the pages show.
import {
	createPasskeyCredential,
	makePasskey,
	passkeyAccountName,
	loadStoredPasskeyCredential,
	readPrfOutput,
	restorePasskeyCredential
} from './passkey-identity.js';
import { slotIdFor } from '@le-space/orbitdb-identity-provider-webauthn-did';
import {
	addBooksSlot,
	booksHereFor,
	booksSlotIds,
	installBooksVault,
	renewBooksVault,
	uninstallBooksVault,
	valuesOfVault
} from './books-vault.js';
import {
	forgetPasskey,
	keepDefaultAside,
	listStoredPasskeys,
	makeDefaultPasskey,
	rememberPasskey
} from './stored-passkeys.js';
import { getSetting, setSetting } from './store/settings.js';
import {
	BackupRefusedError,
	appRelease,
	backupAddressOf,
	backupMoment,
	buildBackup,
	creditsOf,
	findBackups,
	isAddress,
	isGranted,
	keepBackup,
	keepRetired,
	loadBackupOwner,
	loadBackups,
	loadRetired,
	pickBackup,
	rememberBackup,
	retireAddress,
	saveBackupOwner
} from './backup.js';
import { normaliseInvoiceSettings } from '@le-space/invoice/settings';
import { PayoutError, payoutClient } from './payout.js';
import {
	askPaymentPage,
	closedPages,
	isAwaitingPaymentPage,
	paymentPageStep,
	takePaymentPageStep
} from './payment-page.js';
import { foldCancellations, upgradeInvoice } from '@le-space/invoice/records';
import { t } from './i18n/index.js';
import { agentPlaceOf, parseAgentLine } from '@le-space/invoice/agent-link';
import { collectionKeyValue } from './ucep/store.js';
import { BOOK_SETTING, bookOf } from './contacts/keys.js';
import { waitingCards } from './contacts/outbox.js';
import { rpIdOf } from './relying-party.js';

/** @typedef {import('./node.js').Session} Session */
/** @typedef {import('./store/repository.js').StoredRecord} StoredRecord */

/** The settings key the invoice settings are kept under. */
export const SETTINGS_KEY = 'invoice';

export const app = $state({
	/** @type {'locked' | 'starting' | 'ready' | 'error'} */
	status: 'locked',
	/** @type {string | null} */
	error: null,
	/** @type {string | null} */
	did: null,
	/** @type {any[]} every invoice, upgraded, with `cancelledBy` folded in; newest first */
	invoices: [],
	/**
	 * What the payout service said this session about an invoice's payment page,
	 * by the invoice's id; `page` stays while it is asked again.
	 * @type {Record<string, {
	 *   asking: boolean, error: string | null, page: import('./payment-page.js').PaymentPageState | null
	 * }>}
	 */
	paymentPages: {},
	/**
	 * The invoices whose payment pages these books had closed, by id: another
	 * app reported that they were paid (payment-page.js).
	 * @type {Record<string, true>}
	 */
	closedPages: {},
	/**
	 * The passkeys that open these books: one per slot in the vault, labelled
	 * from what this browser keeps. `current` unlocked this session; `kid` is
	 * the slot's id, as a backup's vault names it.
	 * @type {{ kid: string, credentialId: string | null, label: string | null, current: boolean }[]}
	 */
	keys: [],
	/** @type {'idle' | 'adding' | 'removing'} */
	keysStatus: 'idle',
	/** @type {string | null} while removing: the passkey that stays and is asked now */
	keysConfirming: null,
	/** @type {string | null} */
	keysError: null,
	/** The books' backup on Aleph (backup.js). */
	backup: {
		/** @type {string | null} the address of the books' Aleph key: what a grant names */
		address: null,
		/** @type {string | null} the paying account */
		owner: null,
		/** @type {boolean | null} whether the account lets this key keep backups; null: not known */
		granted: null,
		/** @type {number | null} the account's credits; null: not known */
		credits: null,
		/** @type {import('./backup.js').BackupRecord[]} newest first */
		history: [],
		/** @type {string[]} Aleph keys a removed passkey knew, still allowed by the account */
		retired: [],
		/** @type {'' | 'packing' | 'sealing' | 'uploading' | 'keeping'} */
		step: '',
		/** @type {{ name: string, index: number, total: number } | null} */
		progress: null,
		/** @type {string | null} */
		error: null,
		/** @type {import('./backup.js').BackupRecord | null} the one made just now */
		made: null
	},
	/** Books brought back from a backup on an empty device (backup.js). */
	restore: {
		/** @type {'' | 'searching' | 'passkey' | 'fetching' | 'unlocking' | 'restoring'} */
		step: '',
		/** @type {number | null} backups found for the account */
		found: null,
		/** @type {{ at: string } | null} which backup the books came back from */
		done: null
	},
	/** @type {StoredRecord[]} */
	customers: [],
	/** @type {ReturnType<typeof normaliseInvoiceSettings> | null} */
	settings: null,
	/** What the UCEP node is doing (ucep/): paired apps reach this one through it. */
	ucep: {
		/** @type {'off' | 'starting' | 'running' | 'failed'} */
		status: 'off',
		/** @type {string | null} */
		peerId: null,
		/** whether a relay holds a reservation for us, so another browser can reach us */
		online: false,
		/** @type {import('./ucep/peers.js').RelayState[]} each relay in use, and whether it holds a reservation for us */
		relays: [],
		/** @type {import('./ucep/peers.js').PeerState[]} who the node is connected to now, and how */
		peers: [],
		/** @type {string | null} */
		error: null,
		/** @type {any[]} pairings waiting for the human's word (PendingPairing) */
		pending: [],
		/** @type {any[]} the apps paired with this one (Grant) */
		grants: []
	},
	/** The AI agent on this computer that proposes drafts (agent/). */
	agent: {
		/** @type {import('@le-space/invoice/agent-link').AgentPlace | null} where the last one was */
		place: null,
		/** @type {string[]} the grants made on this way, which need no network */
		grants: [],
		/** @type {'off' | 'connecting' | 'connected'} */
		status: 'off',
		/** whether it said that it does not know this app, so only a line helps */
		needsLine: false,
		/** @type {string | null} */
		error: null
	},
	/**
	 * The address book this app is paired with as a consumer (contacts/): the
	 * draft searches it for the customer.
	 */
	contacts: {
		/** @type {import('./contacts/consumer.js').ContactsBook | null} */
		book: null,
		/** @type {'unknown' | 'reaching' | 'online' | 'offline' | 'revoked'} what the last try found */
		reach: 'unknown',
		/** while pairing: the six digits the address book's human types */
		/** @type {string | null} */
		code: null,
		pairing: false,
		/** @type {string | null} */
		error: null,
		/**
		 * the DID the address book knows this app by: the passkey's, spelled
		 * as the address book checks and shows it; null until the consumer runs
		 * @type {string | null}
		 */
		did: null,
		/**
		 * the cards of customers typed in the draft, waiting for the address
		 * book (contacts/outbox.js), oldest first
		 * @type {import('./contacts/outbox.js').WaitingCard[]}
		 */
		outbox: [],
		/** while a round of sending them runs */
		sending: false,
		/**
		 * the cards sent on this visit: id → the address book and the card's
		 * `ref`, for a draft open while its card went out
		 * @type {Record<string, { book: string, ref: string }>}
		 */
		sent: {}
	}
});

/**
 * @typedef {{ consumer: any, grants: any, signer: ReturnType<typeof import('./contacts/did-proof.js').passkeyDidSigner>, did: string }} ContactsConsumer
 * @type {{ node: any, provider: any, relays: string[], contacts: ContactsConsumer | null,
 *   places: ReturnType<typeof import('./ucep/relay-places.js').keepRelayPlaces> } | null}
 */
let ucep = null;

/** The settings key of `app.agent.place` and `app.agent.grants`. */
const AGENT_SETTING = 'localAgent';

/** @type {Awaited<ReturnType<typeof import('./agent/link.js').reachAgent>> | null} */
let agentLink = null;

/**
 * Only when an app is paired with this one, or this one with an address
 * book: either is kept in the sealed settings. An agent on this computer,
 * paired here, needs no network and does not count.
 */
async function startUcepIfPaired() {
	if (!session) return;
	const grants = await session.store.settings.list({
		where: (r) => typeof r.key === 'string' && r.key.startsWith('ucep/grant/') && r.value
	});
	const book = bookOf(await getSetting(session.store.settings, BOOK_SETTING));
	const kept = await getSetting(session.store.settings, AGENT_SETTING);
	app.agent.place = agentPlaceOf(kept?.place);
	app.agent.grants = Array.isArray(kept?.grants) ? kept.grants : [];
	// Who is paired is known before the network runs, and when it does not
	// start. Newest first: the first record of a key is the one that counts
	// (ucep/store.js).
	app.ucep.grants = grants
		.filter((record, at) => grants.findIndex((other) => other.key === record.key) === at)
		.map((record) => record.value);
	if (app.ucep.grants.some((g) => !app.agent.grants.includes(g.grantId)) || book) {
		await startUcep();
	}
}

/** The running provider, for the pairing page. */
export function currentProvider() {
	return ucep?.provider ?? null;
}

/** The node and its relays, for the addresses an invitation carries; the address book consumer. */
export function currentUcep() {
	return ucep;
}

async function refreshGrants() {
	const provider = ucep?.provider ?? agentLink?.provider;
	if (provider) app.ucep.grants = await provider.grants();
}

/** Keep where the agent is, and which of the grants there are came that way. */
async function keepAgent() {
	if (!session) return;
	app.agent.grants = app.agent.grants.filter((id) => app.ucep.grants.some((g) => g.grantId === id));
	const { place, grants } = $state.snapshot(app.agent);
	await setSetting(session.store.settings, AGENT_SETTING, { place, grants });
}

/** End the pairing with an app, also while it is offline. @param {string} grantId */
export async function revokeGrant(grantId) {
	if (!session) return;
	const peerId = app.ucep.grants.find((g) => g.grantId === grantId)?.consumerPeerId;
	// Each provider remembers what was revoked, for a command still running.
	// Neither runs while the agent is not connected: then in the store.
	await agentLink?.provider.revoke(grantId);
	await ucep?.provider.revoke(grantId);
	if (!agentLink && !ucep) {
		await collectionKeyValue(session.store.settings, 'ucep/grant/').delete(grantId);
	}
	app.ucep.grants = app.ucep.grants.filter((g) => g.grantId !== grantId);
	if (peerId && peerId === app.agent.place?.peerId) {
		await disconnectAgent();
		app.agent.place = null;
		await keepAgent();
	}
}

/**
 * Connect to the AI agent on this computer, which has said that it is ready:
 * with the line it showed, or without one to the agent paired before. Nothing
 * here goes to the internet (agent/link.js).
 *
 * @param {string} [text] the pasted line
 * @returns {Promise<boolean>}
 */
export async function connectAgent(text) {
	const current = session;
	if (!current || app.agent.status !== 'off') return false;
	app.agent.error = null;
	const line = text === undefined ? null : parseAgentLine(text);
	const place = text === undefined ? $state.snapshot(app.agent.place) : agentPlaceOf(line);
	if (!place) {
		app.agent.error = t('agent.problem.notALine');
		return false;
	}
	app.agent.status = 'connecting';
	const grantOf = () => app.ucep.grants.find((g) => g.consumerPeerId === place.peerId)?.grantId;
	const before = grantOf();
	try {
		const { reachAgent } = await import('./agent/link.js');
		const link = await reachAgent({
			seed: current.ucepSeed,
			place,
			secret: line?.secret,
			store: current.store,
			settings: () => $state.snapshot(app.settings),
			t,
			onEnd: () => {
				if (agentLink !== link) return;
				agentLink = null;
				app.agent.status = 'off';
			}
		});
		// Locked while it was connecting.
		if (session !== current) {
			await link.stop();
			return false;
		}
		agentLink = link;
		await refreshGrants();
		const grantId = grantOf();
		// A pairing made earlier through a relay stays one the app goes online for.
		if (grantId && grantId !== before) app.agent.grants.push(grantId);
		app.agent.place = place;
		await keepAgent();
		app.agent.needsLine = false;
		// Unless it went away in the meantime.
		app.agent.status = agentLink === link ? 'connected' : 'off';
		return true;
	} catch (error) {
		if (session !== current) return false;
		const { kind = 'other', message } = /** @type {any} */ (error);
		if (kind === 'other') console.warn('The agent was not connected:', message);
		await disconnectAgent();
		app.agent.needsLine ||= kind === 'stranger';
		app.agent.error = t(`agent.problem.${kind}`);
		return false;
	}
}

/** Until the person connects again. */
export async function disconnectAgent() {
	const link = agentLink;
	agentLink = null;
	app.agent.status = 'off';
	app.agent.error = null;
	await link?.stop();
}

/**
 * Start UCEP: after unlocking only when an app is paired (the relay sees this
 * device's IP address, and nobody who does not use UCEP should pay that),
 * otherwise when the person asks for it under "Verbindungen". In the
 * background: a relay that cannot be reached must not keep anybody from their
 * invoices.
 */
export async function startUcep() {
	if (!session || ucep) return;
	app.ucep.status = 'starting';
	app.ucep.error = null;
	try {
		const { startUcepNode, relayAddrs, reachable } = await import('./ucep/net.js');
		const { networkOf } = await import('./ucep/peers.js');
		const { keepRelayPlaces } = await import('./ucep/relay-places.js');
		const { createInvoiceProvider } = await import('./ucep/provider.js');
		// The trusted Le-Space relays as Aleph knows them now (ucep/net.js).
		const relays = await relayAddrs();
		const node = await startUcepNode({ seed: session.ucepSeed, relays });
		const provider = createInvoiceProvider({
			libp2p: node,
			store: session.store,
			// A plain copy: the provider clones the issuer into the record, and a
			// Svelte state proxy cannot be cloned.
			settings: () => $state.snapshot(app.settings),
			t
		});
		await provider.start();
		const contacts = await startContactsConsumer(node, session);
		// A place lost with the relay's connection is asked for again
		// (ucep/relay-places.js); at once when the browser says the network is back.
		const places = keepRelayPlaces(node, relays);
		globalThis.addEventListener?.('online', places.retryNow);
		ucep = { node, provider, relays, contacts, places };
		// cards typed in while the address book could not be reached go now, if it answers
		if (contacts && app.contacts.outbox.length) {
			import('./contacts/book.svelte.js').then((book) => book.sendIfWaiting());
		}
		app.ucep.peerId = node.peerId.toString();
		// Whether it is reachable, through which relays, and who is connected
		// now (Verbindungen shows it): libp2p updates its connections before it
		// tells its listeners. Not once the node is locked away: stopping it
		// closes its connections, and the state is already reset.
		const network = () => {
			if (ucep?.node !== node) return;
			app.ucep.online = reachable(node);
			const now = networkOf({
				relays,
				connections: node.getConnections(),
				addrs: node.getMultiaddrs()
			});
			app.ucep.relays = now.relays;
			app.ucep.peers = now.peers;
		};
		node.addEventListener('connection:open', network);
		node.addEventListener('connection:close', network);
		node.addEventListener('self:peer:update', network);
		network();
		provider.events.addEventListener('pairing:pending', (/** @type {any} */ e) => {
			app.ucep.pending = [...app.ucep.pending.filter((p) => p.id !== e.detail.id), e.detail];
		});
		provider.events.addEventListener('pairing:granted', (/** @type {any} */ e) => {
			app.ucep.pending = app.ucep.pending.filter((p) => p.peerId !== e.detail.consumerPeerId);
			refreshGrants();
		});
		provider.events.addEventListener('grant:revoked', () => refreshGrants());
		await refreshGrants();
		app.ucep.status = 'running';
	} catch (error) {
		console.error('UCEP did not start:', error);
		app.ucep.status = 'failed';
		// The one failure with words of its own: the start ran out of time
		// (ucep/net.js). "Verbindungen" offers to try again.
		app.ucep.error =
			/** @type {any} */ (error)?.name === 'UcepStartTimeoutError'
				? t('ucep.pairing.slow')
				: error instanceof Error
					? error.message
					: String(error);
	}
}

/**
 * The consumer of an address book's `contacts`, on the same node: its grant
 * bound to the passkey's DID, proved by the passkey (contacts/did-proof.js).
 * Without it the provider still runs; the draft is typed by hand.
 *
 * @param {any} node
 * @param {Session} current
 * @returns {Promise<ContactsConsumer | null>}
 */
async function startContactsConsumer(node, current) {
	try {
		const { createContactsConsumer } = await import('./contacts/consumer.js');
		const { passkeyDidSigner } = await import('./contacts/did-proof.js');
		const signer = passkeyDidSigner({
			credentialId: current.credentialId,
			rpId: rpIdOf({ credentialId: current.credentialId })
		});
		// The passkey's DID as the passkey provider spells it; `did` comes back
		// as the library binds it (contacts/consumer.js).
		const { consumer, grants, did } = createContactsConsumer({
			libp2p: node,
			settings: current.store.settings,
			label: t('contacts.label'),
			did: current.did,
			signDid: signer.signDid
		});
		await consumer.start();
		app.contacts.did = did;
		return { consumer, grants, signer, did };
	} catch (error) {
		console.error('The address book consumer did not start:', error);
		return null;
	}
}

/** @type {Session | null} */
let session = null;

/** @returns {Session['store'] | null} */
export function currentStore() {
	return session?.store ?? null;
}

/**
 * A client of the payout service at `origin` (Le-Space/invoice#88), signing
 * with the books' secp256k1 key — the key a backup's STORE is signed with,
 * whose address the service's operator allows. Null while the books are shut
 * or have no such key yet.
 *
 * @param {string} origin
 */
export function payoutClientFor(origin) {
	const key = session?.vault?.values?.alephKey;
	return key ? payoutClient({ origin, key }) : null;
}

/**
 * The client issuing registers a euro invoice with: the one the settings
 * name, while "Auch in Bitcoin zahlbar" is on; else null.
 */
export function issuingPayout() {
	const payout = app.settings?.payout;
	return payout?.bitcoin ? payoutClientFor(payout.origin) : null;
}

/**
 * Close a payment page with the service it was registered with — not the
 * one the settings name now, which may have changed since.
 *
 * @param {{ service: string, token: string }} page
 */
export async function closePaymentPage(page) {
	const client = payoutClientFor(page.service);
	if (!client) throw new Error(t('payout.locked'));
	const closed = await client.cancel(page.token);
	const invoice = app.invoices.find((i) => i.paymentPage?.token === page.token);
	if (invoice && closed.state === 'cancelled') {
		app.paymentPages[invoice.id] = {
			asking: false,
			error: null,
			page: { state: 'cancelled', settledAt: null, transactions: [] }
		};
	}
	return closed;
}

/**
 * Ask the payout service whether this invoice's payment page was paid; a
 * payment it confirms is kept beside the invoice. Never throws: what went
 * wrong is in `app.paymentPages`, and the invoice stays as it was.
 *
 * @param {string} id
 */
export async function checkPaymentPage(id) {
	const asked = session;
	const invoice = app.invoices.find((i) => i.id === id);
	if (!asked || !invoice?.paymentPage || app.paymentPages[id]?.asking) return;
	const client = payoutClientFor(invoice.paymentPage.service);
	if (!client) return;
	const page = app.paymentPages[id]?.page ?? null;
	app.paymentPages[id] = { asking: true, error: null, page };
	try {
		const answer = await askPaymentPage(asked.store, $state.snapshot(invoice), client);
		if (session === asked) app.paymentPages[id] = { asking: false, error: null, page: answer };
	} catch (error) {
		const code = error instanceof PayoutError ? error.code : 'UNREACHABLE';
		if (session === asked) app.paymentPages[id] = { asking: false, error: code, page };
	}
	// A payment reported while it was being asked waited for this.
	if (session === asked) settlePaymentPages();
}

/**
 * Ask about every invoice with a payment page nobody has paid yet, one after
 * the other: the service takes one request a second from a key, and an invoice
 * issued meanwhile must not wait behind all of them. A service that cannot be
 * reached is not asked about the rest.
 */
async function checkPaymentPages() {
	const asked = session;
	const waiting = app.invoices.filter((invoice) => isAwaitingPaymentPage(invoice));
	/** @type {string[]} services that did not answer */
	const away = [];
	for (const { id, paymentPage } of waiting) {
		if (session !== asked) return;
		if (away.includes(paymentPage.service)) continue;
		await checkPaymentPage(id);
		if (app.paymentPages[id]?.error === 'UNREACHABLE') away.push(paymentPage.service);
	}
}

/** How long a page the service could not close waits until the app asks again by itself. */
const PAGE_RETRY_MS = 5 * 60_000;
/**
 * The steps that were taken and did not get there, as `<invoice id>:<step>`:
 * they wait for the timer, the button or the next unlocking, not for the next
 * change of the books.
 * @type {Record<string, true>}
 */
let stepsWaiting = {};
/** @type {ReturnType<typeof setTimeout> | null} */
let pageRetry = null;
/** The session whose pages are being gone through. @type {Session | null} */
let takingSteps = null;

/** What the service has to be told about this invoice's page, or null. @param {any} invoice */
export const pageStepOf = (invoice) =>
	paymentPageStep(invoice, Boolean(app.closedPages[invoice?.id]));

/**
 * Tell the payout service that an invoice was paid another way, so that its
 * page closes, or that it was not after all. Never throws, like
 * `checkPaymentPage`; the invoice and its payments stay as they are.
 *
 * @param {string} id
 * @param {import('./payment-page.js').PaymentPageStep | null} [step] what the books call for, unless given
 */
export async function settlePaymentPage(id, step) {
	const asked = session;
	const invoice = app.invoices.find((i) => i.id === id);
	const next = step ?? pageStepOf(invoice);
	if (!asked || !invoice?.paymentPage || !next || app.paymentPages[id]?.asking) return;
	const waiting = `${id}:${next}`;
	stepsWaiting[waiting] = true;
	const client = payoutClientFor(invoice.paymentPage.service);
	if (!client) return;
	const page = app.paymentPages[id]?.page ?? null;
	app.paymentPages[id] = { asking: true, error: null, page };
	try {
		const done = await takePaymentPageStep(asked.store, $state.snapshot(invoice), client, next);
		if (session !== asked) return;
		app.paymentPages[id] = { asking: false, error: null, page: done.page };
		if (done.closed) app.closedPages[id] = true;
		else delete app.closedPages[id];
		if (done.closed || next === 'reopen') delete stepsWaiting[waiting];
		else retryPagesLater();
	} catch (error) {
		if (session !== asked) return;
		const code = error instanceof PayoutError ? error.code : 'UNREACHABLE';
		app.paymentPages[id] = { asking: false, error: code, page };
		retryPagesLater();
	}
}

/**
 * Every page the books say should be closed or open again, one after the
 * other. A service that is away, or too old to know the step, is not asked
 * about the rest.
 */
async function settlePaymentPages() {
	const asked = session;
	if (!asked || takingSteps === asked) return;
	takingSteps = asked;
	/** @type {Record<string, string>} service → why it is not asked again */
	const away = {};
	try {
		for (;;) {
			const invoice = app.invoices.find((i) => {
				const step = pageStepOf(i);
				return step && !stepsWaiting[`${i.id}:${step}`] && !app.paymentPages[i.id]?.asking;
			});
			if (!invoice || session !== asked) break;
			const { id, paymentPage } = invoice;
			const why = away[paymentPage.service];
			if (why) {
				stepsWaiting[`${id}:${pageStepOf(invoice)}`] = true;
				app.paymentPages[id] = {
					asking: false,
					error: why,
					page: app.paymentPages[id]?.page ?? null
				};
				continue;
			}
			await settlePaymentPage(id);
			const error = app.paymentPages[id]?.error;
			if (error === 'UNREACHABLE' || error === 'NOT_FOUND') away[paymentPage.service] = error;
		}
	} finally {
		if (takingSteps === asked) takingSteps = null;
	}
}

/** Try what did not get there again in a while, as long as these books are open. */
function retryPagesLater() {
	if (pageRetry) return;
	const asked = session;
	pageRetry = setTimeout(() => {
		pageRetry = null;
		if (session !== asked) return;
		stepsWaiting = {};
		settlePaymentPages();
	}, PAGE_RETRY_MS);
}

/**
 * The vault's slots, each named after the passkey this browser keeps for it.
 * A slot whose passkey is kept nowhere here still counts, without a name.
 */
async function refreshKeys() {
	if (!session) {
		app.keys = [];
		return;
	}
	const stored = listStoredPasskeys();
	/** @type {Record<string, { credentialId: string, label: string }>} */
	const byKid = {};
	for (const passkey of stored) {
		byKid[await slotIdFor(passkey.credential.rawCredentialId)] = passkey;
	}
	app.keys = booksSlotIds(session.vault).map((kid) => {
		const passkey = byKid[kid];
		return {
			kid,
			credentialId: passkey?.credentialId ?? null,
			label: passkey?.label ?? null,
			current: passkey?.credentialId === session?.credentialId
		};
	});
}

/** @param {unknown} error */
const message = (error) => (error instanceof Error ? error.message : String(error));

/**
 * One more passkey for these books — a second security key, say. Two
 * ceremonies on the new key: creating it, and the PRF answer its slot is
 * sealed with. The books stay open throughout.
 *
 * @param {string} label shown in the passkey picker and in the list
 */
export async function addKey(label) {
	if (!session || app.keysStatus !== 'idle') return;
	app.keysStatus = 'adding';
	app.keysError = null;
	try {
		const name = label.trim() || t('keys.defaultLabel');
		const credential = await makePasskey({ userId: passkeyAccountName(name), displayName: name });
		const prfOutput = await readPrfOutput(credential);
		session.vault = await addBooksSlot(session.vault, {
			prfOutput,
			rawCredentialId: credential.rawCredentialId
		});
		rememberPasskey(credential, name);
		await refreshKeys();
	} catch (error) {
		console.error('adding a key failed:', error);
		app.keysError = message(error);
	} finally {
		app.keysStatus = 'idle';
	}
}

/**
 * A passkey no longer opens these books, and the vault is renewed
 * (books-vault.js `renewBooksVault`): a new vault key, a new backup key and a
 * new Aleph key, with a slot for every passkey that stays. Not the last one,
 * and not the one that unlocked them now: nobody can lock themselves out here.
 *
 * The passkey that unlocked needs no prompt; every other one that stays is
 * asked once, so it gets its slot in the new vault. One this browser does not
 * keep cannot be asked, and nothing changes. The new Aleph key needs the
 * paying account's grant, and the old one's grant should be taken back: the
 * backup section shows both commands.
 *
 * @param {string} kid the slot id of the passkey to remove (`app.keys[].kid`)
 */
export async function removeKey(kid) {
	if (!session || app.keysStatus !== 'idle') return;
	const current = await slotIdFor(session.vault.slot.rawCredentialId);
	if (kid === current) {
		app.keysError = t('keys.notCurrent');
		return;
	}
	app.keysStatus = 'removing';
	app.keysError = null;
	try {
		/** @type {Record<string, { credentialId: string, label: string, credential: any }>} */
		const byKid = {};
		for (const passkey of listStoredPasskeys()) {
			byKid[await slotIdFor(passkey.credential.rawCredentialId)] = passkey;
		}
		const staying = booksSlotIds(session.vault).filter((k) => k !== kid && k !== current);
		if (staying.some((k) => !byKid[k])) throw new Error(t('keys.cannotAsk'));
		const others = [];
		for (const k of staying) {
			const { label, credential } = byKid[k];
			app.keysConfirming = label;
			others.push({
				prfOutput: await readPrfOutput(credential),
				rawCredentialId: credential.rawCredentialId
			});
		}
		app.keysConfirming = null;
		const oldAddress = session.vault.values.alephKey
			? await backupAddressOf(session.vault.values.alephKey)
			: null;
		session.vault = await renewBooksVault(session.vault, { remove: kid, others });
		if (byKid[kid]) forgetPasskey(byKid[kid].credentialId);
		if (oldAddress) await retireAddress(session.store.settings, oldAddress);
		await refreshKeys();
		await refreshBackup();
	} catch (error) {
		console.error('removing a key failed:', error);
		app.keysError = message(error);
	} finally {
		app.keysStatus = 'idle';
		app.keysConfirming = null;
	}
}

/** The backup's state: this key's address, the paying account, its grant and credits, the backups made. */
export async function refreshBackup() {
	if (!session) return;
	const { values } = session.vault;
	const settings = session.store.settings;
	app.backup.address = values.alephKey ? await backupAddressOf(values.alephKey) : null;
	app.backup.owner = await loadBackupOwner(settings);
	app.backup.history = await loadBackups(settings);
	app.backup.granted = null;
	app.backup.credits = null;
	const retired = await loadRetired(settings);
	app.backup.retired = retired.map((entry) => entry.address);
	const { owner, address } = app.backup;
	if (!owner || !address) return;
	const [granted, credits, ...stillAllowed] = await Promise.allSettled([
		isGranted({ owner, address }),
		creditsOf({ owner }),
		...retired.map((entry) => isGranted({ owner, address: entry.address }))
	]);
	app.backup.granted = granted.status === 'fulfilled' ? granted.value : null;
	app.backup.credits = credits.status === 'fulfilled' ? credits.value : null;
	// A retired key whose grant is gone needs nothing more; one Aleph could not
	// be asked about stays in the list.
	const keep = retired.filter(
		(_, i) => stillAllowed[i].status !== 'fulfilled' || stillAllowed[i].value === true
	);
	if (keep.length !== retired.length) await keepRetired(settings, keep);
	app.backup.retired = keep.map((entry) => entry.address);
}

/** @param {string} address the paying account's */
export async function setBackupOwner(address) {
	if (!session) return;
	app.backup.error = null;
	if (!isAddress(address)) {
		app.backup.error = t('backup.ownerInvalid');
		return;
	}
	await saveBackupOwner(session.store.settings, address);
	await refreshBackup();
}

/**
 * "Jetzt sichern": the file built in this browser, uploaded from it, and kept
 * by a STORE this browser signs for the paying account.
 */
export async function backUpNow() {
	if (!session || app.backup.step) return;
	const opened = session.vault;
	const { values, vault } = opened;
	const owner = app.backup.owner;
	if (!owner || !values.backupKey || !values.alephKey) return;
	app.backup.error = null;
	app.backup.made = null;
	const { at, name } = backupMoment();
	try {
		app.backup.step = 'packing';
		const built = await buildBackup({
			databases: session.store.databases(),
			vault: vault,
			backupKey: values.backupKey,
			appVersion: appRelease(),
			now: () => at,
			onProgress: (/** @type {any} */ p) => {
				if (p.stage === 'database') {
					app.backup.progress = { name: p.name, index: p.index, total: p.total };
				} else app.backup.step = 'sealing';
			}
		});
		app.backup.progress = null;
		const kept = await keepBackup({
			bytes: built.bytes,
			name,
			owner,
			alephKey: values.alephKey,
			onStep: (step) => (app.backup.step = step)
		});
		/** @type {import('./backup.js').BackupRecord} */
		const record = {
			at: at.toISOString(),
			cid: kept.cid,
			size: built.bytes.length,
			status: kept.status,
			itemHash: kept.itemHash,
			owner,
			sender: kept.sender,
			entries: Object.fromEntries(
				built.manifest.metadata.databases.map((/** @type {any} */ d) => [
					d.collection,
					d.entryCount
				])
			),
			// The passkeys that open this one: the slots of the vault in front.
			slots: booksSlotIds(opened)
		};
		app.backup.history = await rememberBackup(session.store.settings, record);
		app.backup.made = record;
	} catch (error) {
		console.error('the backup failed:', error);
		app.backup.error =
			error instanceof BackupRefusedError
				? error.kind === 'credits'
					? t('backup.refusedCredits', {
							credits: Number(error.reason.credits).toLocaleString('de-DE'),
							required: Number(error.reason.required).toLocaleString('de-DE')
						})
					: t('backup.refused', { code: String(error.reason.errorCode ?? '?') })
				: t('backup.failed', { error: message(error) });
	} finally {
		app.backup.step = '';
		app.backup.progress = null;
	}
	// What a backup costs shows on the account's credits.
	if (app.backup.owner) {
		app.backup.credits = await creditsOf({ owner: app.backup.owner }).catch(
			() => app.backup.credits
		);
	}
}

export async function refresh() {
	if (!session || !app.did) return;
	const [invoices, customers, stored, closed] = await Promise.all([
		session.store.invoices.list(),
		session.store.customers.list(),
		getSetting(session.store.settings, SETTINGS_KEY),
		closedPages(session.store.settings)
	]);
	app.closedPages = closed;
	app.invoices = foldCancellations(
		invoices.map((invoice) => /** @type {any} */ (upgradeInvoice(invoice)))
	);
	app.customers = customers;
	app.settings = normaliseInvoiceSettings(stored, app.did);
	app.contacts.book = bookOf(await getSetting(session.store.settings, BOOK_SETTING));
	app.contacts.outbox = await waitingCards(session.store.settings);
}

/** @type {ReturnType<typeof setTimeout> | null} */
let pending = null;
function scheduleRefresh() {
	if (pending) return;
	pending = setTimeout(() => {
		pending = null;
		// A payment reported or entered by hand may be what changed. Not awaited by
		// anybody: recording it is done, whatever the payout service does.
		refresh().then(settlePaymentPages);
	}, 50);
}

/** @param {any} credential */
async function unlockWith(credential) {
	// Loaded lazily: Helia, libp2p and OrbitDB are most of the bundle, and the
	// onboarding screen needs none of them.
	const { startSession } = await import('./node.js');
	session = await startSession(credential);
	app.did = session.did;
	app.paymentPages = {};
	stepsWaiting = {};
	// The passkey that unlocked is the one the button uses next time.
	makeDefaultPasskey(session.credentialId);
	await refreshKeys();
	watchStore();
	await refresh();
	installE2EHooks();
	// Not awaited: the books are open, whatever the relay does.
	startUcepIfPaired();
	settlePaymentPages().then(checkPaymentPages);
}

/** Refresh the pages when the books change — again after a restore reopened the store. */
function watchStore() {
	if (!session) return;
	for (const name of /** @type {const} */ (['invoices', 'customers', 'settings'])) {
		session.store[name].onChange(scheduleRefresh);
	}
}

/**
 * @param {() => Promise<any>} getCredential
 * @param {string} nothingFound shown when the credential step finds nothing
 */
async function run(getCredential, nothingFound) {
	app.status = 'starting';
	app.error = null;
	try {
		const credential = await getCredential();
		if (!credential) throw new Error(nothingFound);
		await unlockWith(credential);
		app.status = 'ready';
	} catch (error) {
		console.error('unlock failed:', error);
		app.status = 'error';
		app.error = error instanceof Error ? error.message : String(error);
	}
}

/** @param {string} label shown in the passkey picker; identifies nothing */
export function createPasskey(label) {
	const name = label.trim() || 'Le Space Rechnungen';
	return run(() => {
		keepDefaultAside();
		return createPasskeyCredential({ userId: passkeyAccountName(name), displayName: name });
	}, t('onboarding.createFailed'));
}

/**
 * @param {{ ownSite?: boolean }} [options] `ownSite`: a passkey made on this site
 *   before the app used Belege's (relying-party.js)
 */
export function restorePasskey({ ownSite = false } = {}) {
	return run(async () => {
		keepDefaultAside();
		const credential = await restorePasskeyCredential({ ownSite });
		if (!credential) return null;
		// An empty device looks for a backup before it makes new books
		// (Le-Space/invoice#28): unlocking a passkey this browser has no books for
		// would start empty ones. A removed passkey is turned away as before.
		const here = await booksHereFor(credential.rawCredentialId);
		if (!here.slot && !here.removed && !window.confirm(t('onboarding.noBooksHere'))) {
			forgetPasskey(credential.credentialId);
			throw new Error(t('onboarding.noNewBooks'));
		}
		return credential;
	}, t('onboarding.restoreFailed'));
}

/**
 * "Bücher aus einer Sicherung holen": on an empty device, with nothing but the
 * paying account's address and a passkey registered for the books. The
 * account's backups are listed on Aleph; the passkey is fetched from its
 * authenticator (two touches); the newest backup whose vault has a slot for it
 * is fetched, its vault put into this browser, the books unlocked as usual
 * (one touch) and the backup put back into them.
 *
 * @param {string} ownerAddress
 */
export async function restoreFromBackup(ownerAddress) {
	if (app.status === 'starting') return;
	app.status = 'starting';
	app.error = null;
	app.restore = { step: 'searching', found: null, done: null };
	/** @type {string | null} */
	let installed = null;
	let unlocked = false;
	/** @type {any} the passkey restored from its authenticator for this */
	let credential = null;
	try {
		if (!isAddress(ownerAddress)) throw new Error(t('restore.ownerInvalid'));
		const { toChecksumAddress } = await import('./aleph-signer.js');
		const stores = await findBackups({ owner: toChecksumAddress(ownerAddress.trim()) });
		app.restore.found = stores.length;
		if (stores.length === 0) throw new Error(t('restore.none'));

		app.restore.step = 'passkey';
		keepDefaultAside();
		credential = await restorePasskeyCredential();
		if (!credential) throw new Error(t('onboarding.restoreFailed'));

		app.restore.step = 'fetching';
		const { picked, unreachable } = await pickBackup({
			stores,
			rawCredentialId: credential.rawCredentialId
		});
		if (!picked) {
			throw new Error(
				unreachable === stores.length ? t('restore.unreachable') : t('restore.noSlot')
			);
		}
		// The vault comes along only into a browser without books for this
		// passkey; where it has them, they open as they are, and the backup —
		// perhaps from before a passkey was removed — opens with its own key.
		if (!(await booksHereFor(credential.rawCredentialId)).slot) {
			const placed = installBooksVault(picked.vault);
			if (placed.installed) installed = placed.id;
		}

		app.restore.step = 'unlocking';
		await unlockWith(credential);
		unlocked = true;
		installed = null; // the books are open: the vault stays

		app.restore.step = 'restoring';
		const opened = /** @type {Session} */ (session);
		const { backupKey } = await valuesOfVault(picked.vault, opened.vault.slot);
		const restored = await opened.restoreBackup(picked.bytes, { backupKey });
		watchStore();
		// The backup the books came back from: in the list, as if made here, so
		// Einstellungen → Sicherung names it. It cannot carry its own record.
		const settings = /** @type {Session} */ (session).store.settings;
		if (!(await loadBackups(settings)).some((r) => r.itemHash === picked.store.itemHash)) {
			await rememberBackup(settings, {
				at: picked.at,
				cid: picked.cid,
				size: picked.bytes.length,
				status: 'processed',
				itemHash: picked.store.itemHash,
				owner: picked.store.owner,
				sender: picked.store.sender,
				entries: Object.fromEntries(
					restored.manifest.metadata.databases.map((/** @type {any} */ d) => [
						d.collection,
						d.entryCount
					])
				),
				slots: booksSlotIds({ vault: picked.vault })
			});
		}
		await refresh();
		app.restore.done = { at: picked.at };
		app.status = 'ready';
	} catch (error) {
		console.error('restoring from a backup failed:', error);
		if (installed) uninstallBooksVault(installed);
		// Opened, but not put back: shut again. The vault stays, so trying again
		// opens the same books and merges once more.
		if (unlocked) await lock();
		// Not opened: a passkey with no books here is not kept, or "Entsperren"
		// would start empty ones without asking (as restorePasskey declined).
		else if (credential) {
			const here = await booksHereFor(credential.rawCredentialId);
			if (!here.slot && !here.removed) forgetPasskey(credential.credentialId);
		}
		app.status = 'error';
		app.error = error instanceof Error ? error.message : String(error);
	} finally {
		app.restore.step = '';
	}
}

/**
 * @param {string} [credentialId] one of `listStoredPasskeys()`; the default when omitted
 */
export function unlockStoredPasskey(credentialId) {
	return run(
		async () =>
			credentialId
				? (listStoredPasskeys().find((p) => p.credentialId === credentialId)?.credential ?? null)
				: loadStoredPasskeyCredential(),
		t('onboarding.unlockFailed')
	);
}

/** Close the store and forget the session: the keys go with it. */
export async function lock() {
	const closing = session;
	const closingUcep = ucep;
	const closingAgent = agentLink;
	session = null;
	ucep = null;
	agentLink = null;
	if (pageRetry) clearTimeout(pageRetry);
	pageRetry = null;
	app.agent = { place: null, grants: [], status: 'off', needsLine: false, error: null };
	app.ucep = {
		status: 'off',
		peerId: null,
		online: false,
		relays: [],
		peers: [],
		error: null,
		pending: [],
		grants: []
	};
	app.contacts = {
		book: null,
		reach: 'unknown',
		code: null,
		pairing: false,
		error: null,
		did: null,
		outbox: [],
		sending: false,
		sent: {}
	};
	if (closingUcep) {
		globalThis.removeEventListener?.('online', closingUcep.places.retryNow);
		closingUcep.places.stop();
	}
	await closingAgent?.stop().catch(() => {});
	closingUcep?.contacts?.signer.clear();
	await closingUcep?.contacts?.consumer.stop().catch(() => {});
	await closingUcep?.provider.stop().catch(() => {});
	await closingUcep?.node.stop().catch(() => {});
	app.status = 'locked';
	app.did = null;
	app.invoices = [];
	app.closedPages = {};
	app.customers = [];
	app.settings = null;
	app.keys = [];
	app.keysError = null;
	app.restore = { step: '', found: null, done: null };
	app.backup = {
		address: null,
		owner: null,
		granted: null,
		credits: null,
		history: [],
		retired: [],
		step: '',
		progress: null,
		error: null,
		made: null
	};
	await closing?.stop();
}

/**
 * A dev/E2E-only hook: the test reads the DID and the secrets to look for them
 * on disk.
 */
function installE2EHooks() {
	if (!(import.meta.env.DEV || import.meta.env.VITE_E2E === 'true')) return;
	/** @param {Uint8Array} bytes */
	const hex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
	/** @type {any} */ (window).__invoiceE2E = {
		did: () => app.did,
		identityHash: () => session?.identityHash,
		booksDid: () => session?.booksDid,
		peerId: () => session?.peerId,
		ucepPeerId: () => app.ucep.peerId,
		ucepOnline: () => app.ucep.online,
		// what a changed network does to the UCEP node: every connection closes
		ucepLoseConnections: async () => {
			const connections = ucep?.node.getConnections() ?? [];
			await Promise.all(connections.map((/** @type {any} */ c) => c.close().catch(() => {})));
		},
		secrets: () => {
			const s = session?.secretsForE2E;
			return s
				? {
						databaseKey: hex(s.databaseKey),
						peerKey: hex(s.peerKey),
						ucepSeed: hex(s.ucepSeed),
						booksSecret: hex(s.booksSecret),
						backupKey: hex(s.backupKey),
						alephKey: hex(s.alephKey)
					}
				: null;
		}
	};
}
