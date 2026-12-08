// What the app hands the provider for each ceremony: the relying party, and
// always its own PRF input (Le-Space/invoice#81).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const HERE = 'rechnung.example.com';
const BELEGE = 'belege.example.com';

/** @type {any[]} */
const calls = [];
/** @type {{ refuse: Set<string> }} the relying parties the browser refuses */
const browser = { refuse: new Set() };

const securityError = () =>
	Object.assign(new Error('not a related origin'), { name: 'SecurityError' });

vi.mock('@le-space/orbitdb-identity-provider-webauthn-did', async (importOriginal) => {
	const real = /** @type {any} */ (await importOriginal());
	const raw = new Uint8Array(16).fill(5);
	return {
		...real,
		storeWebAuthnCredential: () => {},
		WebAuthnDIDProvider: {
			...real.WebAuthnDIDProvider,
			createCredential: async (/** @type {any} */ options) => {
				calls.push({ kind: 'create', ...options });
				if (browser.refuse.has(options.domain)) throw securityError();
				return { credentialId: 'made', rawCredentialId: raw, prfInput: options.prfInput };
			}
		},
		restoreIdentityFromAuthenticator: async (/** @type {any} */ options) => {
			calls.push({ kind: 'restore', ...options });
			if (browser.refuse.has(options.rpId)) throw securityError();
			return {
				did: 'did:key:z',
				publicKey: { x: new Uint8Array(32), y: new Uint8Array(32) },
				credentialId: 'restored',
				rawCredentialId: raw,
				prfInput: options.prfInput,
				signingKey: new Uint8Array(32)
			};
		},
		readPrfOutput: async (/** @type {any} */ credential, /** @type {any} */ options) => {
			calls.push({ kind: 'prf', credential, ...options });
			return new Uint8Array(32);
		}
	};
});

/** @param {Uint8Array} bytes */
const hex = (bytes) => Buffer.from(bytes).toString('hex');

beforeEach(() => {
	calls.length = 0;
	browser.refuse.clear();
	const items = new Map();
	vi.stubGlobal('localStorage', {
		getItem: (/** @type {string} */ k) => (items.has(k) ? items.get(k) : null),
		setItem: (/** @type {string} */ k, /** @type {string} */ v) => void items.set(k, String(v)),
		removeItem: (/** @type {string} */ k) => void items.delete(k)
	});
	vi.stubGlobal('location', { hostname: HERE });
	vi.stubGlobal('PublicKeyCredential', {
		getClientCapabilities: async () => ({ relatedOrigins: true })
	});
	vi.stubEnv('VITE_PASSKEY_RP_ID', BELEGE);
});

afterEach(() => {
	vi.unstubAllGlobals();
	vi.unstubAllEnvs();
});

async function own() {
	const { prfInputForRelyingParty } =
		await import('@le-space/orbitdb-identity-provider-webauthn-did');
	return hex(await prfInputForRelyingParty(HERE));
}

describe('a new passkey', () => {
	it('is made under Belege’s relying party, with this app’s PRF input', async () => {
		const { createPasskeyCredential } = await import('./passkey-identity.js');
		const { rpIdOf } = await import('./relying-party.js');
		const credential = await createPasskeyCredential({ userId: 'u', displayName: 'd' });
		expect(calls.map((c) => [c.kind, c.domain])).toEqual([['create', BELEGE]]);
		expect(hex(calls[0].prfInput)).toBe(await own());
		expect(rpIdOf(credential)).toBe(BELEGE);
	});

	it('falls back to this site when the browser refuses Belege’s, before any prompt', async () => {
		browser.refuse.add(BELEGE);
		const { makePasskey } = await import('./passkey-identity.js');
		const { rpIdOf } = await import('./relying-party.js');
		const credential = await makePasskey({ userId: 'u', displayName: 'd' });
		expect(calls.map((c) => c.domain)).toEqual([BELEGE, HERE]);
		expect(calls.every((c) => hex(c.prfInput) === hex(calls[0].prfInput))).toBe(true);
		expect(rpIdOf(credential)).toBe(HERE);
	});

	it('does not fall back on anything else: a refused prompt stays a refusal', async () => {
		const { WebAuthnDIDProvider } =
			await import('@le-space/orbitdb-identity-provider-webauthn-did');
		const create = WebAuthnDIDProvider.createCredential;
		WebAuthnDIDProvider.createCredential = async () => {
			throw Object.assign(new Error('cancelled'), { name: 'NotAllowedError' });
		};
		try {
			const { makePasskey } = await import('./passkey-identity.js');
			await expect(makePasskey({ userId: 'u', displayName: 'd' })).rejects.toThrow('cancelled');
		} finally {
			WebAuthnDIDProvider.createCredential = create;
		}
	});
});

describe('a restore', () => {
	it('asks under Belege’s relying party with this app’s input, and keeps the relying party', async () => {
		const { restorePasskeyCredential } = await import('./passkey-identity.js');
		const { rpIdOf } = await import('./relying-party.js');
		const credential = await restorePasskeyCredential();
		expect(calls.map((c) => [c.kind, c.rpId])).toEqual([['restore', BELEGE]]);
		expect(hex(calls[0].prfInput)).toBe(await own());
		expect(hex(credential.prfInput)).toBe(await own());
		expect(rpIdOf(credential)).toBe(BELEGE);
	});

	it('asks under this site’s for a passkey made here before', async () => {
		const { restorePasskeyCredential } = await import('./passkey-identity.js');
		const { rpIdOf } = await import('./relying-party.js');
		const credential = await restorePasskeyCredential({ ownSite: true });
		expect(calls.map((c) => c.rpId)).toEqual([HERE]);
		expect(hex(calls[0].prfInput)).toBe(await own());
		expect(rpIdOf(credential)).toBe(HERE);
	});
});

describe('the PRF read', () => {
	it('asks under the passkey’s own relying party', async () => {
		const { readPrfOutput } = await import('./passkey-identity.js');
		const { rememberRpId } = await import('./relying-party.js');
		const shared = {
			credentialId: 'shared',
			rawCredentialId: new Uint8Array(16),
			prfInput: new Uint8Array(32).fill(3)
		};
		rememberRpId(shared, BELEGE);
		await readPrfOutput(shared);
		await readPrfOutput({
			credentialId: 'old',
			rawCredentialId: new Uint8Array(16),
			prfInput: new Uint8Array(32).fill(3)
		});
		expect(calls.map((c) => c.rpId)).toEqual([BELEGE, HERE]);
		// The credential's own input is the one asked: none is passed over it.
		expect(calls.every((c) => c.prfInput === undefined)).toBe(true);
	});

	it('asks with this app’s input for a credential that carries none, never the relying party’s', async () => {
		const { readPrfOutput } = await import('./passkey-identity.js');
		const { rememberRpId } = await import('./relying-party.js');
		const bare = { credentialId: 'bare', rawCredentialId: new Uint8Array(16) };
		rememberRpId(bare, BELEGE);
		await readPrfOutput(bare);
		expect(calls[0].rpId).toBe(BELEGE);
		expect(hex(calls[0].prfInput)).toBe(await own());
	});
});
