// The Content-Security-Policy is in the built page and the browser holds the
// page to it, after Le-Space/belege (app/e2e/csp.spec.js) at a4a37f7. Changed:
// no Trusted Types yet, so an inline script or handler is refused by
// `script-src` when it would run rather than when its text is written; one
// page (the SPA fallback, index.html); no English entry.
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

/** @param {string} html @returns {Record<string, string[]>} the policy of a page, by directive */
function policyOf(html) {
	const meta = /<meta\s+http-equiv="content-security-policy"\s+content="([^"]+)"/i.exec(html);
	expect(meta, 'the page carries a policy').not.toBeNull();
	return Object.fromEntries(
		String(meta?.[1])
			.split(';')
			.map((part) => part.trim().split(/\s+/))
			.map(([directive, ...sources]) => [directive, sources])
	);
}

test('the built page carries the policy, with the hash of its start script', async () => {
	// The file as it is published: the fallback every route is served from.
	const html = readFileSync(new URL('../build/index.html', import.meta.url), 'utf8');
	const policy = policyOf(html);
	expect(policy['default-src']).toEqual(["'none'"]);
	const [self, wasm, ...hashes] = policy['script-src'];
	expect([self, wasm]).toEqual(["'self'", "'wasm-unsafe-eval'"]);
	expect(hashes.length).toBeGreaterThan(0);
	for (const hash of hashes) expect(hash).toMatch(/^'sha256-[A-Za-z0-9+/]+=*'$/);
	// Aleph and the relays are found at run time: TLS to any host.
	expect(policy['connect-src']).toEqual(expect.arrayContaining(["'self'", 'https:', 'wss:']));
	expect(policy['object-src']).toEqual(["'none'"]);
	expect(policy['frame-src']).toEqual(["'none'"]);
	expect(policy['base-uri']).toEqual(["'self'"]);
	expect(policy['form-action']).toEqual(["'none'"]);
	// The theme script is a file; the only inline script is SvelteKit's, by hash.
	expect(html).toContain('/theme.js"></script>');
});

test('the browser holds the page to it, and the app itself runs within it', async ({ page }) => {
	/** @type {string[]} */
	const refused = [];
	await page.exposeFunction('noteViolation', (/** @type {string} */ v) => refused.push(v));
	await page.addInitScript(() => {
		document.addEventListener('securitypolicyviolation', (e) =>
			/** @type {any} */ (window).noteViolation(`${e.effectiveDirective} ${e.blockedURI}`)
		);
	});
	await page.goto('/');
	// The app's own start script ran: the page is there.
	await expect(page.getByTestId('passkey-onboarding')).toBeVisible();
	// Nothing the app does on its own was refused – but one probe: cbor-x
	// (OrbitDB's encoding) tries `Function('')` once at load to see whether it
	// may compile its decoders, and decodes without when it may not.
	expect(refused.filter((v) => v !== 'script-src eval')).toEqual([]);

	const tried = await page.evaluate(async () => {
		/** @type {Record<string, unknown>} */
		const out = {};
		// An inline script, as injected markup would bring one.
		const inline = document.createElement('script');
		inline.textContent = 'window.__inlineRan = true';
		document.head.append(inline);
		out.inlineRan = /** @type {any} */ (window).__inlineRan === true;
		// Text run as code. From a timer: code a test evaluates directly is let
		// off the policy by the browser's debugging protocol.
		out.eval = await new Promise((resolve) =>
			setTimeout(() => {
				try {
					(0, eval)('1');
					resolve('ran');
				} catch (e) {
					resolve(/** @type {Error} */ (e).name);
				}
			}, 0)
		);
		// A script from another host.
		out.foreign = await new Promise((resolve) => {
			const foreign = document.createElement('script');
			foreign.src = 'https://example.com/x.js';
			foreign.onload = () => resolve('loaded');
			foreign.onerror = () => resolve('refused');
			document.head.append(foreign);
		});
		// An event handler in markup.
		const div = document.createElement('div');
		div.setAttribute('onclick', 'window.__handlerRan = true');
		document.body.append(div);
		div.click();
		out.handlerRan = /** @type {any} */ (window).__handlerRan === true;
		return out;
	});
	expect(tried).toEqual({
		inlineRan: false,
		eval: 'EvalError',
		foreign: 'refused',
		handlerRan: false
	});
	await expect.poll(() => refused.some((v) => v.startsWith('script-src'))).toBe(true);
});
