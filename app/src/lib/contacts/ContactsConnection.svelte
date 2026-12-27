<script>
	// Verbindungen → Adressbuch: pair this app with an address book that offers
	// `contacts` (contacts/consumer.js), show what it granted and the cards that
	// wait for it (outbox.js), disconnect.
	import { t } from '#lib/i18n/index.js';
	import { app } from '#lib/session.svelte.js';
	import {
		checkContacts,
		disconnectContacts,
		downloadBillingTemplate,
		pairContacts
	} from './book.svelte.js';
	import { REQUESTED_SCOPES, SCOPES } from './cards.js';
	import { DEFAULT_CONTACTS_URL } from './keys.js';
	import WaitingCards from './WaitingCards.svelte';

	let text = $state('');
	let busy = $state(false);

	let book = $derived(app.contacts.book);
	let canRead = $derived(Boolean(book?.scopes.includes(SCOPES.read)));
	let canFormLink = $derived(Boolean(book?.scopes.includes(SCOPES.formLink)));
	/** What the app asks for and this grant lacks: connecting again gives it. */
	let missing = $derived(
		book ? REQUESTED_SCOPES.filter((scope) => !book.scopes.includes(scope)) : []
	);

	/** A scope's name for the person. @param {string} scope */
	function scopeName(scope) {
		const key = Object.entries(SCOPES).find(([, name]) => name === scope)?.[0];
		return key ? t(`contacts.pair.scopeNames.${key}`) : scope;
	}
	let openUrl = $derived(book?.publicUrl ?? DEFAULT_CONTACTS_URL);

	async function connect() {
		if (await pairContacts(text)) text = '';
	}

	async function disconnect() {
		busy = true;
		try {
			await disconnectContacts();
		} finally {
			busy = false;
		}
	}

	/** @param {string} iso */
	const when = (iso) => new Date(iso).toLocaleString('de-DE');

	const box = 'space-y-3 rounded-lg border border-border bg-surface p-4';
	const heading = 'text-sm font-medium text-heading';
	const primary =
		'rounded-md bg-coral-700 px-4 py-2 text-sm font-medium text-white hover:bg-coral-800 disabled:opacity-50';
	const secondary =
		'rounded-md border border-border bg-surface px-3 py-1.5 text-sm text-heading hover:bg-surface-2 disabled:opacity-50';
	const reachClass = {
		online: 'bg-success/15 text-success',
		revoked: 'bg-danger/15 text-danger',
		offline: 'bg-data-100 text-data-800',
		reaching: 'bg-data-100 text-data-800',
		unknown: 'bg-data-100 text-data-800'
	};
</script>

<div class="{box} scroll-mt-4" id="adressbuch" data-testid="contacts-connection">
	<h2 class={heading}>{t('contacts.pair.heading')}</h2>
	<p class="text-sm text-text">{t('contacts.pair.intro')}</p>
	{#if app.contacts.did}
		<p class="text-xs text-faint">
			{t('contacts.pair.did')}
			<span class="font-mono break-all text-text" data-testid="contacts-did"
				>{app.contacts.did}</span
			>
		</p>
	{/if}

	{#if book}
		<div class="space-y-2 text-sm" data-testid="contacts-book">
			<p class="flex flex-wrap items-center gap-2">
				<span class="font-medium text-heading"
					>{t('contacts.pair.connected', { name: book.name ?? t('contacts.pair.unnamed') })}</span
				>
				<span
					class="rounded-full px-2 py-0.5 text-xs font-medium {reachClass[app.contacts.reach]}"
					data-testid="contacts-reach"
					data-reach={app.contacts.reach}>{t(`contacts.reach.${app.contacts.reach}`)}</span
				>
			</p>
			<p class="text-xs text-faint">
				{t('contacts.pair.since', { when: when(book.pairedAt) })} · {t('contacts.pair.scopes')}:
				<span data-testid="contacts-scopes">{book.scopes.map(scopeName).join(', ')}</span>
			</p>
			<p class="font-mono text-xs break-all text-faint">{book.peerId}</p>
			{#if !canRead}
				<p class="text-xs text-danger" role="status">{t('contacts.pair.scopesFewer')}</p>
			{:else if missing.length}
				<p class="text-xs text-text" role="status" data-testid="contacts-repair">
					{t('contacts.pair.repair', { missing: missing.map(scopeName).join(', ') })}
				</p>
			{/if}
			{#if canRead && canFormLink}
				<p class="text-xs text-text">
					{t('contacts.pair.template')}
					<button
						type="button"
						class="underline hover:text-heading"
						onclick={downloadBillingTemplate}
						data-testid="contacts-template">{t('contacts.pair.templateDownload')}</button
					>
				</p>
			{/if}
			{#if app.contacts.reach === 'revoked'}
				<p class="text-xs text-danger" role="status">{t('contacts.problem.revoked')}</p>
			{/if}
			<div class="flex flex-wrap gap-2">
				<button
					type="button"
					class={secondary}
					disabled={app.ucep.status !== 'running' || app.contacts.reach === 'reaching'}
					onclick={checkContacts}
					data-testid="contacts-check">{t('contacts.search.retry')}</button
				>
				<!-- The address book's own page, not one of this app's routes. -->
				<!-- eslint-disable svelte/no-navigation-without-resolve -->
				<a class={secondary} href={openUrl} target="_blank" rel="noopener noreferrer"
					>{t('contacts.search.open')}</a
				>
				<!-- eslint-enable svelte/no-navigation-without-resolve -->
				<button
					type="button"
					class={secondary}
					disabled={busy}
					onclick={disconnect}
					data-testid="contacts-disconnect">{t('contacts.pair.disconnect')}</button
				>
			</div>
		</div>
	{/if}

	<WaitingCards />

	{#if !book || missing.length || app.contacts.reach === 'revoked'}
		<p class="text-xs text-faint">{t('contacts.pair.howTo')}</p>
		<p class="text-xs text-faint">{t('contacts.pair.scopesAsked')}</p>
		{#if app.ucep.status !== 'running'}
			<p class="text-xs text-faint">{t('contacts.pair.startFirst')}</p>
		{/if}
		<label class="block text-sm"
			><span class="block text-xs text-faint">{t('contacts.pair.paste')}</span>
			<textarea
				class="w-full rounded-md border border-border bg-surface-2 p-2 font-mono text-xs"
				rows="3"
				bind:value={text}
				disabled={app.contacts.pairing}
				data-testid="contacts-link"></textarea></label
		>
		<button
			type="button"
			class={primary}
			disabled={app.ucep.status !== 'running' || app.contacts.pairing || !text.trim()}
			onclick={connect}
			data-testid="contacts-connect"
			>{app.contacts.pairing ? t('contacts.pair.connecting') : t('contacts.pair.connect')}</button
		>
		{#if app.contacts.code}
			<p class="text-sm" role="status">
				{t('contacts.pair.code')}
				<strong class="font-mono text-2xl tracking-widest text-heading" data-testid="contacts-code"
					>{app.contacts.code}</strong
				>
			</p>
		{/if}
	{/if}

	{#if app.contacts.error}
		<p class="text-sm text-danger" role="alert" data-testid="contacts-error">
			{app.contacts.error}
		</p>
	{/if}

	<p class="text-xs text-faint">{t('contacts.pair.privacy')}</p>
</div>
