// The relying party and the PRF input are separate choices (Le-Space/invoice#81):
// under Belege's relying party, this app still asks with its own input.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { prfInputForRelyingParty } from '@le-space/orbitdb-identity-provider-webauthn-did';

const HERE = 'rechnung.example.com';
const BELEGE = 'belege.example.com';

/** @param {Uint8Array} bytes */
const hex = (bytes) => Buffer.from(bytes).toString('hex');

/** @param {{ rpId?: string, capabilities?: any }} [options] */
async function load({ rpId, capabilities } = {}) {
	vi.resetModules();
	vi.stubGlobal('location', { hostname: HERE });
	if (rpId !== undefined) vi.stubEnv('VITE_PASSKEY_RP_ID', rpId);
	vi.stubGlobal(
		'PublicKeyCredential',
		capabilities === undefined ? {} : { getClientCapabilities: async () => capabilities }
	);
	return import('./relying-party.js');
}

beforeEach(() => {
	const items = new Map();
	vi.stubGlobal('localStorage', {
		getItem: (/** @type {string} */ k) => (items.has(k) ? items.get(k) : null),
		setItem: (/** @type {string} */ k, /** @type {string} */ v) => void items.set(k, String(v)),
		removeItem: (/** @type {string} */ k) => void items.delete(k)
	});
});

afterEach(() => {
	vi.unstubAllGlobals();
	vi.unstubAllEnvs();
});

describe('the relying party', () => {
	it('is this site’s when nothing is configured, as before', async () => {
		const rp = await load({ capabilities: { relatedOrigins: true } });
		expect(rp.configuredRpId()).toBe(HERE);
		expect(rp.usesSharedRpId()).toBe(false);
		expect(await rp.rpIdForNewPasskey()).toBe(HERE);
	});

	it('is the configured one for a new passkey where the browser has related origins', async () => {
		const rp = await load({ rpId: BELEGE, capabilities: { relatedOrigins: true } });
		expect(rp.configuredRpId()).toBe(BELEGE);
		expect(rp.usesSharedRpId()).toBe(true);
		expect(await rp.rpIdForNewPasskey()).toBe(BELEGE);
	});

	for (const [what, capabilities] of /** @type {const} */ ([
		['says it has no related origins (Firefox)', { relatedOrigins: false }],
		['says nothing about them', {}],
		['cannot be asked (no getClientCapabilities)', undefined]
	])) {
		it(`is this site’s where the browser ${what}`, async () => {
			const rp = await load({ rpId: BELEGE, capabilities });
			expect(await rp.rpIdForNewPasskey()).toBe(HERE);
		});
	}

	it('is kept per stored passkey; one kept without is this site’s', async () => {
		const rp = await load({ rpId: BELEGE, capabilities: { relatedOrigins: true } });
		const shared = { credentialId: 'aaa' };
		const old = { credentialId: 'bbb' };
		rp.rememberRpId(shared, BELEGE);
		rp.rememberRpId(old, HERE);
		expect(rp.rpIdOf(shared)).toBe(BELEGE);
		expect(rp.rpIdOf(old)).toBe(HERE);
		expect(rp.rpIdOf({ credentialId: 'never-seen' })).toBe(HERE);
		expect(JSON.parse(localStorage.getItem(rp.RP_IDS_STORAGE_KEY) ?? '{}')).toEqual({
			aaa: BELEGE
		});
		rp.forgetRpId('aaa');
		expect(rp.rpIdOf(shared)).toBe(HERE);
		expect(localStorage.getItem(rp.RP_IDS_STORAGE_KEY)).toBeNull();
	});
});

describe('a refused relying party', () => {
	it('is recognised in the browser’s error, also when the provider wraps it', async () => {
		const rp = await load();
		const refused = Object.assign(new Error('not related'), { name: 'SecurityError' });
		expect(rp.refusedRelyingParty(refused)).toBe(true);
		expect(rp.refusedRelyingParty(new Error('WebAuthn error', { cause: refused }))).toBe(true);
		const cancelled = Object.assign(new Error('cancelled'), { name: 'NotAllowedError' });
		expect(rp.refusedRelyingParty(new Error('wrapped', { cause: cancelled }))).toBe(false);
		expect(rp.refusedRelyingParty(undefined)).toBe(false);
	});
});

describe('the PRF input', () => {
	it('is this site’s own, never the configured relying party’s', async () => {
		const rp = await load({ rpId: BELEGE, capabilities: { relatedOrigins: true } });
		const input = await rp.appPrfInput();
		expect(hex(input)).toBe(hex(await prfInputForRelyingParty(HERE)));
		expect(hex(input)).not.toBe(hex(await prfInputForRelyingParty(BELEGE)));
	});

	it('is the one every passkey of this site was asked with before', async () => {
		const rp = await load();
		expect(hex(await rp.appPrfInput())).toBe(hex(await prfInputForRelyingParty(HERE)));
	});
});
