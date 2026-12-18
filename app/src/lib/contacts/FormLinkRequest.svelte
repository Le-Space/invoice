<script>
	// A new customer by link (contacts/form-link.js): the paired address book
	// makes a one-time link to a form from this app's billing template; the
	// customer fills it in, and the search above finds their card. The link is
	// shown here only, until it expires or the page changes: never kept, never
	// logged, never opened by the app.
	import { onDestroy } from 'svelte';
	import { resolve } from '$app/paths';
	import { t } from '#lib/i18n/index.js';
	import { app } from '#lib/session.svelte.js';
	import { askContactsFormLink, downloadBillingTemplate, problemText } from './book.svelte.js';
	import { SCOPES } from './cards.js';
	import { FORM_LINK_LIMITS } from './form-link.js';
	import { DEFAULT_CONTACTS_URL } from './keys.js';

	/** @type {{ customerName?: string, customerEmail?: string }} */
	let { customerName = '', customerEmail = '' } = $props();

	let book = $derived(app.contacts.book);
	let allowed = $derived(Boolean(book?.scopes.includes(SCOPES.formLink)));
	let openUrl = $derived(book?.publicUrl ?? DEFAULT_CONTACTS_URL);

	let open = $state(false);
	let label = $state('');
	let status = $state(/** @type {'idle' | 'asking' | 'pending' | 'made' | 'failed'} */ ('idle'));
	/** the kind of the last problem */
	let problem = $state(/** @type {string | null} */ (null));
	let made = $state(/** @type {{ link: string, expiresAt: string } | null} */ (null));
	let copied = $state(false);
	/** @type {string | undefined} the requestId to ask with again, after a request no answer came to */
	let retryId;
	/** @type {AbortController | null} */
	let running = null;
	/** @type {ReturnType<typeof setTimeout> | null} */
	let expiry = null;

	let busy = $derived(status === 'asking' || status === 'pending');
	let mailto = $derived(
		made
			? `mailto:${encodeURIComponent(customerEmail.trim())}?subject=${encodeURIComponent(
					t('contacts.formLink.mailSubject')
				)}&body=${encodeURIComponent(t('contacts.formLink.mailBody', { link: made.link }))}`
			: ''
	);

	function show() {
		open = true;
		if (!label) label = customerName;
	}

	function forget() {
		made = null;
		copied = false;
		if (expiry) clearTimeout(expiry);
		expiry = null;
	}

	function stop() {
		running?.abort();
		running = null;
	}

	function hide() {
		stop();
		forget();
		open = false;
		status = 'idle';
		problem = null;
	}

	function cancel() {
		stop();
		status = 'idle';
	}

	async function ask() {
		stop();
		forget();
		problem = null;
		status = 'asking';
		const mine = new AbortController();
		running = mine;
		try {
			const answer = await askContactsFormLink({
				label,
				requestId: retryId,
				signal: mine.signal,
				onPending: () => {
					if (running === mine) status = 'pending';
				}
			});
			if (running !== mine) return;
			retryId = undefined;
			made = answer;
			status = 'made';
			// not kept once it no longer works
			const left = Date.parse(answer.expiresAt) - Date.now();
			expiry = setTimeout(
				() => {
					forget();
					status = 'idle';
				},
				Math.min(Math.max(left, 0), 2 ** 31 - 1)
			);
		} catch (error) {
			if (running !== mine) return;
			const e = /** @type {any} */ (error);
			retryId = typeof e?.requestId === 'string' ? e.requestId : undefined;
			problem = typeof e?.kind === 'string' ? e.kind : 'other';
			status = 'failed';
		} finally {
			if (running === mine) running = null;
		}
	}

	async function copy() {
		if (!made) return;
		await navigator.clipboard.writeText(made.link);
		copied = true;
	}

	/** @param {string} kind */
	function problemMessage(kind) {
		switch (kind) {
			case 'no-grant':
				return t('contacts.formLink.noGrant');
			case 'template-unreachable':
				return t('contacts.formLink.unreachable');
			case 'template-declined':
				return t('contacts.formLink.declined');
			case 'template-pending':
				return t('contacts.formLink.stillPending');
			case 'template-invalid':
				return t('contacts.formLink.invalid');
			case 'too-many-links':
				return t('contacts.formLink.tooMany');
			default:
				return problemText({ kind });
		}
	}

	/** @param {string} iso */
	const when = (iso) =>
		new Date(iso).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' });

	onDestroy(() => {
		stop();
		forget();
	});

	const input = 'w-full rounded-md border border-border bg-surface px-2 py-1.5 text-sm';
	const primary =
		'rounded-md bg-coral-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-coral-800 disabled:opacity-50';
	const secondary =
		'rounded-md border border-border bg-surface px-3 py-1.5 text-sm text-heading hover:bg-surface-2 disabled:opacity-50';
</script>

{#if book}
	<div class="text-sm sm:col-span-2" data-testid="form-link">
		{#if !allowed}
			<p class="text-xs text-faint" data-testid="form-link-no-grant">
				{t('contacts.formLink.noGrant')}
				<a class="underline hover:text-heading" href={resolve('/verbindungen')}
					>{t('app.nav.connections')}</a
				>
			</p>
		{:else if !open}
			<button
				type="button"
				class="text-xs text-heading underline hover:text-coral-800"
				onclick={show}
				data-testid="form-link-open">{t('contacts.formLink.open')}</button
			>
		{:else}
			<div
				class="space-y-3 rounded-md border border-border bg-surface-2 p-3"
				data-testid="form-link-panel"
			>
				<p class="text-xs text-text">{t('contacts.formLink.intro')}</p>
				<label class="block"
					><span class="block text-xs text-faint">{t('contacts.formLink.label')}</span>
					<input
						class={input}
						bind:value={label}
						maxlength={FORM_LINK_LIMITS.label}
						disabled={busy}
						data-testid="form-link-label"
					/>
					<span class="mt-1 block text-xs text-faint">{t('contacts.formLink.labelHint')}</span
					></label
				>

				{#if status === 'made' && made}
					<p class="text-xs text-text">
						{t('contacts.formLink.made', { when: when(made.expiresAt) })}
					</p>
					<input
						class="{input} font-mono text-xs"
						readonly
						value={made.link}
						onfocus={(e) => e.currentTarget.select()}
						data-testid="form-link-link"
					/>
					<div class="flex flex-wrap gap-2">
						<button type="button" class={secondary} onclick={copy} data-testid="form-link-copy"
							>{copied ? t('contacts.formLink.copied') : t('contacts.formLink.copy')}</button
						>
						<!-- The person's own mail program, not one of this app's routes. -->
						<!-- eslint-disable svelte/no-navigation-without-resolve -->
						<a class={secondary} href={mailto} data-testid="form-link-mail"
							>{t('contacts.formLink.mail')}</a
						>
						<!-- eslint-enable svelte/no-navigation-without-resolve -->
						<button type="button" class={secondary} onclick={ask} data-testid="form-link-another"
							>{t('contacts.formLink.another')}</button
						>
					</div>
					<p class="text-xs text-faint">{t('contacts.formLink.next')}</p>
				{:else}
					<div class="flex flex-wrap items-center gap-2">
						<button
							type="button"
							class={primary}
							disabled={busy || app.ucep.status !== 'running'}
							onclick={ask}
							data-testid="form-link-ask"
							>{status === 'failed'
								? t('contacts.formLink.retry')
								: t('contacts.formLink.ask')}</button
						>
						{#if busy}
							<button
								type="button"
								class={secondary}
								onclick={cancel}
								data-testid="form-link-cancel">{t('contacts.formLink.cancel')}</button
							>
						{/if}
					</div>
					{#if status === 'asking'}
						<p class="text-xs text-faint" role="status">{t('contacts.formLink.asking')}</p>
					{:else if status === 'pending'}
						<p class="text-xs text-faint" role="status" data-testid="form-link-pending">
							{t('contacts.formLink.pending')}
						</p>
					{:else if status === 'failed' && problem}
						<p
							class="text-xs text-danger"
							role="alert"
							data-testid="form-link-error"
							data-problem={problem}
						>
							{problemMessage(problem)}
						</p>
						<div class="flex flex-wrap gap-2">
							{#if problem === 'template-unreachable' || problem === 'template-declined' || problem === 'template-pending'}
								<button
									type="button"
									class={secondary}
									onclick={downloadBillingTemplate}
									data-testid="form-link-template">{t('contacts.pair.templateDownload')}</button
								>
							{/if}
							{#if problem === 'offline'}
								<!-- The address book's own page, not one of this app's routes. -->
								<!-- eslint-disable svelte/no-navigation-without-resolve -->
								<a class={secondary} href={openUrl} target="_blank" rel="noopener noreferrer"
									>{t('contacts.search.open')}</a
								>
								<!-- eslint-enable svelte/no-navigation-without-resolve -->
							{/if}
						</div>
					{/if}
				{/if}

				<button
					type="button"
					class="text-xs text-faint underline hover:text-heading"
					onclick={hide}
					data-testid="form-link-close">{t('contacts.formLink.close')}</button
				>
			</div>
		{/if}
	</div>
{/if}
