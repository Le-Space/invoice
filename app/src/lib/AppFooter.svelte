<script>
	// Ported from Le-Space/belege (app/src/lib/AppFooter.svelte) at a4a37f7 and
	// published here under the MIT license by its author. Changed: no history
	// link, no consent screen and no help, which this app does not have; the
	// commit, the release and the source link to this repository.
	//
	// After Le-Space/simple-todo packages/ui (src/AppFooter.svelte) at f0d3df4.
	//
	// "Gebaut mit [mark] Le Space" is the brand's signature line: the mark's
	// local node drawn as a heart (the credit variant from le-space/landing,
	// `docs/le-space-brand/logo/svg/le-space-mark-heart-*.svg`), in the
	// `--coral`/`--cyan` tokens so it follows the theme. 22 px is the variant's
	// minimum. Mark and name are one link, named by its text.
	//
	// Then what is deployed: the release, the commit and its instant, in the
	// reader's locale, clock and zone, UTC on hover (the Le-Space time and date
	// convention). Imprint and privacy policy of Le Space UG, as in Belege.
	import { builtFrom, releaseName, SOURCE_URL } from './build-info.js';
	import { t } from './i18n/index.js';
	import { IMPRINT_URL, PRIVACY_URL } from './legal.js';
	import { describeMoment } from './moment.js';

	const build = builtFrom();
	const release = releaseName();
	// Formatted here, in the browser: only the reader's browser knows their
	// locale, clock and zone.
	const moment = build ? describeMoment(build.when) : null;
</script>

<!-- Every link here leaves the app (le-space.de, GitHub, the legal pages): resolve() is for
     the app's own routes, and the rule cannot see that a constant is an absolute URL. -->
<!-- eslint-disable svelte/no-navigation-without-resolve -->
<footer class="mt-10 border-t border-border pt-4 pb-2 text-xs text-faint" data-testid="app-footer">
	<p class="flex flex-wrap items-center gap-x-1.5 gap-y-1">
		<span>{t('footer.madeWith')}</span>
		<a
			href="https://le-space.de"
			target="_blank"
			rel="noopener noreferrer"
			class="inline-flex items-center gap-1 text-text hover:text-heading"
			data-testid="le-space-credit"
		>
			<svg
				viewBox="0 0 96 96"
				width="22"
				height="22"
				aria-hidden="true"
				class="flex-none"
				data-testid="le-space-credit-mark"
			>
				<line
					x1="42.7"
					y1="49.96"
					x2="58.56"
					y2="34.94"
					stroke="var(--cyan)"
					stroke-width="4"
					stroke-linecap="round"
				/>
				<line
					x1="47.43"
					y1="63.58"
					x2="62.8"
					y2="64.98"
					stroke="var(--cyan)"
					stroke-width="4"
					stroke-linecap="round"
					stroke-dasharray="0.1 8"
				/>
				<line
					x1="69.85"
					y1="38.36"
					x2="72.41"
					y2="55.37"
					stroke="var(--cyan)"
					stroke-width="2.5"
					stroke-linecap="round"
					stroke-dasharray="0.1 6"
					opacity="0.65"
				/>
				<path
					d="M 0.5 0.96 C 0.19 0.74 0 0.55 0 0.36 A 0.25 0.25 0 0 1 0.5 0.26 A 0.25 0.25 0 0 1 1 0.36 C 1 0.55 0.81 0.74 0.5 0.96 Z"
					transform="translate(15,47) scale(30)"
					fill="var(--coral)"
				/>
				<circle cx="68" cy="26" r="8" fill="none" stroke="var(--cyan)" stroke-width="5" />
				<circle cx="74" cy="66" r="6.5" fill="none" stroke="var(--cyan)" stroke-width="4.5" />
				<circle cx="17" cy="21" r="2.6" fill="var(--cyan)" opacity="0.55" />
			</svg>
			<span class="underline">Le Space</span>
		</a>
		{#if release}
			<span aria-hidden="true">·</span>
			<a
				href="{SOURCE_URL}/releases/tag/{release.split('+')[0]}"
				target="_blank"
				rel="noopener noreferrer"
				class="underline hover:text-heading"
				title={release.includes('+')
					? t('footer.releaseAfter', {
							release: release.split('+')[0],
							count: release.split('+')[1]
						})
					: t('footer.releaseExact')}
				data-testid="release">{release}</a
			>
		{/if}
		{#if build && moment}
			<span aria-hidden="true">·</span>
			<span data-testid="build-stamp"
				>{t('footer.build')}
				<time datetime={moment.datetime} title={moment.utc}>{moment.local}</time>
				<a
					href="{SOURCE_URL}/commit/{build.commit}"
					target="_blank"
					rel="noopener noreferrer"
					class="font-mono text-text underline hover:text-heading">{build.short}</a
				></span
			>
		{/if}
		<span aria-hidden="true">·</span>
		<a
			href={SOURCE_URL}
			target="_blank"
			rel="noopener noreferrer"
			class="text-text underline hover:text-heading"
			data-testid="source-link">{t('footer.source')}</a
		>
		<span aria-hidden="true">·</span>
		<a
			href={PRIVACY_URL}
			target="_blank"
			rel="noopener noreferrer"
			class="text-text underline hover:text-heading"
			data-testid="privacy-link">{t('footer.privacyPolicy')}</a
		>
		<span aria-hidden="true">·</span>
		<a
			href={IMPRINT_URL}
			target="_blank"
			rel="noopener noreferrer"
			class="text-text underline hover:text-heading"
			data-testid="imprint-link">{t('footer.imprint')}</a
		>
	</p>
</footer>
<!-- eslint-enable svelte/no-navigation-without-resolve -->
