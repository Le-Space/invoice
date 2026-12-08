// Books written by an older build, kept as a file, so that a newer build is
// tested against what users already have: `old-books.write.spec.js` writes
// them, `old-books.spec.js` opens them. Everything in them is made up: the
// passkey is bytes counted up, the records are example ones.
import { mkdir, readFile, readdir } from 'node:fs/promises';
import { join, relative } from 'node:path';

import { LevelDatastore } from 'datastore-level';

/** The passkey the old books were made with: not a secret, a test value. */
export const OLD_PASSKEY = Object.freeze({
	prfOutput: Uint8Array.from({ length: 32 }, (_, i) => i + 1),
	rawCredentialId: Uint8Array.from({ length: 16 }, (_, i) => 0xa0 + i)
});

/** What the old books hold; the reading test expects exactly this. */
export const OLD_RECORDS = Object.freeze({
	customer: { name: 'Wolkenfabrik Hosting GmbH', city: 'Musterstadt' },
	invoice: { number: '2026-00001-001', totalCents: 12500 },
	issuerName: 'Beispiel Software UG'
});

/** Where each written fixture lives. */
export const FIXTURES = Object.freeze({
	backup: new URL('./backup-bridge-0.17.0.json', import.meta.url),
	disk: new URL('./books-on-disk-orbitdb-4.0.0.json', import.meta.url)
});

/**
 * A Level store at `path`, bytes in and out, of the class the app's stores are
 * made with (classic-level in Node, browser-level over IndexedDB in the page),
 * taken from datastore-level so that it is the one installed. The probe that
 * gives the class opens itself, so it is closed before the store is opened.
 *
 * @param {string} path
 * @returns {Promise<any>} open
 */
async function openLevel(path) {
	const probe = /** @type {any} */ (new LevelDatastore(path)).db;
	await probe.close();
	const db = new probe.constructor(path, { keyEncoding: 'view', valueEncoding: 'view' });
	await db.open();
	return db;
}

/** @param {string} directory @returns {Promise<string[]>} every Level store below it */
async function levelStores(directory) {
	/** @type {string[]} */
	const found = [];
	const walk = async (/** @type {string} */ dir) => {
		const entries = await readdir(dir, { withFileTypes: true });
		if (entries.some((e) => e.isFile() && e.name === 'CURRENT')) return void found.push(dir);
		for (const e of entries) if (e.isDirectory()) await walk(join(dir, e.name));
	};
	await walk(directory);
	return found.sort();
}

/**
 * What the books' stores below `directory` hold, key by key: the blockstore,
 * the datastore and OrbitDB's own (heads, indexes, manifests). In the page the
 * same keys and values sit in IndexedDB; what is kept here is them, not
 * LevelDB's files.
 *
 * @param {string} directory
 * @returns {Promise<Record<string, [string, string][]>>} by path below `directory`, base64 pairs
 */
export async function dumpStores(directory) {
	/** @type {Record<string, [string, string][]>} */
	const out = {};
	for (const path of await levelStores(directory)) {
		const db = await openLevel(path);
		/** @type {[string, string][]} */
		const pairs = [];
		for await (const [key, value] of db.iterator()) {
			pairs.push([Buffer.from(key).toString('base64'), Buffer.from(value).toString('base64')]);
		}
		await db.close();
		out[relative(directory, path)] = pairs;
	}
	return out;
}

/**
 * Put dumped stores back below `directory`.
 *
 * @param {string} directory
 * @param {Record<string, [string, string][]>} stores from `dumpStores`
 */
export async function loadStores(directory, stores) {
	for (const [path, pairs] of Object.entries(stores)) {
		await mkdir(join(directory, path), { recursive: true });
		const db = await openLevel(join(directory, path));
		await db.batch(
			pairs.map(([key, value]) => ({
				type: 'put',
				key: new Uint8Array(Buffer.from(key, 'base64')),
				value: new Uint8Array(Buffer.from(value, 'base64'))
			}))
		);
		await db.close();
	}
}

/**
 * @param {URL} url
 * @returns {Promise<{ writtenWith: Record<string, string>, createdAt: string, backup: Uint8Array }>}
 */
export async function readBackupFixture(url = FIXTURES.backup) {
	const json = JSON.parse(await readFile(url, 'utf8'));
	return { ...json, backup: new Uint8Array(Buffer.from(json.backup, 'base64')) };
}
