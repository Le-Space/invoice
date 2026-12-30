<script>
	// How a new invoice looks: one of two designs, the logo, and an example
	// that follows every change of the settings before anything is saved — on
	// the page and as a PDF. The words are edited in the box below
	// ("Vorlage für die Texte").
	import { CLASSIC, LAYOUTS } from '@le-space/invoice/presentation';
	import { nextInvoiceNumber } from '@le-space/invoice/numbering';
	import { sampleInvoice } from '#lib/invoices.js';
	import { invoiceLabels } from '#lib/invoice-labels.js';
	import { logoFromFile } from '#lib/logo.js';
	import InvoicePreview from '#lib/InvoicePreview.svelte';
	import { t } from '#lib/i18n/index.js';

	/**
	 * @type {{
	 *   form: any, circle: import('@le-space/invoice/numbering').NumberCircle | null,
	 *   issued: string[], label: string
	 * }}
	 */
	let { form = $bindable(), circle, issued, label } = $props();

	const button = 'rounded-md border border-border px-3 py-1.5 text-sm disabled:opacity-50';
	const nameOf = (/** @type {number} */ layout) => (layout === CLASSIC ? 'classic' : 'letter');

	let logoFailed = $state(false);
	let previewOpen = $state(false);
	let busy = $state(false);
	let failed = $state(false);

	let sample = $derived(
		sampleInvoice($state.snapshot(form), circle ? nextInvoiceNumber(circle, issued) : '')
	);

	/** @param {Event & { currentTarget: HTMLInputElement }} event */
	async function chooseLogo(event) {
		const input = event.currentTarget;
		const file = input.files?.[0];
		if (!file) return;
		logoFailed = false;
		try {
			form.issuer.logo = await logoFromFile(file);
		} catch {
			logoFailed = true;
		} finally {
			// The same file can be picked again.
			input.value = '';
		}
	}

	async function downloadSample() {
		busy = true;
		failed = false;
		try {
			const { invoicePdfBytes } = await import('@le-space/invoice/pdf');
			const bytes = await invoicePdfBytes(sample, invoiceLabels(sample));
			const url = URL.createObjectURL(
				new Blob([/** @type {BlobPart} */ (bytes)], { type: 'application/pdf' })
			);
			const a = document.createElement('a');
			a.href = url;
			a.download = 'Rechnung-Beispiel.pdf';
			a.click();
			setTimeout(() => URL.revokeObjectURL(url), 1000);
		} catch {
			failed = true;
		} finally {
			busy = false;
		}
	}
</script>

<p class="text-xs text-faint sm:col-span-2">{t('invoice.app.settings.designHint')}</p>
{#each LAYOUTS as layout (layout)}
	<label
		class="flex cursor-pointer gap-2.5 rounded-md border p-3 text-sm {form.layout === layout
			? 'border-heading'
			: 'border-border'}"
	>
		<input
			type="radio"
			name="layout"
			class="mt-0.5"
			value={layout}
			bind:group={form.layout}
			data-testid="layout-{nameOf(layout)}"
		/>
		<span
			><span class="font-medium text-heading"
				>{t(`invoice.app.settings.layouts.${nameOf(layout)}`)}</span
			>
			<span class="block text-xs text-faint"
				>{t(`invoice.app.settings.layouts.${nameOf(layout)}Hint`)}</span
			></span
		>
	</label>
{/each}

<div class="text-sm sm:col-span-2">
	<span class={label}>{t('invoice.settings.logoHeading')}</span>
	<div class="mt-1 flex flex-wrap items-center gap-2">
		{#if form.issuer.logo}
			<img
				src={form.issuer.logo}
				alt=""
				class="max-h-14 max-w-40 rounded border border-border bg-white object-contain p-1"
				data-testid="logo"
			/>
		{/if}
		<label class="{button} cursor-pointer"
			>{t('invoice.settings.logoChoose')}<input
				type="file"
				accept="image/png,image/jpeg,image/webp,image/svg+xml"
				class="sr-only"
				onchange={chooseLogo}
				data-testid="logo-choose"
			/></label
		>
		{#if form.issuer.logo}
			<button
				type="button"
				class={button}
				onclick={() => (form.issuer.logo = '')}
				data-testid="logo-remove">{t('invoice.settings.logoRemove')}</button
			>
		{/if}
	</div>
	<p class="mt-1 text-xs text-faint">{t('invoice.app.settings.logoHint')}</p>
	{#if logoFailed}
		<p class="text-xs text-danger" role="alert" data-testid="logo-failed">
			{t('invoice.app.settings.logoFailed')}
		</p>
	{/if}
</div>

<div class="flex flex-wrap items-center gap-2 sm:col-span-2">
	<button
		type="button"
		class={button}
		aria-expanded={previewOpen}
		onclick={() => (previewOpen = !previewOpen)}
		data-testid="sample-toggle"
		>{t(`invoice.app.settings.${previewOpen ? 'sampleHide' : 'sampleShow'}`)}</button
	>
	<button
		type="button"
		class={button}
		disabled={busy}
		onclick={downloadSample}
		data-testid="sample-pdf">{t('invoice.app.settings.samplePdf')}</button
	>
	{#if failed}<span class="text-xs text-danger" role="alert"
			>{t('invoice.app.settings.sampleFailed')}</span
		>{/if}
</div>
{#if previewOpen}
	<div class="sm:col-span-2" data-testid="sample">
		<InvoicePreview invoice={sample} labels={invoiceLabels(sample)} />
	</div>
{/if}
