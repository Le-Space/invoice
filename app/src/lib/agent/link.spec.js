// The app and the AI agent on one computer, both as they are: the tool's MCP
// server (agent/src/mcp.js) waits on 127.0.0.1, the app calls it over a real
// WebSocket. WebRTC-Direct, the way Chromium takes, needs a browser: that is
// e2e/local-agent.spec.js.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { agentPlaceOf, encodeAgentLine, parseAgentLine } from '@le-space/invoice/agent-link';
import { example } from '../../../../agent/src/example.spec-helpers.js';
import { lineIn, startMcp } from '../../../../agent/src/mcp.spec-helpers.js';
import { openState } from '../../../../agent/src/state.js';
import { memoryCollection } from '../store/memory-collection.spec-helpers.js';
import { asksBeforeWebSocket, reachAgent } from './link.js';

const seed = new Uint8Array(32).fill(7);

describe('an agent on this computer', () => {
	/** @type {string} */ let folder;
	/** @type {ReturnType<typeof startMcp>} */ let mcp;
	/** @type {any} */ let link;
	/** @type {string} the line it showed first */ let first;
	const store = /** @type {any} */ ({
		invoices: memoryCollection(),
		settings: memoryCollection()
	});
	const start = () => startMcp({ state: openState(folder), label: 'Agent Spec', waitMs: 5000 });

	/**
	 * @param {string} line
	 * @param {{ again?: boolean, seed?: Uint8Array, onEnd?: () => void }} [how] `again`: without the secret
	 */
	const connect = (line, { again = false, ...how } = {}) => {
		const agent = /** @type {any} */ (parseAgentLine(line));
		return reachAgent({
			seed,
			place: /** @type {any} */ (agentPlaceOf(agent)),
			secret: again ? undefined : agent.secret,
			store,
			settings: () => null,
			t: (key) => key,
			...how
		});
	};
	const drafts = async () => (await store.invoices.list()).length;

	beforeAll(async () => {
		folder = await mkdtemp(join(tmpdir(), 'invoice-agent-'));
		mcp = start();
		first = lineIn((await mcp.tool('ready_for_invoice')).text);
	});
	afterAll(async () => {
		await link?.stop();
		await mcp?.stop();
		await rm(folder, { recursive: true, force: true });
	});

	it('is not reached with a line it did not show, or without one', async () => {
		const agent = /** @type {any} */ (parseAgentLine(first));
		const forged = encodeAgentLine({ ...agent, secret: 'A'.repeat(22) });
		await expect(connect(forged)).rejects.toMatchObject({ kind: 'line' });
		await expect(connect(first, { again: true })).rejects.toMatchObject({ kind: 'stranger' });
		expect(await store.settings.list()).toEqual([]);
	});

	it('is paired by its line, for two rights, and proposes a draft', async () => {
		const waiting = mcp.tool('wait_for_invoice');
		link = await connect(first);
		expect(await waiting).toEqual({ isError: false, text: expect.stringContaining('connected') });
		expect(await link.provider.grants()).toMatchObject([
			{ label: 'Agent Spec', scopes: ['invoice:draft:create', 'invoice:document:read'] }
		]);
		// The invitation it was paired with is written nowhere.
		expect(JSON.stringify(await store.settings.list())).not.toContain('ucep/invitation/');

		const sent = await mcp.tool('propose_draft', example());
		expect(sent.isError).toBe(false);
		const [draft] = await store.invoices.list();
		expect(sent.text).toContain(draft.id);
		expect(draft.proposal).toMatchObject({ label: 'Agent Spec' });
		const status = await mcp.tool('draft_status', { documentId: draft.id });
		expect(JSON.parse(status.text)).toMatchObject({ documentId: draft.id, state: 'draft' });
		expect((await mcp.tool('draft_status', { documentId: 'other' })).isError).toBe(true);
	});

	it('takes each line once', async () => {
		const someoneElse = new Uint8Array(32).fill(8);
		await expect(connect(first, { seed: someoneElse })).rejects.toMatchObject({ kind: 'line' });
	});

	it('knows the app again without a line, and makes no second draft', async () => {
		await link.stop();
		expect((await mcp.tool('propose_draft', example())).text).toContain('ready_for_invoice');
		// Another session of the agent, at the same address.
		await mcp.stop();
		mcp = start();
		expect((await mcp.tool('ready_for_invoice')).text).toContain('Only if the app asks');
		const [grant] = await link.provider.grants();
		link = await connect(first, { again: true });
		expect((await mcp.tool('wait_for_invoice')).text).toContain('is connected');
		expect((await mcp.tool('propose_draft', example())).isError).toBe(false);
		expect(await drafts()).toBe(1);

		// Nor with a new line: the pairing there is stays.
		await link.stop();
		link = await connect(lineIn((await mcp.tool('ready_for_invoice')).text));
		expect((await link.provider.grants())[0].grantId).toBe(grant.grantId);
	});

	it('is told when the person ended the pairing, and is paired anew', async () => {
		await link.provider.revoke((await link.provider.grants())[0].grantId);
		const refused = await mcp.tool('draft_status', { documentId: 'any' });
		expect(refused).toEqual({ isError: true, text: expect.stringContaining('ended the pairing') });
		await link.stop();
		const line = lineIn((await mcp.tool('ready_for_invoice')).text);
		await expect(connect(line, { again: true })).rejects.toMatchObject({ kind: 'stranger' });
		link = await connect(line);
		expect(await link.provider.grants()).toHaveLength(1);
	});

	it('is gone when its session ends, and the app notices', async () => {
		const onEnd = vi.fn();
		await link.stop();
		link = await connect(first, { again: true, onEnd });
		await mcp.stop();
		await vi.waitFor(() => expect(onEnd).toHaveBeenCalledOnce(), 5000);
		await expect(connect(first, { again: true })).rejects.toMatchObject({ kind: 'away' });
	});
}, 60_000);

describe('the way to it', () => {
	/** @param {(name: string) => Promise<any>} query */
	const asks = (query) =>
		asksBeforeWebSocket(/** @type {any} */ ({ query: (/** @type {any} */ d) => query(d.name) }));
	const unknown = async () => {
		throw new TypeError('unknown permission');
	};

	it('is WebRTC first only where a WebSocket would make the browser ask', async () => {
		expect(await asks(unknown)).toBe(false);
		expect(await asksBeforeWebSocket(undefined)).toBe(false);
		expect(await asks(async () => ({ state: 'prompt' }))).toBe(true);
		expect(await asks(async () => ({ state: 'granted' }))).toBe(false);
		expect(
			await asks(async (name) =>
				name === 'local-network-access' ? { state: 'denied' } : unknown()
			)
		).toBe(true);
	});
});
