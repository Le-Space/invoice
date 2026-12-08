// Backing the books up on Aleph, from the browser alone (Le-Space/invoice#28).
//
// One file per backup, the storage bridge's application backup (`OSBA`,
// @le-space/orbitdb-storage-bridge/app-backup):
//   - in front, read without a key, the books' vault as this browser keeps it
//     (books-vault.js): one sealed slot per registered passkey, the values
//     sealed under the vault key. A passkey that was registered when the
//     backup was made finds the keys to the rest there, on any device; one
//     added later opens only the backups made after it;
//   - behind it, the three collections block by block (`bundleDatabases`),
//     sealed with the vault's `backupKey` (AES-GCM).
//
// The browser signs the STORE message that has Aleph keep it, with the vault's
// `alephKey`, for the paying account (`owner`) and paid in credits, and uploads
// the file with that message beside it to the Aleph API's `add_file`. That account is belege's
// bridge account. It lets this key send STORE on INVOICE-BACKUP once
// (`pnpm setup:aleph -- --authorize <address> --channel INVOICE-BACKUP`,
// Le-Space/belege#263), and Aleph charges it, never this key (measured
// 2026-10-03, NiKrause/orbitdb-storage-bridge#147). The bridge does not have to
// run for a backup.
//
// What leaves: the sealed file to the Aleph API (Aleph sees its size and this
// device's IP address, not what is in it), with the STORE message naming this
// key's address, the account's, the file's id and its size; and, to
// show the state, reads of the account's grants and credits there.
//
// The storage bridge and the curve code are loaded only here, when a backup is
// made or checked, not with the page.

import { vaultHasSlotFor } from './books-vault.js';
import { getSetting, setSetting } from './store/settings.js';

/** The Aleph channel invoice's backups are kept on, and found by. */
export const BACKUP_CHANNEL = 'INVOICE-BACKUP';
/** The settings record with the paying account's address. */
export const BACKUP_OWNER_SETTING = 'backup/owner';
/** The settings record with the backups made, newest first. */
export const BACKUPS_SETTING = 'backup/history';
/** The newest this many are kept in the list; older backups stay where they are. */
export const KEEP = 50;
/**
 * The settings record with the addresses of Aleph keys a removed passkey knew
 * (books-vault.js `renewBooksVault`): kept until the paying account no longer
 * allows them.
 */
export const RETIRED_SETTING = 'backup/retired';

/** In E2E builds only: where a fake Aleph runs, set by the test. */
export const E2E_ALEPH_URL_KEY = 'invoice.e2e.alephUrl';

const ALEPH = Object.freeze({
	ingestUrl: 'https://ipfs.aleph.cloud/api/v0/add',
	apiHost: 'https://api2.aleph.im',
	gateways: ['https://ipfs.aleph.cloud/ipfs']
});

/** @typedef {{ ingestUrl: string, apiHost: string, gateways: string[] }} AlephEndpoints */

/** @returns {AlephEndpoints} */
export function alephEndpoints() {
	// Written inline so every other build drops it.
	if (import.meta.env.VITE_E2E === 'true') {
		const base = globalThis.localStorage?.getItem(E2E_ALEPH_URL_KEY);
		if (base) return { ingestUrl: `${base}/api/v0/add`, apiHost: base, gateways: [`${base}/ipfs`] };
	}
	return ALEPH;
}

/**
 * When a backup is made, and the name its file gets at Aleph's IPFS host.
 *
 * @param {Date} [at]
 */
export function backupMoment(at = new Date()) {
	return {
		at,
		name: `invoice-${at.toISOString().slice(0, 16).replace('T', '-').replace(':', '')}.backup`
	};
}

/** The app's release, as the build names it; written into each backup. */
export const appRelease = () =>
	typeof __BUILD_RELEASE__ === 'string' && __BUILD_RELEASE__ ? __BUILD_RELEASE__ : 'dev';

/** @param {unknown} value */
export const isAddress = (value) =>
	typeof value === 'string' && /^0x[0-9a-fA-F]{40}$/.test(value.trim());

/**
 * @typedef {object} BackupRecord
 * @property {string} at ISO 8601
 * @property {string} cid what Aleph's IPFS host answered: the id to fetch the file by
 * @property {number} size bytes, sealed
 * @property {string} status Aleph's: `processed` is kept
 * @property {string} itemHash the STORE message
 * @property {string} owner the paying account
 * @property {string} sender this key's address
 * @property {Record<string, number>} entries log entries per collection
 * @property {string[]} [slots] the slot ids of the vault in front: the passkeys that open
 *   it (`slotIdFor`). Not known for backups made before it was kept.
 */

/** @param {any} settings @returns {Promise<BackupRecord[]>} */
export async function loadBackups(settings) {
	const list = await getSetting(settings, BACKUPS_SETTING);
	return Array.isArray(list) ? list : [];
}

/** @param {any} settings @param {BackupRecord} record @returns {Promise<BackupRecord[]>} */
export async function rememberBackup(settings, record) {
	const list = [record, ...(await loadBackups(settings))].slice(0, KEEP);
	await setSetting(settings, BACKUPS_SETTING, list);
	return list;
}

/**
 * Which of the books' passkeys a backup opens: those that had a slot in the
 * vault when it was made. A passkey added since does not open it, and one
 * removed since still does.
 *
 * @template {{ kid: string }} K
 * @param {BackupRecord | undefined} record
 * @param {K[]} keys the passkeys the vault has a slot for now
 * @returns {{ opens: K[], misses: K[], gone: number } | null} `gone`: passkeys
 *   removed since that still open it; null when the record does not say
 */
export function backupCoverage(record, keys) {
	if (!Array.isArray(record?.slots)) return null;
	const slots = new Set(record.slots);
	const now = new Set(keys.map((key) => key.kid));
	return {
		opens: keys.filter((key) => slots.has(key.kid)),
		misses: keys.filter((key) => !slots.has(key.kid)),
		gone: record.slots.filter((kid) => !now.has(kid)).length
	};
}

/** @param {any} settings @returns {Promise<{ address: string, at: string }[]>} */
export async function loadRetired(settings) {
	const list = await getSetting(settings, RETIRED_SETTING);
	return Array.isArray(list)
		? list.filter((entry) => isAddress(entry?.address) && typeof entry?.at === 'string')
		: [];
}

/**
 * Remember an Aleph key's address that a removed passkey knew, so the page
 * asks for its grant to be taken back.
 *
 * @param {any} settings
 * @param {string} address
 * @param {Date} [at]
 */
export async function retireAddress(settings, address, at = new Date()) {
	const list = await loadRetired(settings);
	if (list.some((entry) => entry.address === address)) return list;
	const next = [...list, { address, at: at.toISOString() }];
	await setSetting(settings, RETIRED_SETTING, next);
	return next;
}

/**
 * Forget the retired addresses the paying account no longer allows.
 *
 * @param {any} settings
 * @param {{ address: string, at: string }[]} list the ones still allowed
 */
export async function keepRetired(settings, list) {
	await setSetting(settings, RETIRED_SETTING, list);
	return list;
}

/** @param {any} settings @returns {Promise<string | null>} */
export async function loadBackupOwner(settings) {
	const owner = await getSetting(settings, BACKUP_OWNER_SETTING);
	return isAddress(owner) ? owner : null;
}

/**
 * Keep the paying account's address, in EIP-55 form (Aleph keys accounts by it).
 *
 * @param {any} settings
 * @param {string} address
 * @returns {Promise<string>} as kept
 */
export async function saveBackupOwner(settings, address) {
	if (!isAddress(address)) throw new TypeError('not an address');
	const { toChecksumAddress } = await import('./aleph-signer.js');
	const owner = toChecksumAddress(address.trim());
	await setSetting(settings, BACKUP_OWNER_SETTING, owner);
	return owner;
}

/** This key's address: what the grant names. @param {Uint8Array} alephKey */
export async function backupAddressOf(alephKey) {
	const { alephAddressOf } = await import('./aleph-signer.js');
	return alephAddressOf(alephKey);
}

/**
 * Has the paying account let this key send STORE on INVOICE-BACKUP? Read from
 * its `security` aggregate on Aleph, which anyone may read.
 *
 * @param {{ owner: string, address: string, endpoints?: AlephEndpoints, fetch?: typeof fetch }} params
 * @returns {Promise<boolean>}
 */
export async function isGranted({ owner, address, endpoints = alephEndpoints(), fetch: f }) {
	const { createAlephAuthorizer } =
		await import('@le-space/orbitdb-storage-bridge/backends/aleph-pin');
	const authorizer = createAlephAuthorizer({
		owner,
		// Only read here; the account's key is belege's bridge's, never this page's.
		sign: async () => {
			throw new Error('reading only');
		},
		apiHost: endpoints.apiHost,
		...(f ? { fetch: f } : {})
	});
	const same = (/** @type {unknown} */ a, /** @type {unknown} */ b) =>
		String(a).toLowerCase() === String(b).toLowerCase();
	return (await authorizer.read()).some(
		(grant) =>
			same(grant.address, address) &&
			(!grant.types?.length || grant.types.includes('STORE')) &&
			(!grant.channels?.length || grant.channels.includes(BACKUP_CHANNEL))
	);
}

/**
 * The paying account's credits, or null when Aleph does not say.
 *
 * @param {{ owner: string, endpoints?: AlephEndpoints, fetch?: typeof fetch }} params
 * @returns {Promise<number | null>}
 */
export async function creditsOf({ owner, endpoints = alephEndpoints(), fetch: f = fetch }) {
	const response = await f(`${endpoints.apiHost}/api/v0/addresses/${owner}/balance`);
	if (!response.ok) return null;
	const body = await response.json().catch(() => ({}));
	return Number.isFinite(body?.credit_balance) ? body.credit_balance : null;
}

/**
 * AES-GCM with the vault's backup key, in the shape the storage bridge takes.
 *
 * @param {Uint8Array} backupKey
 */
export async function backupCipher(backupKey) {
	const key = await crypto.subtle.importKey(
		'raw',
		/** @type {BufferSource} */ (backupKey),
		'AES-GCM',
		false,
		['encrypt', 'decrypt']
	);
	return {
		/** @param {Uint8Array} plaintext */
		encrypt: async (plaintext) => {
			const iv = crypto.getRandomValues(new Uint8Array(12));
			const ciphertext = new Uint8Array(
				await crypto.subtle.encrypt(
					{ name: 'AES-GCM', iv },
					key,
					/** @type {BufferSource} */ (plaintext)
				)
			);
			return { ciphertext, iv };
		},
		/** @param {Uint8Array} ciphertext @param {Uint8Array} iv */
		decrypt: async (ciphertext, iv) =>
			new Uint8Array(
				await crypto.subtle.decrypt(
					{ name: 'AES-GCM', iv: /** @type {BufferSource} */ (iv) },
					key,
					/** @type {BufferSource} */ (ciphertext)
				)
			)
	};
}

/**
 * The backup file: the vault in front, the collections sealed behind it.
 *
 * @param {object} params
 * @param {Record<string, any>} params.databases the store's databases, by collection
 * @param {any} params.vault the vault record, as books-vault.js keeps it
 * @param {Uint8Array} params.backupKey from the vault
 * @param {string} [params.appVersion]
 * @param {() => Date} [params.now]
 * @param {(progress: any) => void} [params.onProgress]
 * @returns {Promise<{ bytes: Uint8Array, manifest: any, blocks: number, carBytes: number }>}
 */
export async function buildBackup({ databases, vault, backupKey, appVersion, now, onProgress }) {
	const { buildAppBackup } = await import('@le-space/orbitdb-storage-bridge/app-backup');
	const { encrypt } = await backupCipher(backupKey);
	return buildAppBackup({
		app: 'invoice',
		databases,
		encrypt,
		header: new TextEncoder().encode(JSON.stringify(vault)),
		appVersion,
		now,
		onProgress
	});
}

/** Aleph did not keep a backup; `reason` says why, when Aleph said. */
export class BackupRefusedError extends Error {
	/** @param {'credits' | 'rejected'} kind @param {Record<string, unknown>} reason */
	constructor(kind, reason) {
		super(
			kind === 'credits'
				? 'Aleph wants more credits for a day of this backup.'
				: 'Aleph did not keep the backup.'
		);
		this.name = 'BackupRefusedError';
		this.kind = kind;
		this.reason = reason;
	}
}

/**
 * Upload the file and have Aleph keep it: a STORE signed with this key for the
 * paying account, paid in credits, followed until Aleph has decided.
 *
 * @param {object} params
 * @param {Uint8Array} params.bytes the backup file
 * @param {string} params.name the file's name at Aleph's IPFS host
 * @param {string} params.owner the paying account
 * @param {Uint8Array} params.alephKey from the vault
 * @param {AlephEndpoints} [params.endpoints]
 * @param {typeof fetch} [params.fetch]
 * @param {{ timeout?: number, interval?: number }} [params.settle]
 * @param {(step: 'uploading' | 'keeping') => void} [params.onStep]
 * @returns {Promise<{ cid: string, itemHash: string, status: string, sender: string }>}
 * @throws {BackupRefusedError} when Aleph refuses to keep it
 */
export async function keepBackup({
	bytes,
	name,
	owner,
	alephKey,
	endpoints = alephEndpoints(),
	fetch: f,
	settle = {},
	onStep
}) {
	const [
		{ createAlephBackend },
		{ createAlephPin, waitForMessage },
		{ alephAddressOf, alephSign }
	] = await Promise.all([
		import('@le-space/orbitdb-storage-bridge/backends/aleph'),
		import('@le-space/orbitdb-storage-bridge/backends/aleph-pin'),
		import('./aleph-signer.js')
	]);
	const withFetch = f ? { fetch: f } : {};
	const sender = alephAddressOf(alephKey);
	const pin = createAlephPin({
		sender,
		owner,
		sign: async (_address, message) => alephSign(alephKey, message),
		apiHost: endpoints.apiHost,
		channel: BACKUP_CHANNEL,
		...withFetch
	});

	// The file and its signed STORE go up in one call, to the API's `add_file`.
	// Since about 2026-11-04 Aleph no longer keeps a file whose STORE follows
	// separately after an upload to its IPFS host: that STORE fails with "File
	// not found" (orbitdb-storage-bridge 0.28.0).
	onStep?.('uploading');
	/** @type {{ id: string, itemHash?: string, status?: string }} */
	const handle = await createAlephBackend({
		ingestUrl: endpoints.ingestUrl,
		apiHost: endpoints.apiHost,
		gateways: endpoints.gateways,
		pin,
		...withFetch
	}).putBlob(bytes, { name, contentType: 'application/octet-stream' });

	onStep?.('keeping');
	// A backend that uploaded without the STORE leaves it to be sent here.
	const sent = handle.itemHash
		? { itemHash: handle.itemHash, status: handle.status ?? 'pending' }
		: // The bridge's types omit `size`, which its STORE carries (aleph-pin.js).
			await /** @type {(cid: string, meta: { size: number }) => Promise<{ itemHash: string, status: string }>} */ (
				pin
			)(handle.id, { size: bytes.length });
	/** @type {any} */
	const final =
		sent.status === 'pending'
			? await waitForMessage(sent.itemHash, {
					apiHost: endpoints.apiHost,
					timeout: settle.timeout ?? 60_000,
					interval: settle.interval ?? 2_000,
					...withFetch
				})
			: sent;
	if (final.status === 'rejected') {
		const why = final.details?.errors?.[0];
		if (why && typeof why === 'object' && why.required_credits !== undefined) {
			throw new BackupRefusedError('credits', {
				credits: Math.floor(Number(why.account_credits)),
				required: Math.ceil(Number(why.required_credits))
			});
		}
		throw new BackupRefusedError('rejected', { errorCode: final.errorCode ?? null });
	}
	return { cid: handle.id, itemHash: sent.itemHash, status: final.status, sender };
}

/**
 * The backups kept for the paying account, newest first, from Aleph's public
 * messages API — all an empty device needs is the account's address.
 *
 * @param {{ owner: string, endpoints?: AlephEndpoints, fetch?: typeof fetch }} params
 * @returns {Promise<{ cid: string, itemHash: string, sender: string, owner: string, time: number }[]>}
 */
export async function findBackups({ owner, endpoints = alephEndpoints(), fetch: f }) {
	const { listAlephStores } = await import('@le-space/orbitdb-storage-bridge/backends/aleph-pin');
	const { stores } = await listAlephStores({
		owner,
		channel: BACKUP_CHANNEL,
		apiHost: endpoints.apiHost,
		...(f ? { fetch: f } : {})
	});
	return stores;
}

/**
 * A backup file, from Aleph's gateway.
 *
 * @param {string} cid
 * @param {{ endpoints?: AlephEndpoints, fetch?: typeof fetch }} [options]
 * @returns {Promise<Uint8Array>}
 */
export async function fetchBackup(cid, { endpoints = alephEndpoints(), fetch: f } = {}) {
	const { fetchFromGateways } = await import('@le-space/orbitdb-storage-bridge/gateway-fetch');
	return fetchFromGateways(cid, { gateways: endpoints.gateways, ...(f ? { fetchImpl: f } : {}) });
}

/**
 * The vault a backup carries in front, read without any key.
 *
 * @param {Uint8Array} bytes
 * @returns {Promise<any>}
 */
export async function vaultOfBackup(bytes) {
	const { readAppBackupHeader } = await import('@le-space/orbitdb-storage-bridge/app-backup');
	const { header } = readAppBackupHeader(bytes);
	return JSON.parse(new TextDecoder().decode(header));
}

/**
 * The newest backup whose vault has a slot for this passkey — found by the
 * credential id alone, before any PRF is asked.
 *
 * @param {object} params
 * @param {{ cid: string, time: number }[]} params.stores from `findBackups`, newest first
 * @param {Uint8Array} params.rawCredentialId
 * @param {(cid: string) => Promise<Uint8Array>} [params.fetchBytes]
 * @param {number} [params.limit] how many backups are looked into
 * @returns {Promise<{ picked: { bytes: Uint8Array, vault: any, at: string, cid: string, store: any } | null, unreachable: number }>}
 *   `unreachable` counts the backups that could not be fetched or read
 */
export async function pickBackup({
	stores,
	rawCredentialId,
	fetchBytes = (cid) => fetchBackup(cid),
	limit = 20
}) {
	let unreachable = 0;
	for (const store of stores.slice(0, limit)) {
		let bytes;
		let vault;
		try {
			bytes = await fetchBytes(store.cid);
			vault = await vaultOfBackup(bytes);
		} catch {
			unreachable += 1;
			continue;
		}
		if (await vaultHasSlotFor(vault, rawCredentialId)) {
			return {
				picked: {
					bytes,
					vault,
					at: new Date(store.time * 1000).toISOString(),
					cid: store.cid,
					store
				},
				unreachable
			};
		}
	}
	return { picked: null, unreachable };
}
