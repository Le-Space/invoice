// Books an older build wrote open in this one (old-books.js). The backup was
// made by the build named in its `writtenWith`; here it is found by its passkey,
// opened with the backup key from its own vault, and restored into a node that
// never saw the books — every entry joined, and so verified, by this build's
// OrbitDB. All of it is made up.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createHeliaLight } from 'helia';
import { withLibp2p } from '@helia/libp2p';
import { withBitswap } from '@helia/bitswap';
import { createOrbitDB, useIdentityProvider } from '@orbitdb/core';
import * as dagCbor from '@ipld/dag-cbor';
import {
	OrbitDBWebAuthnIdentityProviderFunction,
	createSecretSigner,
	deriveAesKey
} from '@le-space/orbitdb-identity-provider-webauthn-did';
import { openAppBackup, restoreAppBackup } from '@le-space/orbitdb-storage-bridge/app-backup';

import { backupCipher, vaultOfBackup } from '../backup.js';
import { booksAccessController } from '../books-move.js';
import { VAULT_SLOT_INFO, valuesOfVault, vaultHasSlotFor } from '../books-vault.js';
import { payloadEncryption } from '../entry-encryption.js';
import { createOfflineLibp2p } from '../network.js';
import { BOOKS_IDENTITY_INFO, createBooksIdentities } from '../session-identities.js';
import { openStore } from '../store/repository.js';
import SealedDocuments from '../store/sealed-documents.js';
import { getSetting } from '../store/settings.js';
import { OLD_PASSKEY, OLD_RECORDS, readBackupFixture } from './old-books.js';

/** @type {any} */ let fixture;
/** @type {any} */ let values;
/** @type {any} */ let books;
/** @type {any} */ let node;

beforeAll(async () => {
	try {
		useIdentityProvider(OrbitDBWebAuthnIdentityProviderFunction);
	} catch {
		// already known
	}
	fixture = await readBackupFixture();
	const vault = await vaultOfBackup(fixture.backup);
	expect(await vaultHasSlotFor(vault, OLD_PASSKEY.rawCredentialId)).toBe(true);
	values = await valuesOfVault(vault, {
		slotKey: await deriveAesKey(OLD_PASSKEY.prfOutput, VAULT_SLOT_INFO),
		rawCredentialId: OLD_PASSKEY.rawCredentialId
	});
	books = await createSecretSigner(values.booksSecret, { info: BOOKS_IDENTITY_INFO });

	const helia = await withBitswap(
		withLibp2p(createHeliaLight({ codecs: [dagCbor] }), await createOfflineLibp2p())
	).start();
	const directory = await mkdtemp(join(tmpdir(), 'invoice-old-books-read-'));
	const identities = await createBooksIdentities(helia, books);
	const identity = await identities.createIdentity({
		provider: OrbitDBWebAuthnIdentityProviderFunction({ signer: books })
	});
	// @ts-expect-error `identities` is a documented option the bundled types omit
	const orbitdb = await createOrbitDB({ ipfs: helia, identities, identity, directory });
	node = { helia, orbitdb, directory };
}, 120_000);

afterAll(async () => {
	await node?.orbitdb?.stop();
	await node?.helia?.stop();
	if (node?.directory) await rm(node.directory, { recursive: true, force: true });
});

describe('books written by an older build', () => {
	it('a backup restores, and its records read back', async () => {
		const { decrypt } = await backupCipher(values.backupKey);
		const opened = await openAppBackup(fixture.backup, { decrypt, app: 'invoice' });

		const empty = await openStore({
			orbitdb: node.orbitdb,
			encryptionKey: values.dbKey,
			names: values.names,
			author: 'did:key:z6MkExampleAuthor',
			accessController: booksAccessController(books.did)
		});
		const addresses = Object.fromEntries(
			Object.entries(empty.databases()).map(([name, db]) => [name, db.address.toString()])
		);
		expect(await empty.invoices.list()).toEqual([]);
		await empty.close();

		const restored = await restoreAppBackup({
			orbitdb: node.orbitdb,
			opened,
			addresses,
			open: {
				type: SealedDocuments.type,
				Database: SealedDocuments({ indexBy: 'id' }),
				encryption: await payloadEncryption(values.dbKey),
				AccessController: booksAccessController(books.did)
			}
		});
		expect(restored.databases.every((/** @type {any} */ d) => d.joined > 0)).toBe(true);

		const back = await openStore({
			orbitdb: node.orbitdb,
			encryptionKey: values.dbKey,
			names: values.names,
			author: 'did:key:z6MkExampleAuthor',
			accessController: booksAccessController(books.did)
		});
		const [customer] = await back.customers.list();
		expect(customer).toMatchObject(OLD_RECORDS.customer);
		expect(await back.invoices.list()).toEqual([
			expect.objectContaining({ ...OLD_RECORDS.invoice, customerId: customer.id })
		]);
		expect(await getSetting(back.settings, 'invoice')).toEqual({
			issuerName: OLD_RECORDS.issuerName
		});
		await back.close();
	});
});
