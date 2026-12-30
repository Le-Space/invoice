import { describe, expect, it } from 'vitest';
import {
	agentAddrs,
	agentPlaceOf,
	agentProof,
	encodeAgentLine,
	newAgentSecret,
	parseAgentLine,
	readMessage,
	sameProof,
	sendMessage
} from './agent-link.js';

const place = {
	port: 24817,
	certhash: `uEi${'A'.repeat(44)}`,
	peerId: `12D3KooW${'A'.repeat(44)}`
};

describe('the line an agent shows', () => {
	it('comes back as it was written, whatever a chat window did to it', () => {
		const agent = { ...place, secret: newAgentSecret() };
		const line = encodeAgentLine(agent);
		expect(parseAgentLine(line)).toEqual(agent);
		expect(parseAgentLine(`  \`${line.slice(0, 40)}\n${line.slice(40)}\` `)).toEqual(agent);
	});

	it('is refused when it is anything else', () => {
		const line = encodeAgentLine({ ...place, secret: newAgentSecret() });
		for (const text of [
			'',
			null,
			line.slice(0, -1),
			`${line}x`,
			line.replace('24817', '80'),
			line.replace('24817', '99999'),
			line.replace('24817', '10.0.0.1:24817'),
			agentAddrs(place).websocket
		]) {
			expect(parseAgentLine(text)).toBeNull();
		}
	});

	it('leads to this computer only', () => {
		for (const addr of Object.values(agentAddrs(place))) {
			expect(addr).toMatch(/^\/ip4\/127\.0\.0\.1\//);
			expect(addr.endsWith(`/p2p/${place.peerId}`)).toBe(true);
		}
	});

	it('is kept without its secret', () => {
		expect(agentPlaceOf({ ...place, secret: 'x', more: 1 })).toEqual(place);
		for (const value of [null, 'text', {}, { ...place, port: '1/../..' }]) {
			expect(agentPlaceOf(value)).toBeNull();
		}
	});
});

describe('the proof', () => {
	const peers = { agent: 'agent', app: 'app' };

	it('holds for this secret and these two peers only', () => {
		const secret = newAgentSecret();
		const proof = agentProof(secret, peers);
		expect(sameProof(agentProof(secret, peers), proof)).toBe(true);
		expect(sameProof(agentProof(newAgentSecret(), peers), proof)).toBe(false);
		expect(sameProof(agentProof(secret, { ...peers, app: 'a web page' }), proof)).toBe(false);
		expect(sameProof(agentProof(secret, { agent: 'app', app: 'agent' }), proof)).toBe(false);
		for (const other of [undefined, null, '', proof.slice(1)]) {
			expect(sameProof(other, proof)).toBe(false);
		}
	});
});

describe('a message', () => {
	const chunks = async function* (/** @type {Uint8Array[]} */ ...all) {
		yield* all;
	};

	it('is read whole, in whatever pieces it comes', async () => {
		/** @type {Uint8Array[]} */
		const sent = [];
		sendMessage({ send: (data) => sent.push(data) }, { invitation: 'für dich' });
		const bytes = sent[0];
		const pieces = Array.from(bytes, (_, i) => bytes.slice(i, i + 1));
		expect(await readMessage(chunks(...pieces))).toEqual({ invitation: 'für dich' });
	});

	it('is refused when it is cut off, too long or not JSON', async () => {
		const text = (/** @type {string} */ value) => new TextEncoder().encode(value);
		await expect(readMessage(chunks(text('{"a":1}')))).rejects.toThrow('ended');
		await expect(readMessage(chunks(text('x'.repeat(9000))))).rejects.toThrow('too long');
		await expect(readMessage(chunks(text('no\n')))).rejects.toThrow();
	});
});
