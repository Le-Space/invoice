// An AI application's end of `invoice-agent mcp`, for the specs.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { PassThrough } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { serveMcp } from './mcp.js';

const TOOL = fileURLToPath(new URL('../bin/invoice-agent.js', import.meta.url));

/**
 * The client's side of the pipe: requests go into `stdin`, `read` takes each
 * line the server wrote.
 *
 * @param {import('node:stream').Writable} stdin
 */
function client(stdin) {
	/** @type {Map<number, (message: any) => void>} */
	const waiting = new Map();
	/** @type {any[]} everything it wrote */
	const written = [];
	const read = (/** @type {string} */ text) => {
		// One whole message to a line, or the client could not read it.
		const message = JSON.parse(text);
		written.push(message);
		waiting.get(message.id)?.(message);
	};
	let last = 0;
	const send = (/** @type {any} */ message) =>
		stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
	const request = (/** @type {string} */ method, /** @type {any} */ params, id = ++last) =>
		new Promise((resolve) => {
			waiting.set(id, resolve);
			send({ id, method, params });
		});
	return {
		stdin,
		read,
		written,
		send,
		/** @type {(method: string, params?: any, id?: number) => Promise<any>} */
		request,
		/** @param {string} name @param {any} [args] @returns {Promise<{ text: string, isError: boolean }>} */
		async tool(name, args) {
			const { result } = /** @type {any} */ (
				await request('tools/call', { name, arguments: args })
			);
			return { text: result.content[0].text, isError: result.isError === true };
		}
	};
}

/** @param {Omit<Parameters<typeof serveMcp>[0], 'stdin' | 'stdout'>} options */
export function startMcp(options) {
	const mcp = client(new PassThrough());
	const served = serveMcp({
		...options,
		stdin: /** @type {PassThrough} */ (mcp.stdin),
		stdout: { write: mcp.read }
	});
	return {
		...mcp,
		async stop() {
			mcp.stdin.end();
			await served;
		}
	};
}

/**
 * The tool as an AI application starts it: a program of its own.
 *
 * @param {string} folder what it keeps
 * @param {string[]} [args]
 */
export function spawnMcp(folder, args = []) {
	const child = spawn(process.execPath, [TOOL, 'mcp', ...args], {
		env: { ...process.env, INVOICE_AGENT_HOME: folder },
		stdio: ['pipe', 'pipe', 'inherit']
	});
	const ended = once(child, 'exit');
	const mcp = client(child.stdin);
	createInterface({ input: child.stdout }).on('line', mcp.read);
	return {
		...mcp,
		/** @returns {Promise<number>} its exit code */
		async stop() {
			child.stdin.end();
			return (await ended)[0];
		}
	};
}

/** The line in what `ready_for_invoice` says. @param {string} text */
export const lineIn = (text) => /^invoice-agent:\S+$/m.exec(text)?.[0] ?? '';
