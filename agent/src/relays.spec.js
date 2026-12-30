import { describe, expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';
import { ALEPH_RELAY_SCOPE, TRUSTED_RELAY_OWNERS, currentRelays } from './relays.js';

describe('relays', () => {
	it('trusts the relays the app trusts, no more and no fewer', async () => {
		const app = await readFile(new URL('../../app/src/lib/ucep/net.js', import.meta.url), 'utf8');
		const block = (/** @type {string} */ name) =>
			app.slice(app.indexOf(`export const ${name}`)).split(');')[0];
		expect(block('TRUSTED_RELAY_OWNERS').match(/0x[0-9a-fA-F]{40}/g)).toEqual(TRUSTED_RELAY_OWNERS);
		for (const [key, value] of Object.entries(ALEPH_RELAY_SCOPE)) {
			expect(block('ALEPH_RELAY_SCOPE')).toContain(`${key}: '${value}'`);
		}
	});

	it('takes the configured ones without asking anybody', async () => {
		expect(await currentRelays({ INVOICE_AGENT_RELAYS: ' /a , /b,' })).toEqual(['/a', '/b']);
	});
});
