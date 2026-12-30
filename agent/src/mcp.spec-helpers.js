// An AI application's end of `invoice-agent mcp`, for the specs.
import { PassThrough } from 'node:stream';
import { serveMcp } from './mcp.js';

/** @param {Omit<Parameters<typeof serveMcp>[0], 'stdin' | 'stdout'>} options */
export function startMcp(options) {
	const stdin = new PassThrough();
	/** @type {Map<number, (message: any) => void>} */
	const waiting = new Map();
	/** @type {any[]} everything it wrote */
	const written = [];
	const served = serveMcp({
		...options,
		stdin,
		stdout: {
			write: (text) => {
				// One whole message to a line, or the client could not read it.
				const message = JSON.parse(text);
				written.push(message);
				waiting.get(message.id)?.(message);
			}
		}
	});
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
		},
		async stop() {
			stdin.end();
			await served;
		}
	};
}

/** The line in what `ready_for_invoice` says. @param {string} text */
export const lineIn = (text) => /^invoice-agent:\S+$/m.exec(text)?.[0] ?? '';
