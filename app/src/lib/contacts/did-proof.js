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
