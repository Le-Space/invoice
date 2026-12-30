// The commands, against a UCEP provider in Node behind a real circuit relay.
// The invoice app itself, in a browser, is met by app/e2e/agent.spec.js.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { memoryStore } from '@le-space/ucep';
import { run } from './cli.js';
import { example } from './example.spec-helpers.js';
import { relayAddr as addr, scopes, startApp, startRelay } from './relay.spec-helpers.js';

/** What outlives a move of the app to another relay. */
const books = { grants: memoryStore(), drafts: /** @type {any[]} */ ([]) };
const { drafts } = books;

describe('invoice-agent', () => {
	/** @type {any} */ let first;
	/** @type {any} */ let second;
	/** @type {any} */ let app;
	/** @type {string} */ let folder;
	/** @type {string} */ let home;

	/**
	 * @param {string[]} argv
	 * @param {{ stdin?: string, relays?: string, onStderr?: (text: string) => void }} [options]
	 */
	async function agent(argv, { stdin = '', relays, onStderr } = {}) {
		let out = '';
		let err = '';
		const code = await run(argv, {
			env: { INVOICE_AGENT_HOME: home, INVOICE_AGENT_RELAYS: relays ?? addr(first) },
			stdin: /** @type {any} */ (Readable.from([Buffer.from(stdin)])),
			stdout: { write: (text) => (out += text) },
			stderr: {
				write: (text) => {
					err += text;
					onStderr?.(text);
				}
			}
		});
		return { code, out: out ? JSON.parse(out) : null, err };
	}

	/** The person at the app types the digits the tool shows. @param {string} uri */
	async function pairUp(uri) {
		/** @type {any} */
		let pending;
		const seen = (/** @type {any} */ { detail }) => (pending = detail);
		app.provider.events.addEventListener('pairing:pending', seen);
		const result = await agent(['pair', '--label', 'Agent Spec'], {
			stdin: `${uri}\n`,
			onStderr: (text) => {
				const code = /app: (\d{6})/.exec(text)?.[1];
				if (code) void app.provider.approve(pending.id, { code });
			}
		});
		app.provider.events.removeEventListener('pairing:pending', seen);
		return result;
	}

	beforeAll(async () => {
		folder = await mkdtemp(join(tmpdir(), 'invoice-agent-'));
		home = join(folder, 'home');
		[first, second] = await Promise.all([startRelay(), startRelay()]);
		app = await startApp(addr(first), books);
	});
	afterAll(async () => {
		await Promise.all([app?.stop(), first?.stop(), second?.stop()]);
		await rm(folder, { recursive: true, force: true });
	});

	it('checks a proposal without a network, from stdin or a file', async () => {
		const file = join(folder, 'proposal.json');
		await writeFile(file, JSON.stringify(example()));
		expect(await agent(['check', file])).toMatchObject({ code: 0, out: { problems: [] } });
		const wrong = JSON.stringify({ ...example(), lines: [] });
		expect(await agent(['check'], { stdin: wrong })).toMatchObject({
			code: 1,
			out: { problems: [{ field: 'lines' }] }
		});
		expect(await agent(['check'], { stdin: '{' })).toMatchObject({ code: 1, out: null });
		// None of it made a key or a folder.
		expect(await readdir(folder)).toEqual(['proposal.json']);
	});

	it('says what is wrong with a call', async () => {
		expect((await agent([])).code).toBe(2);
		expect((await agent(['send'])).code).toBe(2);
		expect((await agent(['draft', '--force'])).code).toBe(2);
		// An invitation in the arguments would stay in the shell's history.
		expect((await agent(['pair', 'web+ucep:pair?v=1'])).code).toBe(2);
		expect(await agent(['draft'], { stdin: JSON.stringify(example()) })).toMatchObject({
			code: 1,
			err: expect.stringContaining('Not paired yet')
		});
	});

	it('refuses an invitation it cannot use, without repeating it', async () => {
		const broken = await agent(['pair'], { stdin: 'web+ucep:pair?s=SECRET\n' });
		expect(broken.code).toBe(1);
		expect(broken.err).not.toContain('SECRET');
		const readOnly = await agent(['pair'], { stdin: `${await app.invite([scopes[1]])}\n` });
		expect(readOnly).toMatchObject({ code: 1, err: expect.stringContaining('propose drafts') });
	});

	it('pairs for two rights only, whatever is offered, and proposes a draft', async () => {
		const uri = await app.invite(scopes);
		expect(await pairUp(uri)).toMatchObject({
			code: 0,
			out: { paired: true, scopes: scopes.slice(0, 2) }
		});
		const [grant] = await app.provider.grants();
		expect(grant).toMatchObject({ label: 'Agent Spec', scopes: scopes.slice(0, 2) });

		const sent = await agent(['draft'], { stdin: JSON.stringify(example()) });
		expect(sent).toMatchObject({ code: 0, out: { documentId: 'DOC1', state: 'draft' } });
		expect(drafts).toEqual([{ args: example(), label: 'Agent Spec' }]);
		expect(await agent(['status', 'DOC1'])).toMatchObject({
			code: 0,
			out: { documentId: 'DOC1', state: 'draft' }
		});

		// On this computer: nothing of the invoice, and not the invitation's secret.
		const secret = /** @type {RegExpExecArray} */ (/&s=([^&]+)/.exec(uri))[1];
		for (const name of await readdir(home)) {
			const text = await readFile(join(home, name), 'utf8');
			for (const word of ['Beispiel', 'Beratung', secret]) expect(text).not.toContain(word);
		}
	});

	it('sends nothing that the app would refuse', async () => {
		const before = drafts.length;
		const wrong = { ...example(), customer: { name: 'Beispiel Kunde GmbH', adress: 'Weg 1' } };
		expect(await agent(['draft'], { stdin: JSON.stringify(wrong) })).toMatchObject({
			code: 1,
			out: { problems: [{ field: 'customer.adress' }] }
		});
		expect(drafts).toHaveLength(before);
	});

	it('says so when the app is closed, and finds it on another relay', async () => {
		const uri = await app.invite(scopes);
		await app.stop();
		expect(await agent(['pair'], { stdin: `${uri}\n` })).toMatchObject({ code: 3, out: null });
		const proposal = JSON.stringify(example());
		expect(await agent(['draft'], { stdin: proposal })).toMatchObject({ code: 3, out: null });

		app = await startApp(addr(second), books);
		const moved = await agent(['draft'], { stdin: proposal, relays: addr(second) });
		expect(moved).toMatchObject({ code: 0, out: { state: 'draft' } });
		// Remembered: the next call needs no look at the list of relays.
		expect(await agent(['status', 'DOC1'], { relays: addr(first) })).toMatchObject({ code: 0 });
	}, 60_000);

	it('ends the pairing, from here or from the app', async () => {
		await app.provider.revoke((await app.provider.grants())[0].grantId);
		expect(await agent(['status', 'DOC1'])).toMatchObject({
			code: 1,
			err: expect.stringContaining('Pair again')
		});
		expect((await pairUp(await app.invite(scopes))).code).toBe(0);
		expect(await agent(['unpair'])).toMatchObject({ code: 0, out: { paired: false } });
		expect((await app.provider.grants()).filter((/** @type {any} */ g) => !g.revoked)).toEqual([]);
		expect((await agent(['status', 'DOC1'])).err).toContain('Not paired yet');
	});
});
