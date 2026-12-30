<script>
	// Verbindungen → KI auf diesem Rechner: the person connects the app to an AI
	// agent on this computer once the agent said that it is ready (link.js). The
	// first time with the line it shows, after that with one press.
	import { t } from '#lib/i18n/index.js';
	import { app, connectAgent, disconnectAgent } from '#lib/session.svelte.js';

	let line = $state('');
	let another = $state(false);

	let grant = $derived(
		app.agent.place
			? app.ucep.grants.find((g) => g.consumerPeerId === app.agent.place?.peerId)
			: undefined
	);
	let connected = $derived(app.agent.status === 'connected');
	let connecting = $derived(app.agent.status === 'connecting');
	let needsLine = $derived(!connected && (!grant || another || app.agent.needsLine));

	/** @param {SubmitEvent} event */
	async function connect(event) {
		event.preventDefault();
		if (await connectAgent(needsLine ? line : undefined)) {
			line = '';
			another = false;
		}
	}

	const primary =
		'rounded-md bg-coral-700 px-4 py-2 text-sm font-medium text-white hover:bg-coral-800 disabled:opacity-50';
	const secondary =
		'rounded-md border border-border bg-surface px-3 py-1.5 text-sm text-heading hover:bg-surface-2 disabled:opacity-50';
</script>

<div
	class="scroll-mt-4 space-y-3 rounded-lg border border-border bg-surface p-4"
	id="ki"
	data-testid="agent-connection"
>
	<h2 class="text-sm font-medium text-heading">{t('agent.heading')}</h2>
	<p class="text-sm text-text">{t('agent.intro')}</p>

	{#if grant || connected}
		<p class="flex flex-wrap items-center gap-2 text-sm">
			<span class="font-medium text-heading">{grant?.label || t('ucep.pairing.unnamed')}</span>
			<span
				class="rounded-full px-2 py-0.5 text-xs font-medium {connected
					? 'bg-success/15 text-success'
					: 'bg-data-100 text-data-800'}"
				data-testid="agent-status"
				data-status={app.agent.status}>{t(`agent.status.${app.agent.status}`)}</span
			>
		</p>
	{/if}

	{#if connected}
		<p class="text-xs text-faint">{t('agent.connectedHint')}</p>
		<button
			type="button"
			class={secondary}
			onclick={disconnectAgent}
			data-testid="agent-disconnect">{t('agent.disconnect')}</button
		>
	{:else}
		<form class="space-y-3" onsubmit={connect}>
			<p class="text-xs text-faint">{t(needsLine ? 'agent.howTo' : 'agent.again')}</p>
			{#if needsLine}
				<label class="block text-sm"
					><span class="block text-xs text-faint">{t('agent.line')}</span>
					<textarea
						class="w-full rounded-md border border-border bg-surface px-2 py-1 font-mono text-xs"
						rows="3"
						autocomplete="off"
						spellcheck="false"
						placeholder="invoice-agent:…"
						bind:value={line}
						data-testid="agent-line"
					></textarea></label
				>
			{/if}
			<div class="flex flex-wrap items-center gap-2">
				<button
					class={primary}
					disabled={connecting || (needsLine && !line.trim())}
					data-testid="agent-connect"
					>{t(connecting ? 'agent.connecting' : 'agent.connect')}</button
				>
				{#if !needsLine}
					<button
						type="button"
						class={secondary}
						disabled={connecting}
						onclick={() => (another = true)}
						data-testid="agent-other-line">{t('agent.otherLine')}</button
					>
				{/if}
			</div>
		</form>
	{/if}
	{#if app.agent.error}
		<p class="text-sm text-danger" role="alert" data-testid="agent-error">{app.agent.error}</p>
	{/if}
</div>
