// One passkey for Belege and this app (Le-Space/invoice#81): the app makes and
// asks passkeys under another relying party, and always with its own PRF input.
//
// In production the other relying party is belege.le-space.de, reached through
// WebAuthn related origins (its /.well-known/webauthn names this origin). Here
// the page is served at rechnung.localhost and the E2E build is told to use the
// relying party `localhost` – a registrable suffix of the page's host, so the
// browser allows it without a well-known file – which is the same situation
// for the app: the relying party is not its own hostname. The real related
// origins request, over HTTPS between two sites, was checked separately
// (Le-Space/belege#1100).
import { test, expect } from '@playwright/test';
import { addVirtualAuthenticator, forgetThisDevice } from './webauthn.js';

const SHARED = 'belege.localhost';
const OWN = 'rechnung.belege.localhost';
const RP_KEY = 'invoice.e2e.rpId';

/** @param {string} baseURL */
const appAt = (baseURL) => {
	const url = new URL(baseURL);
	url.hostname = OWN;
	return url.toString();
};

/**
 * Record every WebAuthn request: kind, relying party, PRF input asked, and
 * whether it was answered.
 *
 * @param {import('@playwright/test').Page} page
 */
async function recordRequests(page) {
	await page.addInitScript(() => {
		/** @param {any} bytes */
		const hex = (bytes) =>
			bytes
				? Array.from(
						ArrayBuffer.isView(bytes)
							? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)
							: new Uint8Array(bytes),
						(b) => b.toString(16).padStart(2, '0')
					).join('')
				: null;
		/** @type {{ kind: string, rpId: string, prfInput: string | null, ok: boolean, error?: string }[]} */
		const log = [];
		Object.defineProperty(window, '__passkeyRequests', { value: log });
		for (const kind of /** @type {const} */ (['create', 'get'])) {
			const original = navigator.credentials[kind].bind(navigator.credentials);
			navigator.credentials[kind] = async (/** @type {any} */ options) => {
				const pk = options?.publicKey ?? {};
				const entry = {
					kind,
					rpId: kind === 'create' ? pk.rp?.id : pk.rpId,
					prfInput: hex(pk.extensions?.prf?.eval?.first),
					ok: false,
					error: /** @type {string | undefined} */ (undefined)
				};
				log.push(entry);
				try {
					const result = await original(options);
					entry.ok = true;
					return result;
				} catch (error) {
					entry.error = /** @type {any} */ (error)?.name;
					throw error;
				}
			};
		}
	});
}

/** @param {import('@playwright/test').Page} page */
const takeRequests = (page) =>
	page.evaluate(() => /** @type {any} */ (window).__passkeyRequests.splice(0));

/** The provider's fixed PRF input for a relying party, computed in the page. */
const prfInputFor = (
	/** @type {import('@playwright/test').Page} */ page,
	/** @type {string} */ party
) =>
	page.evaluate(async (party) => {
		const digest = await crypto.subtle.digest(
			'SHA-256',
			new TextEncoder().encode(`orbitdb-identity-provider-webauthn-did:prf:v2:${party}`)
		);
		return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
	}, party);

/** @param {import('@playwright/test').Page} page @param {string} rpId */
const useRelyingParty = (page, rpId) =>
	page.evaluate(([key, rpId]) => sessionStorage.setItem(key, rpId), [RP_KEY, rpId]);

/**
 * The secrets derived from the passkey; the peer key is made fresh at each
 * start and is left out.
 *
 * @param {import('@playwright/test').Page} page
 */
const bookSecrets = (page) =>
	page.evaluate(() => {
		const { peerKey, ...rest } = /** @type {any} */ (window).__invoiceE2E.secrets();
		void peerKey;
		return rest;
	});

/** @param {import('@playwright/test').Page} page @param {string} label */
async function createPasskey(page, label) {
	await page.getByTestId('passkey-label').fill(label);
	await page.getByRole('button', { name: 'Passkey anlegen' }).click();
	await expect(page.getByTestId('own-did')).toBeVisible();
}

test('under another relying party, the app asks with its own PRF input, and the two answers differ', async ({
	page,
	baseURL
}) => {
	await addVirtualAuthenticator(page);
	await recordRequests(page);
	await page.goto(appAt(/** @type {string} */ (baseURL)));
	await useRelyingParty(page, SHARED);
	await page.reload();

	await expect(page.getByTestId('passkey-shared-hint')).toContainText(SHARED);
	await createPasskey(page, 'E2E');

	const own = await prfInputFor(page, OWN);
	const shared = await prfInputFor(page, SHARED);
	expect(own).not.toBe(shared);
	const requests = await takeRequests(page);
	expect(requests.map((/** @type {any} */ r) => [r.kind, r.rpId, r.ok])).toEqual([
		['create', SHARED, true],
		['get', SHARED, true]
	]);
	// Every PRF the app asks for is asked with its own input.
	for (const r of requests) if (r.prfInput) expect(r.prfInput).toBe(own);

	// What the other app – the one the relying party is – would get from this
	// passkey with its own input is not what this app got.
	const answers = await page.evaluate(
		async ([rpId, own, shared]) => {
			const id = await (async () => {
				const raw = JSON.parse(localStorage.getItem('invoice.webauthnCredential') ?? '{}');
				return raw.rawCredentialId ?? raw.credentialId;
			})();
			const bytes = (/** @type {string} */ h) =>
				Uint8Array.from(h.match(/../g) ?? [], (b) => parseInt(b, 16));
			const rawId = Array.isArray(id)
				? new Uint8Array(id)
				: Uint8Array.from(atob(String(id).replace(/-/g, '+').replace(/_/g, '/')), (c) =>
						c.charCodeAt(0)
					);
			/** @param {string} input */
			const ask = async (input) => {
				const a = /** @type {any} */ (
					await navigator.credentials.get({
						publicKey: {
							challenge: crypto.getRandomValues(new Uint8Array(32)),
							rpId,
							allowCredentials: [{ type: 'public-key', id: rawId }],
							userVerification: 'required',
							extensions: { prf: { eval: { first: bytes(input) } } }
						}
					})
				);
				return Array.from(new Uint8Array(a.getClientExtensionResults().prf.results.first), (b) =>
					b.toString(16).padStart(2, '0')
				).join('');
			};
			return { own: await ask(own), shared: await ask(shared) };
		},
		[SHARED, own, shared]
	);
	expect(answers.own).toMatch(/^[0-9a-f]{64}$/);
	expect(answers.shared).toMatch(/^[0-9a-f]{64}$/);
	expect(answers.own).not.toBe(answers.shared);
});

test('a passkey made on this site before keeps opening the same books', async ({
	page,
	baseURL
}) => {
	await addVirtualAuthenticator(page);
	await recordRequests(page);
	const app = appAt(/** @type {string} */ (baseURL));

	// Before: the relying party is the site's own.
	await page.goto(app);
	await createPasskey(page, 'Alt');
	const did = await page.getByTestId('own-did').getAttribute('data-did');
	const secretsBefore = await bookSecrets(page);
	await takeRequests(page);

	// After: the build uses another relying party. The stored passkey is still
	// asked under its own, and opens the same books.
	await useRelyingParty(page, SHARED);
	await page.reload();
	await page.getByTestId('passkey-unlock').click();
	await expect(page.getByTestId('own-did')).toHaveAttribute(
		'data-did',
		/** @type {string} */ (did)
	);
	expect((await takeRequests(page)).map((/** @type {any} */ r) => [r.kind, r.rpId, r.ok])).toEqual([
		['get', OWN, true]
	]);
	expect(await bookSecrets(page)).toEqual(secretsBefore);

	// On a device that has nothing: "Passkey, der … hier angelegt wurde"
	// restores it under the site's own relying party – the same books' keys.
	await forgetThisDevice(page);
	await page.goto(app);
	await useRelyingParty(page, SHARED);
	await page.reload();
	page.once('dialog', (dialog) => dialog.accept());
	await page.getByTestId('passkey-restore-own').click();
	await expect(page.getByTestId('own-did')).toHaveAttribute(
		'data-did',
		/** @type {string} */ (did)
	);
	const restored = await takeRequests(page);
	expect(restored.every((/** @type {any} */ r) => r.rpId === OWN && r.ok)).toBe(true);
	expect(
		(await page.evaluate(() => /** @type {any} */ (window).__invoiceE2E.secrets())).databaseKey
	).toBe(secretsBefore.databaseKey);
});

test('a relying party the browser refuses falls back to the site’s own, with no extra prompt', async ({
	page,
	baseURL
}) => {
	await addVirtualAuthenticator(page);
	await recordRequests(page);
	await page.goto(appAt(/** @type {string} */ (baseURL)));
	// Not related to this page: refused before anyone is asked.
	await useRelyingParty(page, 'example.com');
	await page.reload();
	await createPasskey(page, 'Fallback');

	const requests = await takeRequests(page);
	expect(requests.map((/** @type {any} */ r) => [r.kind, r.rpId, r.ok, r.error ?? null])).toEqual([
		['create', 'example.com', false, 'SecurityError'],
		['create', OWN, true, null],
		['get', OWN, true, null]
	]);
});
