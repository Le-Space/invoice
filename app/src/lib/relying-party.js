// Which relying party a passkey belongs to, and which PRF input it is asked.
//
// The app may use the passkeys of another site (WebAuthn Related Origin
// Requests, Le-Space/invoice#81): built with `VITE_PASSKEY_RP_ID=belege.le-space.de`,
// it makes and asks passkeys under Belege's relying party, whose
// `/.well-known/webauthn` names this app's origin (Le-Space/belege#1100). A
// person then needs one passkey for both apps.
//
// The relying party and the PRF input are separate choices. Under a shared
// relying party, the provider's default input (`prfInputForRelyingParty(rpId)`)
// would be Belege's, and this app's keys would come from Belege's root
// secret. So the input is always this app's own: `prfInputForRelyingParty`
// of the page's hostname – exactly the input every passkey of this app was
// asked with before, when the relying party was the hostname. A passkey made
// here before keeps its books; one made under Belege's relying party gets an
// answer unrelated to Belege's.
//
// Unset (local development, the E2E build), the relying party is the page's
// hostname, as before. A browser without related origins (Firefox; one whose
// `getClientCapabilities()` does not say `relatedOrigins`) makes passkeys of
// this site, and a relying party the browser refuses (`SecurityError`, before
// any prompt: the other site does not list this one) falls back to this site
// as well.
//
// Which relying party a stored passkey belongs to is kept next to it, by
// credential id; nothing secret. A passkey kept before this has none: it is
// this site's.
import { prfInputForRelyingParty } from '@le-space/orbitdb-identity-provider-webauthn-did';

/** Where the relying party of each stored passkey is kept: `{ [credentialId]: rpId }`. */
export const RP_IDS_STORAGE_KEY = 'invoice.passkey-rp-ids.v1';

/** This site's own relying party: the page's hostname. */
export const ownRpId = () => location.hostname;

/**
 * The relying party the app was built for, or this site's.
 *
 * @returns {string}
 */
export function configuredRpId() {
	// The E2E build's override, from sessionStorage; gone from any other build.
	if (import.meta.env.VITE_E2E === 'true') {
		const override = sessionStorage.getItem('invoice.e2e.rpId');
		if (override) return override;
	}
	const configured = import.meta.env.VITE_PASSKEY_RP_ID;
	return typeof configured === 'string' && configured.trim() ? configured.trim() : ownRpId();
}

/** True when the configured relying party is another site's. */
export const usesSharedRpId = () => configuredRpId() !== ownRpId();

/**
 * Does this browser let a page use another site's passkeys? Asked, not
 * guessed from the browser's name: unknown counts as no.
 *
 * @returns {Promise<boolean>}
 */
export async function supportsRelatedOrigins() {
	try {
		const ask = /** @type {any} */ (globalThis.PublicKeyCredential)?.getClientCapabilities;
		if (typeof ask !== 'function') return false;
		const capabilities = await ask.call(globalThis.PublicKeyCredential);
		return capabilities?.relatedOrigins === true;
	} catch {
		return false;
	}
}

/**
 * The relying party a new passkey is made under, or a restore asks first.
 *
 * @returns {Promise<string>}
 */
export async function rpIdForNewPasskey() {
	if (!usesSharedRpId()) return ownRpId();
	return (await supportsRelatedOrigins()) ? configuredRpId() : ownRpId();
}

/**
 * The PRF input every request of this app asks with, whatever the relying
 * party: this site's own.
 *
 * @returns {Promise<Uint8Array>}
 */
export const appPrfInput = () => prfInputForRelyingParty(ownRpId());

/**
 * A relying party the browser refused before it asked anyone: the other site
 * does not name this one (yet), or cannot be reached. The provider wraps the
 * browser's error, so its causes are looked at too.
 *
 * @param {unknown} error
 */
export function refusedRelyingParty(error) {
	for (let e = /** @type {any} */ (error), depth = 0; e && depth < 5; e = e.cause, depth++) {
		if (e.name === 'SecurityError') return true;
	}
	return false;
}

/** @returns {Record<string, string>} */
function readRpIds() {
	try {
		const parsed = JSON.parse(localStorage.getItem(RP_IDS_STORAGE_KEY) ?? '{}');
		return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
	} catch {
		return {};
	}
}

/**
 * The relying party of a stored passkey; this site's when none is kept.
 *
 * @param {{ credentialId?: string } | null | undefined} credential
 * @returns {string}
 */
export function rpIdOf(credential) {
	const kept = credential?.credentialId ? readRpIds()[credential.credentialId] : undefined;
	return typeof kept === 'string' && kept ? kept : ownRpId();
}

/**
 * Keep the relying party a passkey belongs to. This site's is not written:
 * no entry means this site.
 *
 * @param {{ credentialId?: string }} credential
 * @param {string} rpId
 */
export function rememberRpId(credential, rpId) {
	const id = credential?.credentialId;
	if (!id) return;
	if (rpId === ownRpId()) {
		forgetRpId(id);
		return;
	}
	writeRpIds({ ...readRpIds(), [id]: rpId });
}

/**
 * Forget which relying party a passkey belongs to, when the passkey is
 * forgotten in this browser.
 *
 * @param {string} credentialId
 */
export function forgetRpId(credentialId) {
	const all = readRpIds();
	if (!(credentialId in all)) return;
	delete all[credentialId];
	writeRpIds(all);
}

/** @param {Record<string, string>} all */
function writeRpIds(all) {
	if (Object.keys(all).length === 0) localStorage.removeItem(RP_IDS_STORAGE_KEY);
	else localStorage.setItem(RP_IDS_STORAGE_KEY, JSON.stringify(all));
}
