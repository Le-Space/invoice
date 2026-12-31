<script>
	// The classic layout as HTML, from the same document model as its PDF
	// (pdf-classic.js): the same words and figures in the same order. The QR
	// code is only in the PDF, as in the other preview.
	import TemplateText from '#lib/TemplateText.svelte';
	import { t } from '#lib/i18n/index.js';

	/** @type {{ model: any }} */
	let { model: m } = $props();

	const cells = 'border-b border-faint/60 px-1 py-2 align-top';
</script>

{#snippet detail(/** @type {{ label?: string, value: string, strong?: boolean }} */ cell)}
	{#if cell.label}<strong>{`${cell.label} `}</strong>{/if}{#if cell.strong}<strong
			>{cell.value}</strong
		>{:else}{cell.value}{/if}
{/snippet}

<div class="flex flex-wrap items-start justify-between gap-6">
	{#if m.logo}
		<img src={m.logo} alt="" class="max-h-16 max-w-40 object-contain" data-testid="preview-logo" />
	{:else}<span></span>{/if}
	<div class="ml-auto text-right text-xs leading-relaxed" data-testid="preview-header">
		{#each m.headerLines as line, i (i)}
			<p>
				{#each line as cell, j (j)}<span class={j > 0 ? 'ml-2' : ''}>{@render detail(cell)}</span
					>{/each}
			</p>
		{/each}
	</div>
</div>

<div class="flex flex-wrap items-start justify-between gap-6">
	<div class="min-w-0">
		<p class="mb-2 border-b border-border pb-1 text-[11px] text-faint">{m.sender}</p>
		{#each m.recipient as line, i (i)}
			<p class={i === 0 ? 'font-semibold' : ''}>{line}</p>
		{/each}
	</div>
	<div class="ml-auto">
		<dl class="grid grid-cols-[auto_auto] justify-end gap-x-5 gap-y-1 text-right text-xs">
			<dt class="text-base font-semibold text-heading">{m.title}:</dt>
			<dd class="text-base font-semibold text-heading" data-testid="preview-number">{m.number}</dd>
			{#each m.meta as [label, value] (label)}
				<dt class="text-faint">{label}:</dt>
				<dd>{value}</dd>
			{/each}
		</dl>
		{#if m.draft}
			<p class="mt-1 text-right font-medium text-danger" data-testid="preview-draft-mark">
				{m.draft}
			</p>
		{/if}
	</div>
</div>

{#if m.intro.length > 0}
	<div class="space-y-2" data-testid="preview-intro"><TemplateText blocks={m.intro} /></div>
{/if}

<div class="overflow-x-auto">
	<table class="w-full border-t border-faint/60 text-xs">
		<thead>
			<tr class="text-heading">
				{#each m.columns.slice(1) as column, i (i)}
					<th class="{cells} font-semibold {i === 0 || i === 2 ? 'text-left' : 'text-right'}"
						>{column}</th
					>
				{/each}
			</tr>
		</thead>
		<tbody>
			{#each m.rows as row (row.position)}
				<tr>
					<td class={cells}>
						<span class="font-semibold text-heading">{row.description}</span>
						{#if row.subtitle}<span class="block whitespace-pre-line text-faint"
								>{row.subtitle}</span
							>{/if}
						{#each row.details as text, i (i)}
							<span class="block pl-3 -indent-3 text-faint">– {text}</span>
						{/each}
					</td>
					<td class="{cells} text-right">{row.quantity}</td>
					<td class={cells}>{row.unit}</td>
					<td class="{cells} text-right">{row.unitPrice}</td>
					<td class="{cells} text-right whitespace-nowrap">{row.vat}</td>
					<td class="{cells} text-right">{row.net}</td>
				</tr>
			{/each}
		</tbody>
	</table>
	<p class="mt-2 text-xs text-faint">{m.netNote}</p>
</div>

<dl class="ml-auto grid max-w-xs grid-cols-[1fr_auto] gap-x-4 gap-y-1.5 text-xs">
	{#each m.totals as total, i (i)}
		{@const look = total.due
			? 'text-base font-semibold text-heading'
			: total.strong
				? 'border-t border-faint/60 pt-1.5 font-semibold text-heading'
				: ''}
		<dt class={look}>{total.label}</dt>
		<dd class="text-right {look}" data-testid={total.due ? 'preview-due' : undefined}>
			{total.value}
		</dd>
	{/each}
</dl>

{#each [m.rateNote, m.note, m.freeText] as text, i (i)}
	{#if text}<p class="text-xs whitespace-pre-line">{text}</p>{/if}
{/each}

<div class="space-y-1.5" data-testid="preview-payment">
	<TemplateText blocks={m.paymentBlock} />
	{#if m.payCode}
		<p class="text-xs">{m.payCode.caption}</p>
		<p class="text-xs break-all text-faint">{m.payCode.address}</p>
	{/if}
	{#if m.payPage}
		<p data-testid="preview-pay-page">{m.payPage.sentence}</p>
		<p class="text-xs break-all {m.payPage.url ? 'font-medium' : 'text-faint'}">
			{m.payPage.url || m.payPage.pending}
		</p>
	{/if}
	{#if m.giro || m.payCode || m.payPage?.url}
		<p class="text-xs text-faint">{t('invoice.app.editor.previewQr')}</p>
	{/if}
</div>

{#if m.closing.length > 0}
	<div class="space-y-2" data-testid="preview-closing"><TemplateText blocks={m.closing} /></div>
{/if}

<footer class="space-y-0.5 border-t border-border pt-3 text-center text-[11px] text-faint">
	{#each m.footer as line, i (i)}
		<p>
			{#each line as cell, j (j)}{j > 0 ? ' · ' : ''}{@render detail(cell)}{/each}
		</p>
	{/each}
</footer>
