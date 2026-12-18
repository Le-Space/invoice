// The DID an address book is paired to: the passkey's own (did:key, P-256),
// proved by an assertion of that passkey over the pairing's transcript hash
// (ucep-auth.md §9, the WEBAUTHN format of @le-space/ucep). `contacts` asks
// for it: a grant opens an address book to a person, not only to an app.
//
// A browser may refuse a passkey prompt that no click started. With an
// invitation the transcript is known before anything is sent, so the click
// that pairs asks the passkey first (`ahead`), and the library's `signDid`
// later finds the proof waiting. In-band, the transcript holds the address
// book's nonce, so the passkey is asked once that has arrived.

import { base58btc } from 'multiformats/bases/base58';

/**
 * The passkey's DID as `did:key` writes a P-256 key: compressed, 33 bytes
 * after the multicodec `p256-pub` (0x1200). The webauthn-did provider names
 * the same key with the uncompressed point (65 bytes), which @le-space/ucep,
 * like the did:key method, does not read: a pairing bound to it would fail
 * the address book's check. Same key, same passkey signature; only the
 * spelling differs.
 *
 * @param {string} did a P-256 did:key, compressed or not
 * @returns {string} the compressed spelling
 */
export function canonicalP256DidKey(did) {
	if (typeof did !== 'string' || !did.startsWith('did:key:z') || did.length > 128) {
		throw new Error('not a did:key');
	}
	const bytes = base58btc.decode(did.slice('did:key:'.length));
	if (bytes[0] !== 0x80 || bytes[1] !== 0x24) throw new Error('not a P-256 did:key');
	if (bytes.length === 35 && (bytes[2] === 2 || bytes[2] === 3)) return did;
	if (bytes.length !== 67 || bytes[2] !== 4) throw new Error('not a P-256 did:key');
	const x = bytes.slice(3, 35);
	const yOdd = bytes[66] & 1;
	return `did:key:${base58btc.encode(Uint8Array.of(0x80, 0x24, 2 + yOdd, ...x))}`;
}

/** @param {string} text base64url */
export function fromBase64url(text) {
	const base64 = text.replace(/-/g, '+').replace(/_/g, '/');
	return Uint8Array.from(atob(base64 + '='.repeat((4 - (base64.length % 4)) % 4)), (c) =>
		c.charCodeAt(0)
	);
}

/** @param {Uint8Array} bytes */
const hex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

/**
 * @typedef {{ format: 'RAW' | 'WEBAUTHN', signature: Uint8Array, authenticatorData?: Uint8Array, clientDataJSON?: Uint8Array }} DidProof
 *   as in @le-space/ucep (did.js)
 */

/**
 * A signer for `createConsumer({ did, signDid })`.
 *
 * @param {{
 *   credentialId: string,
 *   rpId: string,
 *   get?: (options: CredentialRequestOptions) => Promise<any>
 * }} init credentialId: the passkey that unlocked, base64url; rpId: its relying party
 */
export function passkeyDidSigner({
	credentialId,
	rpId,
	get = (options) => navigator.credentials.get(options)
}) {
	/** @type {Map<string, Promise<DidProof>>} proofs asked for ahead, by transcript hash */
	const ahead = new Map();

	/** @param {Uint8Array} transcriptHash @returns {Promise<DidProof>} */
	async function prove(transcriptHash) {
		const credential = /** @type {any} */ (
			await get({
				publicKey: {
					challenge: /** @type {BufferSource} */ (transcriptHash),
					rpId,
					allowCredentials: [
						{ type: 'public-key', id: /** @type {BufferSource} */ (fromBase64url(credentialId)) }
					],
					userVerification: 'preferred',
					timeout: 60_000
				}
			})
		);
		const response = credential?.response;
		if (!response?.signature) {
			const error = new Error('the passkey gave no signature');
			error.name = 'PasskeyError';
			throw error;
		}
		return {
			format: 'WEBAUTHN',
			signature: new Uint8Array(response.signature),
			authenticatorData: new Uint8Array(response.authenticatorData),
			clientDataJSON: new Uint8Array(response.clientDataJSON)
		};
	}

	return {
		/**
		 * Ask the passkey now, inside the click, for a transcript known before
		 * anything is sent.
		 *
		 * @param {Uint8Array} transcriptHash
		 */
		ahead(transcriptHash) {
			const proof = prove(transcriptHash);
			// Read by signDid, or dropped with the pairing that failed before it.
			proof.catch(() => {});
			ahead.set(hex(transcriptHash), proof);
			return proof;
		},
		/** Forget what was asked ahead (a pairing that failed). */
		clear() {
			ahead.clear();
		},
		/** @param {Uint8Array} transcriptHash */
		async signDid(transcriptHash) {
			const key = hex(transcriptHash);
			const waiting = ahead.get(key);
			ahead.delete(key);
			return waiting ?? prove(transcriptHash);
		}
	};
}
