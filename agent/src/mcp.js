// invoice-agent as an MCP server on stdio: an AI application starts it and it
// runs as long as that session, so it can wait for the invoice app to call.
//
// The AI says when it is ready. Nothing listens before it has called
// `ready_for_invoice`; its answer tells the AI to tell the person, who then
// connects in the app. Until the session ends the app can come back.
//
// The protocol is written out here: requests and answers as lines of JSON-RPC,
// four tools, no more (modelcontextprotocol.io, 2025-06-18). The official
// package would bring peer dependencies that also move the app's own.

import { createInterface } from 'node:readline';
import { readFile } from 'node:fs/promises';
import { AgentError, DEFAULT_LABEL } from './common.js';
import { checkProposal } from './proposal.js';

/** What this server speaks; to a client that asks for another it names the first. */
const PROTOCOL_VERSIONS = ['2025-06-18', '2025-11-25', '2025-03-26', '2024-11-05'];

/** Below the minute after which many clients give up on a call. */
const WAIT_MS = 45_000;

const text = (/** @type {string} */ description) => ({ type: 'string', description });
const object = (
	/** @type {Record<string, any>} */ properties,
	/** @type {string[]} */ required = []
) => ({ type: 'object', properties, required, additionalProperties: false });
const money = object(
	{
		value: text('A decimal as text, such as "100.00". Never a number.'),
		currency: text('ISO 4217, such as "EUR".')
	},
	['value', 'currency']
);

/** `create-draft` as an AI sees it; checkProposal has the last word. */
const PROPOSAL = object(
	{
		customer: object(
			{
				name: text('The customer, as on the invoice.'),
				address: text('Street and town, separated by a line feed. Without the country.'),
				country: text('ISO 3166-1 alpha-2, such as "DE".'),
				vatId: text('VAT id, if known.'),
				number: text('The customer number, if there is one.'),
				email: text('E-mail address, if known.')
			},
			['name']
		),
		lines: {
			type: 'array',
			minItems: 1,
			items: object(
				{
					description: text('What was delivered or done.'),
					quantity: text('A decimal as text with at most four places, such as "2.5".'),
					unitPrice: money,
					vatRate: { description: 'The VAT rate in percent, if the person named one.' }
				},
				['description', 'unitPrice']
			)
		},
		prices: text('"net" or "gross": what the unit prices are.'),
		deliveryDate: text('The day of delivery or service, YYYY-MM-DD.'),
		notes: text('A note on the invoice.'),
		reference: object(
			{
				system: text('Who you are, always the same, such as "my-assistant".'),
				id: text('Your own id for this one invoice. The same id gives the same draft back.')
			},
			['system', 'id']
		)
	},
	['customer', 'lines', 'reference']
);

const CARD = '"Verbindungen" → "KI auf diesem Rechner"';

/** @param {{ line: string, paired: boolean }} door */
const ready = ({ line, paired }) =>
	[
		'You are ready: the invoice app on this computer can reach you now. Nothing goes over the internet.',
		'',
		'Before you call anything else, tell the person, in their language, that you are ready and what to do:',
		paired
			? `1. Open the invoice app in a browser on this computer and unlock it.\n2. Under ${CARD}, press "Verbinden".\n3. Only if the app asks for a line, paste this one:`
			: `1. Open the invoice app in a browser on this computer and unlock it.\n2. Under ${CARD}, paste this line and press "Verbinden":`,
		'',
		line,
		'',
		'Show the line whole and unchanged, in a code block. It works once, and only on this computer.',
		'Then call wait_for_invoice.'
	].join('\n');

/** What an error of the app means for the AI. @type {Record<string, string>} */
const REASONS = {
	SCOPE_MISSING: 'The app did not grant this right.',
	RATE_LIMITED: 'The app asks for a pause. Try again in a minute.',
	TOO_LARGE: 'The proposal is too large.'
};
const NOT_CONNECTED =
	'The invoice app is not connected. Call ready_for_invoice, tell the person that you are ready, then call wait_for_invoice.';
const UNPAIRED =
	'The person ended the pairing in the app. Ask whether they want to connect again; if so, call ready_for_invoice, which gives a new line.';

/**
 * Serve until stdin ends.
 *
 * @param {{
 *   state: ReturnType<typeof import('./state.js').openState>,
 *   stdin: NodeJS.ReadableStream,
 *   stdout: { write: (text: string) => any },
 *   label?: string,
 *   waitMs?: number
 * }} options `waitMs` for the specs
 */
export async function serveMcp({ state, stdin, stdout, label, waitMs = WAIT_MS }) {
	/** @type {ReturnType<typeof import('./local.js').openDoor> | null} */
	let door = null;
	/** @type {Map<string | number, AbortController>} */
	const running = new Map();

	const opened = () => {
		door ??= import('./local.js').then(({ openDoor }) =>
			openDoor({ state, label: label || DEFAULT_LABEL })
		);
		// Not kept when it failed: the port may be free the next time.
		door.catch(() => (door = null));
		return door;
	};

	/** @param {string} command @param {any} args */
	async function ask(command, args) {
		const open = await door;
		if (!open || !(await open.connected())) throw new AgentError(NOT_CONNECTED);
		try {
			return await open.call(command, args);
		} catch (error) {
			const { code, message, data, exit } = /** @type {any} */ (error);
			if (code === 'PAIRING_REQUIRED' || code === 'GRANT_EXPIRED') {
				await open.forget();
				throw new AgentError(UNPAIRED);
			}
			if (code === 'INVALID_ARGUMENTS') {
				throw new AgentError(
					`The app refused it: ${data?.field ? `${data.field}: ` : ''}${message}`
				);
			}
			// Not reached: the app was closed or locked in the middle of it.
			if (exit) throw new AgentError(NOT_CONNECTED);
			throw new AgentError(REASONS[code] ?? message);
		}
	}

	const tools = [
		{
			name: 'ready_for_invoice',
			title: 'Get ready for the invoice app',
			description:
				'Start waiting for the invoice app on this computer. The app has to call you, so call this first, as soon as the person wants an invoice draft, and then tell the person that you are ready. Calling it again is harmless.',
			inputSchema: object({}),
			// It opens a port and may make a key.
			annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
			run: async () => {
				const open = await opened();
				if (await open.connected()) {
					return 'The invoice app is already connected. You can propose drafts now.';
				}
				return ready({ line: open.line(), paired: await open.paired() });
			}
		},
		{
			name: 'wait_for_invoice',
			title: 'Wait for the invoice app',
			description:
				'Wait until the person has connected the invoice app, at most about 45 seconds. Call it after you have told them that you are ready.',
			inputSchema: object({}),
			annotations: { readOnlyHint: true, openWorldHint: false },
			run: async (/** @type {any} */ _args, /** @type {AbortSignal} */ signal) => {
				const open = await door;
				if (!open) throw new AgentError(NOT_CONNECTED);
				return (await open.wait(waitMs, signal))
					? 'The invoice app is connected. You can propose drafts now.'
					: 'Not connected yet; you are still ready. Ask the person whether they need help, or call wait_for_invoice again.';
			}
		},
		{
			name: 'propose_draft',
			title: 'Propose an invoice draft',
			description:
				'Send a proposal to the connected invoice app. It becomes a draft marked as proposed by you; it is not an invoice until the person has checked and issued it in the app, and you cannot issue it. Use only what the person told you or confirmed: ask when a name, an address, an amount or a date is missing, and never invent one.',
			inputSchema: PROPOSAL,
			annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
			run: async (/** @type {any} */ args) => {
				const problems = checkProposal(args);
				if (problems.length > 0) {
					throw new AgentError(
						`Nothing was sent. Wrong in the proposal:\n${problems
							.map(({ field, code }) => `- ${field ? `${field}: ` : ''}${code}`)
							.join('\n')}`
					);
				}
				const made = await ask('create-draft', args);
				return made.state === 'draft'
					? `The app has the draft (document id ${made.documentId}). Tell the person to check it there and to issue it themselves.`
					: `The app already has an invoice for this reference (document id ${made.documentId}, ${made.state}). Nothing was made.`;
			}
		},
		{
			name: 'draft_status',
			title: 'See what became of a draft',
			description: 'Ask the connected invoice app what became of a draft you proposed.',
			inputSchema: object({ documentId: text('The document id propose_draft gave.') }, [
				'documentId'
			]),
			annotations: { readOnlyHint: true, openWorldHint: false },
			run: async (/** @type {any} */ { documentId }) =>
				JSON.stringify(await ask('status', { documentId }))
		}
	];

	const send = (/** @type {any} */ message) =>
		void stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);

	/** @type {Record<string, (params: any, signal: AbortSignal) => any>} */
	const methods = {
		initialize: async ({ protocolVersion } = {}) => ({
			protocolVersion: PROTOCOL_VERSIONS.includes(protocolVersion)
				? protocolVersion
				: PROTOCOL_VERSIONS[0],
			capabilities: { tools: {} },
			serverInfo: {
				name: 'invoice-agent',
				version: JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
					.version
			},
			instructions:
				'Proposes invoice drafts to the invoice app the person has open on this computer. Order: ready_for_invoice, tell the person that you are ready, wait_for_invoice, propose_draft. The person issues every invoice themselves.'
		}),
		ping: () => ({}),
		'tools/list': () => ({ tools: tools.map(({ run: _run, ...tool }) => tool) }),
		'tools/call': async ({ name, arguments: args = {} } = {}, signal) => {
			const tool = tools.find((t) => t.name === name);
			if (!tool) throw Object.assign(new Error(`Unknown tool: ${name}`), { rpc: -32602 });
			try {
				return { content: [{ type: 'text', text: await tool.run(args, signal) }] };
			} catch (error) {
				// Told to the AI, which can do something about it.
				return {
					content: [{ type: 'text', text: /** @type {Error} */ (error).message }],
					isError: true
				};
			}
		}
	};

	/** @param {string} lineOfJson */
	async function handle(lineOfJson) {
		let message;
		try {
			message = JSON.parse(lineOfJson);
		} catch {
			return send({ id: null, error: { code: -32700, message: 'Not JSON' } });
		}
		const { id, method, params } = message ?? {};
		if (id === undefined || id === null) {
			if (method === 'notifications/cancelled') running.get(params?.requestId)?.abort();
			return;
		}
		// An answer to something never asked.
		if (typeof method !== 'string') return;
		const does = Object.hasOwn(methods, method) ? methods[method] : null;
		if (!does) {
			return send({ id, error: { code: -32601, message: `Unknown method: ${method}` } });
		}
		const cancelled = new AbortController();
		running.set(id, cancelled);
		try {
			const result = await does(params ?? {}, cancelled.signal);
			if (!cancelled.signal.aborted) send({ id, result });
		} catch (error) {
			const { rpc, message: reason } = /** @type {any} */ (error);
			send({ id, error: { code: rpc ?? -32603, message: reason } });
		} finally {
			running.delete(id);
		}
	}

	// Side by side: a ping is answered while a tool waits for the app.
	for await (const lineOfJson of createInterface({ input: stdin })) {
		if (lineOfJson.trim()) void handle(lineOfJson);
	}
	for (const one of running.values()) one.abort();
	const open = await /** @type {any} */ (door)?.catch(() => null);
	await open?.stop();
}
