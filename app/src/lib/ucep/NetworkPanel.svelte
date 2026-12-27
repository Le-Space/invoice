<script>
	// Verbindungen → Diese App: the relays the UCEP node uses and whether each
	// holds a reservation for it, then the peers connected now and how each is
	// reached (peers.js). Live: session.svelte.js updates `app.ucep.relays` and
	// `app.ucep.peers` on every libp2p event that changes them. Shown only while
	// UCEP runs. Never another peer's address; a relay's name may show.
	import { t } from '#lib/i18n/index.js';
	import { app } from '#lib/session.svelte.js';
	import { shortHost } from './peers.js';

	/** @type {Record<import('./peers.js').RelayState['state'], string>} */
	const dot = {
		reserved: 'bg-success',
		connected: 'bg-data',
		away: 'bg-faint/40'
	};

	/**
	 * Who a peer is, where the app knows it: a relay, a paired app by its
	 * name, the address book; else nothing but its short id.
	 *
	 * @param {import('./peers.js').PeerState} peer
	 */
	function nameOf(peer) {
		if (peer.relay) return t('ucep.network.relay');
		const grant = app.ucep.grants.find((g) => g.consumerPeerId === peer.id);
		if (grant) return grant.label || t('ucep.pairing.unnamed');
		const book = app.contacts.book;
		if (book?.peerId === peer.id) return book.name || t('ucep.network.book');
		return '';
	}

	/** @param {import('./peers.js').ConnectionKind[]} kinds */
	const kindsText = (kinds) => kinds.map((kind) => t(`ucep.network.kind.${kind}`)).join(', ');

	const label = 'text-xs font-medium text-faint';
</script>

<div class="space-y-4 border-t border-border pt-3" data-testid="ucep-network">
	<div class="space-y-1.5">
		<h3 class={label}>{t('ucep.network.relays')}</h3>
		{#if app.ucep.relays.length === 0}
			<p class="text-sm text-faint" data-testid="ucep-no-relay">{t('ucep.network.noRelay')}</p>
		{:else}
			<ul class="space-y-1">
				{#each app.ucep.relays as relay (relay.addr)}
					<li
						class="flex min-w-0 flex-wrap items-center gap-x-2 text-sm"
						data-testid="ucep-relay"
						data-state={relay.state}
					>
						<span class="size-2 shrink-0 rounded-full {dot[relay.state]}" aria-hidden="true"></span>
						<span class="min-w-0 truncate text-heading" title={relay.host || relay.id}
							>{shortHost(relay.host) || relay.short}</span
						>
						<span class="text-xs text-faint">{t(`ucep.network.relayState.${relay.state}`)}</span>
					</li>
				{/each}
			</ul>
			<p class="text-xs text-faint">{t('ucep.network.relaysHint')}</p>
		{/if}
	</div>

	<div class="space-y-1.5">
		<h3 class={label} data-testid="ucep-peer-count" data-count={app.ucep.peers.length}>
			{t('ucep.network.peers', { count: app.ucep.peers.length })}
		</h3>
		{#if app.ucep.peers.length === 0}
			<p class="text-sm text-faint">{t('ucep.network.noPeers')}</p>
		{:else}
			<ul class="divide-y divide-border">
				{#each app.ucep.peers as peer (peer.id)}
					{@const name = nameOf(peer)}
					<li
						class="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 py-1.5 text-sm"
						data-testid="ucep-peer"
						data-kind={peer.kind}
						data-relay={peer.relay}
					>
						<span class="flex min-w-0 items-center gap-2">
							{#if name}<span class="truncate text-heading">{name}</span>{/if}
							<code class="font-mono text-xs text-faint" title={peer.id}>{peer.short}</code>
						</span>
						<span class="text-xs text-text"
							>{t(`ucep.network.kind.${peer.kind}`)}{#if peer.also.length > 0}<span
									class="text-faint"
								>
									· {t('ucep.network.also', { kinds: kindsText(peer.also) })}</span
								>{/if}</span
						>
					</li>
				{/each}
			</ul>
		{/if}
	</div>
</div>
