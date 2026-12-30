// What the tool keeps between two calls, in one folder only this user of the
// computer can read:
//
//   peer-key       the seed of the tool's libp2p key. The app's grant belongs
//                  to this key's peer id, so whoever reads the file can
//                  propose drafts, and see what became of them, until the
//                  person ends the pairing in the app.
//   provider.json  the paired app: its peer id and the addresses it was at
//   grants.json    what the app granted (no secret in it)
//   door.json      the port and the certificate it waits with on this computer
//
// No invoice, no customer and no invitation is ever written here.

import { chmod, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';

/** @param {NodeJS.ProcessEnv} env */
export function stateFolder(env) {
	return (
		env.INVOICE_AGENT_HOME ||
		join(env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'le-space-invoice-agent')
	);
}

/** @param {string} folder */
export function openState(folder) {
	const file = (/** @type {string} */ name) => join(folder, name);

	/** @param {string} name */
	async function read(name) {
		try {
			return await readFile(file(name), 'utf8');
		} catch (error) {
			if (/** @type {NodeJS.ErrnoException} */ (error).code === 'ENOENT') return null;
			throw error;
		}
	}

	/** Whole or not at all: written beside the file, then put in its place. */
	async function write(/** @type {string} */ name, /** @type {string} */ text) {
		await mkdir(folder, { recursive: true, mode: 0o700 });
		await chmod(folder, 0o700);
		const beside = file(`${name}.${randomBytes(6).toString('hex')}.tmp`);
		try {
			await writeFile(beside, text, { mode: 0o600, flag: 'wx' });
			await rename(beside, file(name));
		} catch (error) {
			await rm(beside, { force: true });
			throw error;
		}
	}

	const json = async (/** @type {string} */ name) => JSON.parse((await read(name)) ?? 'null');

	return {
		/** The seed of the tool's peer key, made at the first pairing. */
		async peerSeed() {
			const kept = await read('peer-key');
			if (kept !== null) {
				const seed = Buffer.from(kept.trim(), 'base64url');
				// Never replaced by a new one: that would end the pairing unseen.
				if (seed.length !== 32) throw new Error(`${file('peer-key')} is damaged`);
				return new Uint8Array(seed);
			}
			const seed = randomBytes(32);
			await write('peer-key', `${seed.toString('base64url')}\n`);
			return new Uint8Array(seed);
		},

		/** @returns {Promise<{ peerId: string, addrs: string[] } | null>} */
		provider: () => json('provider.json'),
		/** @param {{ peerId: string, addrs: string[] }} provider */
		setProvider: (provider) => write('provider.json', JSON.stringify(provider, null, '\t')),
		forgetProvider: () => rm(file('provider.json'), { force: true }),
		forgetGrants: () => rm(file('grants.json'), { force: true }),

		/** @returns {Promise<import('./door.js').Door | null>} */
		door: () => json('door.json'),
		/** @param {import('./door.js').Door} door */
		setDoor: (door) => write('door.json', JSON.stringify(door, null, '\t')),

		/** The consumer's grants, as @le-space/ucep keeps them (store.js, KeyValue). */
		grants: {
			get: async (/** @type {string} */ key) => (await json('grants.json'))?.[key],
			async set(/** @type {string} */ key, /** @type {any} */ value) {
				const all = (await json('grants.json')) ?? {};
				await write('grants.json', JSON.stringify({ ...all, [key]: value }, null, '\t'));
			},
			async delete(/** @type {string} */ key) {
				const all = (await json('grants.json')) ?? {};
				delete all[key];
				await write('grants.json', JSON.stringify(all, null, '\t'));
			},
			values: async () => Object.values((await json('grants.json')) ?? {})
		}
	};
}
