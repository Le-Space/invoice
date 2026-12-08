// Writes the old-books fixtures (old-books.js). Skipped unless WRITE_FIXTURE=1:
// a fixture is written once, by the build whose output it keeps, and then only
// read. To write one again, check out that build and run there
//
//   WRITE_FIXTURE=1 pnpm --filter @le-space/invoice-app exec vitest --run src/lib/fixtures/old-books.write.spec.js
//
// (`-t` with a test's name writes only that fixture). Both fixtures were written
// on main at 93c1ed0 (@orbitdb/core 4.0.0, helia 7.1.16, @helia/bitswap 4.0.6,
// libp2p 3.5.1, @le-space/orbitdb-storage-bridge 0.17.0,
// @le-space/orbitdb-identity-provider-webauthn-did 0.12.2).
import { describe, it } from 'vitest';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createHeliaLight } from 'helia';
import { withLibp2p } from '@helia/libp2p';
import { withBitswap } from '@helia/bitswap';
import { createOrbitDB, useIdentityProvider } from '@orbitdb/core';
import * as dagCbor from '@ipld/dag-cbor';
import {
	OrbitDBWebAuthnIdentityProviderFunction,
	createSecretSigner
} from '@le-space/orbitdb-identity-provider-webauthn-did';

import { LevelBlockstore } from 'blockstore-level';
import { LevelDatastore } from 'datastore-level';

import { buildBackup } from '../backup.js';
import { booksAccessController } from '../books-move.js';
import { ensureBackupKeys, ensureBooksSecret, openBooksVault } from '../books-vault.js';
import { createOfflineLibp2p } from '../network.js';
import { BOOKS_IDENTITY_INFO, createBooksIdentities } from '../session-identities.js';
import { openStore } from '../store/repository.js';
import { STORAGE_PATHS } from '../node.js';
import { FIXTURES, OLD_PASSKEY, OLD_RECORDS, dumpStores } from './old-books.js';

/** localStorage, in memory. */
function memoryStorage() {
	const items = new Map();
	return /** @type {Storage} */ ({
		getItem: (key) => (items.has(key) ? items.get(key) : null),
		setItem: (key, value) => void items.set(key, String(value)),
		removeItem: (key) => void items.delete(key),
		clear: () => items.clear(),
		key: (i) => [...items.keys()][i] ?? null,
		get length() {
			return items.size;
		}
	});
}

/** The installed versions of what writes the books. */
async function versions() {
	const app = JSON.parse(await readFile(new URL('../../../package.json', import.meta.url), 'utf8'));
	/** @type {Record<string, string>} */
	const out = {};
	for (const name of [
		'@orbitdb/core',
		'helia',
		'@helia/libp2p',
		'@helia/bitswap',
		'libp2p',
		'@le-space/orbitdb-storage-bridge',
		'@le-space/orbitdb-identity-provider-webauthn-did'
	]) {
		out[name] = app.dependencies[name];
	}
	return out;
}

describe.skipIf(process.env.WRITE_FIXTURE !== '1')('writing the old-books fixtures', () => {
	it('a backup of made-up books', async () => {
		try {
			useIdentityProvider(OrbitDBWebAuthnIdentityProviderFunction);
		} catch {
			// already known
		}
		const storage = memoryStorage();
		const opened = await ensureBackupKeys(
			await ensureBooksSecret(await openBooksVault({ ...OLD_PASSKEY, storage }), storage),
			storage
		);
		const books = await createSecretSigner(/** @type {Uint8Array} */ (opened.values.booksSecret), {
			info: BOOKS_IDENTITY_INFO
		});
		const helia = await withBitswap(
			withLibp2p(createHeliaLight({ codecs: [dagCbor] }), await createOfflineLibp2p())
		).start();
		const directory = await mkdtemp(join(tmpdir(), 'invoice-old-books-'));
		try {
			const identities = await createBooksIdentities(helia, books);
			const identity = await identities.createIdentity({
				provider: OrbitDBWebAuthnIdentityProviderFunction({ signer: books })
			});
			// @ts-expect-error `identities` is a documented option the bundled types omit
			const orbitdb = await createOrbitDB({ ipfs: helia, identities, identity, directory });
			const store = await openStore({
				orbitdb,
				encryptionKey: opened.values.dbKey,
				names: opened.values.names,
				author: 'did:key:z6MkExampleAuthor',
				accessController: booksAccessController(books.did)
			});
			const customer = await store.customers.put({ ...OLD_RECORDS.customer });
			await store.invoices.put({ ...OLD_RECORDS.invoice, customerId: customer.id });
			await store.settings.put({
				key: 'invoice',
				value: { issuerName: OLD_RECORDS.issuerName }
			});
			const createdAt = '2026-12-08T12:00:00.000Z';
			const { bytes } = await buildBackup({
				databases: store.databases(),
				vault: opened.vault,
				backupKey: /** @type {Uint8Array} */ (opened.values.backupKey),
				appVersion: 'fixture',
				now: () => new Date(createdAt)
			});
			await store.close();
			await orbitdb.stop();
			await writeFile(
				FIXTURES.backup,
				`${JSON.stringify(
					{
						writtenWith: await versions(),
						createdAt,
						backup: Buffer.from(bytes).toString('base64')
					},
					null,
					'\t'
				)}\n`
			);
		} finally {
			await helia.stop();
			await rm(directory, { recursive: true, force: true });
		}
	}, 120_000);

	it('books on disk', async () => {
		try {
			useIdentityProvider(OrbitDBWebAuthnIdentityProviderFunction);
		} catch {
			// already known
		}
		const storage = memoryStorage();
		const opened = await ensureBackupKeys(
			await ensureBooksSecret(await openBooksVault({ ...OLD_PASSKEY, storage }), storage),
			storage
		);
		const books = await createSecretSigner(/** @type {Uint8Array} */ (opened.values.booksSecret), {
			info: BOOKS_IDENTITY_INFO
		});
		const root = await mkdtemp(join(tmpdir(), 'invoice-old-disk-'));
		try {
			// As node.js starts a session, below `root` instead of IndexedDB.
			const blockstore = new LevelBlockstore(join(root, STORAGE_PATHS.blockstore));
			const datastore = new LevelDatastore(join(root, STORAGE_PATHS.datastore));
			const helia = await withBitswap(
				withLibp2p(
					createHeliaLight({
						codecs: [dagCbor],
						blockstore,
						datastore
					}),
					await createOfflineLibp2p()
				)
			).start();
			const identities = await createBooksIdentities(helia, books);
			const identity = await identities.createIdentity({
				provider: OrbitDBWebAuthnIdentityProviderFunction({ signer: books })
			});
			const orbitdb = await createOrbitDB({
				ipfs: helia,
				// @ts-expect-error `identities` is a documented option the bundled types omit
				identities,
				identity,
				directory: join(root, STORAGE_PATHS.orbitdb)
			});
			const store = await openStore({
				orbitdb,
				encryptionKey: opened.values.dbKey,
				names: opened.values.names,
				author: 'did:key:z6MkExampleAuthor',
				accessController: booksAccessController(books.did)
			});
			const customer = await store.customers.put({ ...OLD_RECORDS.customer });
			await store.invoices.put({ ...OLD_RECORDS.invoice, customerId: customer.id });
			await store.settings.put({
				key: 'invoice',
				value: { issuerName: OLD_RECORDS.issuerName }
			});
			await store.close();
			await orbitdb.stop();
			await helia.stop();
			// Helia leaves the stores it was given open.
			await blockstore.close();
			await datastore.close();

			/** @type {Record<string, string>} */
			const localStorageItems = {};
			for (let i = 0; i < storage.length; i++) {
				const key = /** @type {string} */ (storage.key(i));
				localStorageItems[key] = /** @type {string} */ (storage.getItem(key));
			}
			await writeFile(
				FIXTURES.disk,
				`${JSON.stringify(
					{
						writtenWith: await versions(),
						localStorage: localStorageItems,
						stores: await dumpStores(root)
					},
					null,
					'\t'
				)}\n`
			);
		} finally {
			await rm(root, { recursive: true, force: true });
		}
	}, 120_000);
});
