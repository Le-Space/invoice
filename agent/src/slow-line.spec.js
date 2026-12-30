// A line on which every packet takes its time, as over a VPN: the app is there,
// and must not count as closed. With libp2p's own time limits it does.
import { afterAll, beforeAll, expect, it } from 'vitest';
import { connect, createServer } from 'node:net';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { memoryStore } from '@le-space/ucep';
import { pair, withApp } from './app.js';
import { openState } from './state.js';
import { relayAddr, scopes, startApp, startRelay } from './relay.spec-helpers.js';

/** From 550 on, libp2p's own time limits give up; at 400 they do not yet. */
const ONE_WAY_MS = 700;

/** Passes everything on to `port`, later. @param {number} port */
function slowLine(port) {
	const server = createServer((near) => {
		const far = connect(port, '127.0.0.1');
		for (const [from, to] of [
			[near, far],
			[far, near]
		]) {
			from.on('data', (chunk) => setTimeout(() => to.write(chunk), ONE_WAY_MS));
			from.on('close', () => to.destroy());
			from.on('error', () => to.destroy());
		}
	});
	return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

/** @type {any} */ let relay;
/** @type {any} */ let app;
/** @type {any} */ let line;
/** @type {string} */ let folder;
beforeAll(async () => {
	folder = await mkdtemp(join(tmpdir(), 'invoice-agent-'));
	relay = await startRelay();
	app = await startApp(relayAddr(relay), { grants: memoryStore(), drafts: [] });
	line = await slowLine(Number(/\/tcp\/(\d+)\//.exec(relayAddr(relay))?.[1]));
});
afterAll(async () => {
	line?.close();
	await Promise.all([app?.stop(), relay?.stop()]);
	await rm(folder, { recursive: true, force: true });
});

it('reaches the app over a slow line', async () => {
	const state = openState(folder);
	app.provider.events.addEventListener('pairing:pending', (/** @type {any} */ { detail }) =>
		app.provider.approve(detail.id, { code: detail.sas })
	);
	await pair({ state, invitation: await app.invite(scopes), label: 'Agent', onCode: () => {} });
	const { peerId, addrs } = /** @type {any} */ (await state.provider());
	const slow = addrs[0].replace(/\/tcp\/\d+\//, `/tcp/${line.address().port}/`);
	await state.setProvider({ peerId, addrs: [slow] });

	const status = await withApp({ state, env: { INVOICE_AGENT_RELAYS: '/none' } }, (it) =>
		it.call('status', { documentId: 'DOC1' })
	);
	expect(status).toEqual({ documentId: 'DOC1', state: 'draft' });
}, 60_000);
