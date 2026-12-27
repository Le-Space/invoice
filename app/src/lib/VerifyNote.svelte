<script>
	// On the first page, before anything is unlocked: how anybody checks that this
	// is the published app (docs/verify.de.md). That is not for the app to say –
	// a forged one would say it too –, so it only points to the guide.
	import { SOURCE_URL } from './build-info.js';
	import { t } from './i18n/index.js';
</script>

<section
	class="mx-auto mt-4 max-w-md rounded-xl border border-l-4 border-border border-l-success bg-surface p-4 text-sm shadow-sm"
	aria-labelledby="verify-title"
	data-testid="verify-note"
>
	<h2 id="verify-title" class="font-semibold text-heading">{t('verify.title')}</h2>
	<p class="mt-1 leading-relaxed text-text">
		{t('verify.text')}
		<a
			class="font-medium underline hover:text-heading"
			href="{SOURCE_URL}/blob/main/docs/verify.de.md"
			target="_blank"
			rel="external noopener noreferrer"
			data-testid="verify-link">{t('verify.link')}</a
		>
	</p>
	<p class="mt-1 text-xs text-faint">{t('verify.forged')}</p>
</section>
