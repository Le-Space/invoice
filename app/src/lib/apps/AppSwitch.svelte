<script>
	// The app switch in the header (constellation.js), wired to this app: what
	// it shows comes from model.js, what the person does goes to the pairing
	// code that is there already (Verbindungen keeps everything technical).
	//
	// It starts no network by itself. While the panel is open and the network
	// runs, it looks whether the paired apps are there.
	import { untrack } from 'svelte';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { t } from '#lib/i18n/index.js';
	import { app, currentProvider, currentUcep, startUcep } from '#lib/session.svelte.js';
	import { defineAppConstellation } from './constellation.js';
	import { LOOKS, switchState } from './model.js';

	defineAppConstellation();

	/** @type {import('./constellation.js').AppConstellation | undefined} */
	let element = $state();
	let open = $state(false);
	/** @type {Record<string, 'looking' | 'away' | 'here'>} */
	let found = $state({});
	/**
	 * Paired apps that were connected when last seen: one that leaves is looked for again.
	 * @type {Record<string, true>}
	 */
	const wasHere = {};
	/** @type {Record<string, number>} how often each was looked for since the panel opened */
	let looks = {};
	/** An app that hangs up after every call is not called for ever. */
	const CALLS = 3;
	/** @type {Record<string, 'approved' | 'wrong' | 'gone'>} */
	let answers = $state({});

	let shown = $derived(switchState({ ucep: app.ucep, contacts: app.contacts, found, answers }, t));

	const self = { name: t('app.name'), ...LOOKS.self };
	/** @type {import('./constellation.js').Texts} */
	const texts = {
		button: t('apps.button'),
		heading: t('apps.heading'),
		close: t('apps.close'),
		back: t('apps.back'),
		asking: t('apps.asking'),
		asks: t('apps.sections.asks'),
		paired: t('apps.sections.paired'),
		possible: t('apps.sections.possible'),
		off: t('apps.network.off'),
		starting: t('apps.network.starting'),
		failed: t('apps.network.failed'),
		retry: t('apps.network.retry'),
		words: {
			here: t('apps.words.here'),
			away: t('apps.words.away'),
			looking: t('apps.words.looking'),
			unknown: t('apps.words.unknown'),
			possible: t('apps.words.possible'),
			asks: t('apps.words.asks'),
			ended: t('apps.words.ended')
		},
		asksIntro: t('apps.asks.intro'),
		code: t('apps.asks.code'),
		approve: t('apps.asks.approve'),
		decline: t('apps.asks.decline'),
		approved: t('apps.answer.approved'),
		connect: t('apps.connect'),
		disconnect: t('apps.disconnect'),
		open: t('apps.open'),
		saidAsks: t('apps.said.asks'),
		saidHere: t('apps.said.here')
	};

	const connected = (/** @type {string} */ peer) => app.ucep.peers.some((p) => p.id === peer);

	/** @param {string} id @param {string} peer */
	async function look(id, peer) {
		looks[peer] = (looks[peer] ?? 0) + 1;
		found[peer] = 'looking';
		let there;
		if (id === 'contacts') {
			const { checkContacts } = await import('#lib/contacts/book.svelte.js');
			there = await checkContacts();
		} else {
			const ucep = currentUcep();
			const { reachPeer } = await import('#lib/ucep/reach.js');
			there = ucep ? await reachPeer(ucep.node, ucep.relays, peer) : false;
		}
		found[peer] = there ? 'here' : 'away';
	}

	// An app connected now needs no looking for. Once it is gone, what was
	// found while it was there says nothing any more: it is looked for again,
	// and until then only known to be paired. Without a relay nobody can be
	// reached, which says nothing about them.
	$effect(() => {
		const online = open && app.ucep.status === 'running' && app.ucep.online;
		const peers = Object.entries(shown.peers).map(([id, peer]) => ({
			id,
			peer,
			here: connected(peer)
		}));
		untrack(() => {
			for (const { id, peer, here } of peers) {
				const left = wasHere[peer] && !here;
				if (here) wasHere[peer] = true;
				else delete wasHere[peer];
				if ((here || left) && found[peer] !== 'looking') delete found[peer];
				if (!here && online && found[peer] === undefined && (looks[peer] ?? 0) < CALLS) {
					void look(id, peer);
				}
			}
		});
	});

	/** Opened again: what was found last time is old. */
	function opened() {
		for (const [peer, what] of Object.entries(found)) if (what !== 'looking') delete found[peer];
		looks = {};
		open = true;
	}

	/** @param {CustomEvent<{ id: string }>} event */
	function connect({ detail }) {
		const box = detail.id === 'contacts' ? 'adressbuch' : 'einladung';
		// the page shows where to go on: the panel would cover it
		element?.close();
		// eslint-disable-next-line svelte/no-navigation-without-resolve -- resolved, plus the box's anchor
		goto(`${resolve('/verbindungen')}#${box}`);
	}

	/** @param {CustomEvent<{ id: string }>} event */
	async function disconnect({ detail }) {
		if (detail.id === 'contacts') {
			const { disconnectContacts } = await import('#lib/contacts/book.svelte.js');
			await disconnectContacts();
		} else await currentProvider()?.revoke(shown.grants[detail.id]);
	}

	/** @param {CustomEvent<{ id: string, code: string }>} event */
	async function approve({ detail }) {
		const id = shown.asks[detail.id];
		// what the last code gave says nothing about this one
		delete answers[id];
		try {
			await currentProvider()?.approve(id, { code: detail.code });
			answers[id] = 'approved';
		} catch (error) {
			// no digits at all is also a code that differs
			const wrong = !detail.code || /** @type {any} */ (error)?.code === 'PAIRING_DENIED';
			answers[id] = wrong ? 'wrong' : 'gone';
		}
	}

	/** @param {CustomEvent<{ id: string }>} event */
	async function decline({ detail }) {
		const id = shown.asks[detail.id];
		await currentProvider()?.deny(id);
		app.ucep.pending = app.ucep.pending.filter((pending) => pending.id !== id);
	}
</script>

<app-constellation
	bind:this={element}
	network={shown.network}
	apps={shown.apps}
	{self}
	{texts}
	onopened={opened}
	onclosed={() => (open = false)}
	onconnect={connect}
	ondisconnect={disconnect}
	onapprove={approve}
	ondecline={decline}
	onretry={startUcep}
	data-testid="apps"
></app-constellation>
