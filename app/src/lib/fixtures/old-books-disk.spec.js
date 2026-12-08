// Books an older build left on a device open in this one (old-books.js): the
// vault from localStorage, the blockstore, the datastore and OrbitDB's own
// stores, key by key as that build wrote them (`writtenWith` in the fixture),
// put back below a directory and opened the way node.js opens a session.
// Every entry still verifies under this build's OrbitDB, the records read
// back, and the books take a new record. All of it is made up.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createHeliaLight } from 'helia';
import { withLibp2p } from '@helia/libp2p';
import { withBitswap } from '@helia/bitswap';
import { Entry, createOrbitDB, useIdentityProvider } from '@orbitdb/core';
import * as dagCbor from '@ipld/dag-cbor';
import { LevelBlockstore } from 'blockstore-level';
import { LevelDatastore } from 'datastore-level';
import {
	OrbitDBWebAuthnIdentityProviderFunction,
	createSecretSigner
} from '@le-space/orbitdb-identity-provider-webauthn-did';

import { booksAccessController } from '../books-move.js';
import { openBooksVault } from '../books-vault.js';
import { createOfflineLibp2p } from '../network.js';
import { STORAGE_PATHS } from '../node.js';
import { BOOKS_IDENTITY_INFO, createBooksIdentities } from '../session-identities.js';
import { openStore } from '../store/repository.js';
import { getSetting } from '../store/settings.js';
import { FIXTURES, OLD_PASSKEY, OLD_RECORDS, loadStores } from './old-books.js';

/** localStorage, in memory, holding `items`. @param {Record<string, string>} items */
function memoryStorage(items) {
	const map = new Map(Object.entries(items));
	return /** @type {Storage} */ ({
		getItem: (key) => (map.has(key) ? map.get(key) : null),
		setItem: (key, value) => void map.set(key, String(value)),
		removeItem: (key) => void map.delete(key),
		clear: () => map.clear(),
		key: (i) => [...map.keys()][i] ?? null,
		get length() {
			return map.size;
		}
	});
}

/** @type {string} */ let root;
/** @type {any} */ let values;
/** @type {any} */ let books;

/** A session's node below `root`, as node.js starts one. */
async function startNode() {
	const blockstore = new LevelBlockstore(join(root, STORAGE_PATHS.blockstore));
	const datastore = new LevelDatastore(join(root, STORAGE_PATHS.datastore));
	const helia = await withBitswap(
		withLibp2p(
			createHeliaLight({ codecs: [dagCbor], blockstore, datastore }),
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
		encryptionKey: values.dbKey,
		names: values.names,
		author: 'did:key:z6MkExampleAuthor',
		accessController: booksAccessController(books.did)
	});
	return {
		identities,
		store,
		async stop() {
			await store.close();
			await orbitdb.stop();
			await helia.stop();
			// Helia leaves the stores it was given open.
			await blockstore.close();
			await datastore.close();
		}
	};
}

beforeAll(async () => {
	try {
		useIdentityProvider(OrbitDBWebAuthnIdentityProviderFunction);
	} catch {
		// already known
	}
	const fixture = JSON.parse(await readFile(FIXTURES.disk, 'utf8'));
	root = await mkdtemp(join(tmpdir(), 'invoice-old-disk-read-'));
	await loadStores(root, fixture.stores);
	const opened = await openBooksVault({
		...OLD_PASSKEY,
		storage: memoryStorage(fixture.localStorage)
	});
	// The vault the old build made, not a new one.
	expect(opened.created).toBe(false);
	values = opened.values;
	books = await createSecretSigner(/** @type {Uint8Array} */ (values.booksSecret), {
		info: BOOKS_IDENTITY_INFO
	});
}, 120_000);

afterAll(async () => {
	if (root) await rm(root, { recursive: true, force: true });
});

describe('books an older build left on the device', () => {
	it('open, every entry verifies, the records read back, and the books write on', async () => {
		const first = await startNode();
		try {
			const { store, identities } = first;
			for (const db of Object.values(store.databases())) {
				const entries = await /** @type {any} */ (db).log.values();
				for (const entry of entries) {
					expect(await Entry.verify(identities, entry)).toBe(true);
				}
			}
			const [customer] = await store.customers.list();
			expect(customer).toMatchObject(OLD_RECORDS.customer);
			expect(await store.invoices.list()).toEqual([
				expect.objectContaining({ ...OLD_RECORDS.invoice, customerId: customer.id })
			]);
			expect(await getSetting(store.settings, 'invoice')).toEqual({
				issuerName: OLD_RECORDS.issuerName
			});
			await store.invoices.put({
				number: '2026-00001-002',
				customerId: customer.id,
				totalCents: 4200
			});
		} finally {
			await first.stop();
		}

		// And again, from what this build left.
		const second = await startNode();
		try {
			const numbers = (await second.store.invoices.list()).map((/** @type {any} */ r) => r.number);
			expect(numbers.sort()).toEqual(['2026-00001-001', '2026-00001-002']);
		} finally {
			await second.stop();
		}
	});
});
