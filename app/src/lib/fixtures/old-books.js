// Books written by an older build, kept as a file, so that a newer build is
// tested against what users already have: `old-books.write.spec.js` writes
// them, `old-books.spec.js` opens them. Everything in them is made up: the
// passkey is bytes counted up, the records are example ones.
import { readFile } from 'node:fs/promises';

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
	backup: new URL('./backup-bridge-0.17.0.json', import.meta.url)
});

/**
 * @param {URL} url
 * @returns {Promise<{ writtenWith: Record<string, string>, createdAt: string, backup: Uint8Array }>}
 */
export async function readBackupFixture(url = FIXTURES.backup) {
	const json = JSON.parse(await readFile(url, 'utf8'));
	return { ...json, backup: new Uint8Array(Buffer.from(json.backup, 'base64')) };
}
