<script>
	// The invoice as the PDF would show it, drawn as HTML from the same
	// document model (`documentModel`), so what the preview says is what the PDF
	// says. The app's CSP allows no embedded PDF (`frame-src`, `object-src`
	// 'none'); the exact layout is one click away as "Entwurf als PDF".
	import { documentModel } from '@le-space/invoice/document';
	import { CLASSIC } from '@le-space/invoice/presentation';
	import ClassicPreview from '#lib/ClassicPreview.svelte';
	import TemplateText from '#lib/TemplateText.svelte';
	import { t } from '#lib/i18n/index.js';

	/** @type {{ invoice: any, labels: Record<string, string> }} */
	let { invoice, labels } = $props();

	let result = $derived.by(() => {
		try {
			return { model: documentModel(invoice, labels), failed: false };
		} catch {
			// A price still being typed, a line without a figure: the editor
			// names those already; the preview just waits for them.
			return { model: null, failed: true };
		}
	});
</script>

{#if result.failed || !result.model}
	<p class="text-sm text-faint" data-testid="preview-unavailable">
		{t('invoice.app.editor.previewUnavailable')}
	</p>
{:else if result.model.layout === CLASSIC}
	<article
		class="space-y-6 rounded-lg border border-border bg-surface p-5 text-sm text-text"
		data-testid="invoice-preview"
		data-layout="classic"
	>
		<ClassicPreview model={result.model} />
	</article>
{:else}
	{@const m = result.model}
	<article
		class="space-y-5 rounded-lg border border-border bg-surface p-5 text-sm text-text"
		data-testid="invoice-preview"
	>
		<div class="flex flex-wrap justify-between gap-6">
			<div class="min-w-0">
				{#if m.logo}
					<img
						src={m.logo}
						alt=""
						class="mb-3 max-h-14 max-w-40 object-contain"
						data-testid="preview-logo"
					/>
				{/if}
				<p class="text-xs text-faint">{m.sender}</p>
				{#each m.recipient as line, i (i)}
					<p class={i === 0 ? 'font-medium' : ''}>{line}</p>
				{/each}
			</div>
			<div class="text-right text-xs">
				{#each m.header as row, i (i)}
					<p class={row.strong ? 'text-sm font-medium' : ''}>
						{row.label ? `${row.label} ` : ''}{row.value}
					</p>
				{/each}
			</div>
		</div>

		<div class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
			<h2 class="text-base font-semibold text-heading">
				{m.layout >= 2 ? m.heading : `${m.title}${m.number ? `: ${m.number}` : ''}`}
			</h2>
			{#if m.draft}
				<span class="font-medium text-danger" data-testid="preview-draft-mark">{m.draft}</span>
			{/if}
		</div>
		<dl class="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs">
			{#each m.meta as [label, value] (label)}
				<dt class="text-faint">{label}</dt>
				<dd>{value}</dd>
			{/each}
		</dl>

		{#if m.intro.length > 0}
			<div class="space-y-2" data-testid="preview-intro">
				<TemplateText blocks={m.intro} />
			</div>
		{/if}

		<div class="overflow-x-auto">
			<table class="w-full text-xs">
				<thead>
					<tr class="border-b border-border text-faint">
						{#each m.columns as column, i (i)}
							<th class="px-1 py-1 font-normal {i < 2 ? 'text-left' : 'text-right'}">{column}</th>
						{/each}
					</tr>
				</thead>
				<tbody>
					{#each m.rows as row (row.position)}
						<tr class="border-b border-border align-top">
							<td class="px-1 py-1">{row.position}</td>
							<td class="px-1 py-1">
								{row.description}
								{#if row.subtitle}<span class="block whitespace-pre-line text-faint"
										>{row.subtitle}</span
									>{/if}
								{#each row.details as detail, i (i)}
									<span class="block text-faint">· {detail}</span>
								{/each}
							</td>
							<td class="px-1 py-1 text-right font-mono">{row.quantity}</td>
							<td class="px-1 py-1 text-right">{row.unit}</td>
							<td class="px-1 py-1 text-right font-mono">{row.unitPrice}</td>
							<td class="px-1 py-1 text-right">{row.vat}</td>
							<td class="px-1 py-1 text-right font-mono">{row.net}</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>

		<dl class="ml-auto grid max-w-sm grid-cols-[1fr_auto] gap-x-4 gap-y-0.5 text-xs">
			{#each m.totals as total, i (i)}
				<dt
					class={total.due
						? 'text-sm font-semibold text-heading'
						: total.strong
							? 'font-medium'
							: ''}
				>
					{total.label}
				</dt>
				<dd
					class="text-right font-mono {total.due
						? 'text-sm font-semibold text-heading'
						: total.strong
							? 'font-medium'
							: ''}"
					data-testid={total.due ? 'preview-due' : undefined}
				>
					{total.value}
				</dd>
			{/each}
		</dl>

		<div class="space-y-1 text-xs text-faint">
			{#each [m.netNote, m.deliveryNote, m.rateNote, m.note, m.freeText] as text, i (i)}
				{#if text}<p>{text}</p>{/if}
			{/each}
		</div>

		<div class="space-y-1">
			<p>{m.payment}</p>
			{#if m.account.length > 0}
				<dl class="grid grid-cols-[auto_1fr] gap-x-3 text-xs" data-testid="preview-account">
					{#each m.account as row (row.label)}
						<dt class="text-faint">{row.label}</dt>
						<dd class="font-medium">{row.value}</dd>
					{/each}
				</dl>
			{/if}
			{#if m.payCode}
				<p class="text-xs">{m.payCode.caption}</p>
				<p class="text-xs break-all text-faint">{m.payCode.address}</p>
			{/if}
			{#if m.payPage}
				<p data-testid="preview-pay-page">{m.payPage.sentence}</p>
				{#if m.payPage.url}
					<p class="text-xs font-medium break-all">{m.payPage.url}</p>
				{:else}
					<p class="text-xs text-faint">{m.payPage.pending}</p>
				{/if}
			{/if}
			{#if m.giro || m.payCode || m.payPage?.url}
				<p class="text-xs text-faint">{t('invoice.app.editor.previewQr')}</p>
			{/if}
		</div>

		{#if m.closing.length > 0}
			<div class="space-y-2" data-testid="preview-closing">
				<TemplateText blocks={m.closing} />
			</div>
		{/if}

		<footer class="space-y-0.5 border-t border-border pt-3 text-center text-[11px] text-faint">
			{#each m.footer as line, i (i)}
				<p>
					{line
						.map((part) => (part.label ? `${part.label} ${part.value}` : part.value))
						.join(' · ')}
				</p>
			{/each}
		</footer>
	</article>
{/if}
