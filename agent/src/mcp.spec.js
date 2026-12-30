// The protocol an AI application speaks with the tool, and when the door to
// this computer is open. What goes through that door is met by the app's own
// code in app/src/lib/agent/link.spec.js, and in a browser in
// app/e2e/local-agent.spec.js.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseAgentLine } from '@le-space/invoice/agent-link';
import { doorOf, isFree } from './door.js';
import { example } from './example.spec-helpers.js';
import { lineIn, spawnMcp, startMcp } from './mcp.spec-helpers.js';
import { openState } from './state.js';

describe('invoice-agent mcp', () => {
	/** @type {string} */ let folder;
	/** @type {{ stop: () => Promise<unknown> }[]} */ let started = [];
	const start = (options = {}) => {
		const mcp = startMcp({ state: openState(folder), waitMs: 300, ...options });
		started.push(mcp);
		return mcp;
	};

	beforeEach(async () => {
		folder = await mkdtemp(join(tmpdir(), 'invoice-agent-'));
	});
	afterEach(async () => {
		await Promise.all(started.map((mcp) => mcp.stop()));
		started = [];
		await rm(folder, { recursive: true, force: true });
	});

	it('introduces itself, in the version the client asks for if it knows it', async () => {
		const mcp = start();
		const { result } = await mcp.request('initialize', { protocolVersion: '2025-11-25' });
		expect(result).toMatchObject({
			protocolVersion: '2025-11-25',
			capabilities: { tools: {} },
			serverInfo: { name: 'invoice-agent', version: expect.stringMatching(/^\d+\.\d+\.\d+/) }
		});
		const other = await mcp.request('initialize', { protocolVersion: '1999-01-01' });
		expect(other.result.protocolVersion).toBe('2025-06-18');
		mcp.send({ method: 'notifications/initialized' });

		const { tools } = (await mcp.request('tools/list')).result;
		expect(tools.map((/** @type {any} */ t) => t.name)).toEqual([
			'ready_for_invoice',
			'wait_for_invoice',
			'propose_draft',
			'draft_status'
		]);
		for (const tool of tools) expect(tool).not.toHaveProperty('run');
		// Nothing opened, and nothing written, before the agent says it is ready.
		expect(await readdir(folder)).toEqual([]);
	});

	it('answers what it does not know with an error, and goes on', async () => {
		const mcp = start();
		expect((await mcp.request('resources/list')).error.code).toBe(-32601);
		expect((await mcp.request('tools/call', { name: 'issue_invoice' })).error.code).toBe(-32602);
		mcp.stdin.write('not JSON\n\n');
		expect((await mcp.request('ping')).result).toEqual({});
		expect(mcp.written.some((m) => m.id === null && m.error.code === -32700)).toBe(true);
	});

	it('opens the door when the agent is ready, and tells it to say so', async () => {
		const mcp = start();
		const early = await mcp.tool('propose_draft', example());
		expect(early).toEqual({ isError: true, text: expect.stringContaining('ready_for_invoice') });

		const { text, isError } = await mcp.tool('ready_for_invoice');
		expect(isError).toBe(false);
		expect(text).toContain('tell the person');
		const agent = /** @type {any} */ (parseAgentLine(lineIn(text)));
		const door = await doorOf(openState(folder));
		expect(agent).toMatchObject({ port: door.port, certhash: door.certificate.certhash });
		expect(await isFree(door.port)).toBe(false);
		// Asked again, it is the same line: the person may just have copied it.
		expect(lineIn((await mcp.tool('ready_for_invoice')).text)).toBe(lineIn(text));

		// A client that gives up on a call, or asks something else meanwhile.
		const waiting = mcp.tool('wait_for_invoice');
		expect((await mcp.request('ping')).result).toEqual({});
		expect(await waiting).toEqual({
			isError: false,
			text: expect.stringContaining('Not connected')
		});
	}, 30_000);

	it('is found in the same place the next time, and keeps its key to itself', async () => {
		const first = await doorOf(openState(folder));
		expect(await doorOf(openState(folder))).toEqual(first);
		expect((await stat(join(folder, 'door.json'))).mode & 0o777).toBe(0o600);
		// Its certificate ran out: a new one, at the same port.
		const later = await doorOf(openState(folder), new Date(Date.now() + 11 * 365 * 86_400_000));
		expect(later.port).toBe(first.port);
		expect(later.certificate.certhash).not.toBe(first.certificate.certhash);
	});

	// Sessions are programs of their own, and here they have to be: on Linux the
	// UDP port stays taken until the program ends, however long ago the node was
	// stopped. libdatachannel 0.24.6 takes its listener for stopped already
	// (paullouisageneau/libdatachannel#1662 has the fix).
	it('says so when another session waits already, and takes over once that one ended', async () => {
		const first = spawnMcp(folder);
		const second = spawnMcp(folder);
		started.push(first, second);
		expect((await first.tool('ready_for_invoice')).isError).toBe(false);
		const { port } = await doorOf(openState(folder));
		expect(await isFree(port)).toBe(false);
		expect(await second.tool('ready_for_invoice')).toEqual({
			isError: true,
			text: expect.stringContaining('another session')
		});

		expect(await first.stop()).toBe(0);
		expect(await isFree(port)).toBe(true);
		expect((await second.tool('ready_for_invoice')).isError).toBe(false);
	}, 30_000);

	it('names what is wrong with a proposal before it looks for the app', async () => {
		const mcp = start();
		const wrong = { ...example(), customer: { name: 'Beispiel Kunde GmbH', adress: 'Weg 1' } };
		expect(await mcp.tool('propose_draft', wrong)).toEqual({
			isError: true,
			text: expect.stringContaining('customer.adress')
		});
	});
});
