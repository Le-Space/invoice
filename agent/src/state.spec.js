import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openState, stateFolder } from './state.js';

/** @type {string} */ let base;
/** @type {string} */ let folder;
beforeEach(async () => {
	base = await mkdtemp(join(tmpdir(), 'invoice-agent-'));
	folder = join(base, 'state');
});
afterEach(() => rm(base, { recursive: true, force: true }));

describe('state', () => {
	it('keeps one peer key, readable for this user only', async () => {
		const seed = await openState(folder).peerSeed();
		expect(seed).toHaveLength(32);
		expect(await openState(folder).peerSeed()).toEqual(seed);
		expect((await stat(folder)).mode & 0o777).toBe(0o700);
		expect((await stat(join(folder, 'peer-key'))).mode & 0o777).toBe(0o600);
		// Nothing left over from writing.
		expect(await readdir(folder)).toEqual(['peer-key']);
	});

	it('does not replace a damaged key', async () => {
		await openState(folder).peerSeed();
		await writeFile(join(folder, 'peer-key'), 'short');
		await expect(openState(folder).peerSeed()).rejects.toThrow('damaged');
	});

	it('keeps the app and the grants, and forgets them', async () => {
		const state = openState(folder);
		expect(await state.provider()).toBeNull();
		await state.setProvider({ peerId: 'peer', addrs: ['/dns4/relay.example/tcp/443'] });
		expect(await openState(folder).provider()).toEqual({
			peerId: 'peer',
			addrs: ['/dns4/relay.example/tcp/443']
		});
		await state.forgetProvider();
		expect(await state.provider()).toBeNull();

		expect(await state.grants.get('a')).toBeUndefined();
		await state.grants.set('a', { grantId: '1' });
		await state.grants.set('b', { grantId: '2' });
		await state.grants.delete('a');
		expect(await openState(folder).grants.values()).toEqual([{ grantId: '2' }]);
	});

	it('is in the configuration folder unless told otherwise', () => {
		expect(stateFolder({ XDG_CONFIG_HOME: '/x' })).toBe(join('/x', 'le-space-invoice-agent'));
		expect(stateFolder({ INVOICE_AGENT_HOME: '/y', XDG_CONFIG_HOME: '/x' })).toBe('/y');
	});
});
