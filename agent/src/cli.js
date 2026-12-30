// invoice-agent: the commands. Results go to stdout as one line of JSON, for
// the agent; everything a person reads goes to stderr.

import { readFile } from 'node:fs/promises';
import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';
import { AgentError, DEFAULT_LABEL } from './common.js';
import { serveMcp } from './mcp.js';
import { checkProposal } from './proposal.js';
import { openState, stateFolder } from './state.js';

// Loaded when a command goes to the app (common.js says why).
/** @type {typeof import('./app.js').withApp} */
const withApp = async (options, work) => (await import('./app.js')).withApp(options, work);

export const USAGE = `invoice-agent – propose invoice drafts to the invoice app

  invoice-agent pair [--label NAME]   pair with the app; asks for its invitation
  invoice-agent check [FILE]          check a proposal, without any network
  invoice-agent draft [FILE]          send a proposal; it becomes a draft
  invoice-agent status DOCUMENT_ID    what became of a draft
  invoice-agent unpair                end the pairing
  invoice-agent mcp [--label NAME]    serve an AI as an MCP server (stdio); it waits
                                      for the app on this computer, without a relay

FILE is JSON; without it, the proposal is read from stdin. The app must be open
and unlocked, except for "check". The tool proposes: a person checks the draft
in the app and issues it there.

Exit codes: 0 done · 1 refused · 2 wrong usage · 3 app not reached, try again
`;

/** What UCEP's error codes mean here. @type {Record<string, string>} */
export const REASONS = {
	PAIRING_REQUIRED: 'The app does not know this tool (any more). Pair again: invoice-agent pair',
	GRANT_EXPIRED: 'The pairing has expired. Pair again: invoice-agent pair',
	SCOPE_MISSING: 'The app did not grant this. Pair again and leave the right ticked.',
	PAIRING_DENIED: 'The pairing was declined in the app.',
	PAIRING_UNKNOWN: 'Nobody confirmed the pairing in time. Make a new invitation and try again.',
	PAIRING_PROOF_INVALID: 'The invitation did not fit. Make a new one in the app.',
	INVITATION_EXPIRED: 'The invitation has expired. Make a new one in the app.',
	INVITATION_USED: 'The invitation was used before. Make a new one in the app.',
	INVITATION_UNKNOWN: 'The app does not know this invitation. Make a new one there.',
	UNKNOWN_EXTENSION: 'The app was reached, but takes no proposals now. Is it unlocked?',
	RATE_LIMITED: 'The app asks for a pause. Try again in a minute.',
	TOO_LARGE: 'The proposal is too large for a connection through a relay (64 KiB).'
};

/** @param {AsyncIterable<any>} stream */
async function all(stream) {
	const chunks = [];
	for await (const chunk of stream) chunks.push(Buffer.from(chunk));
	return Buffer.concat(chunks).toString('utf8');
}

/**
 * @param {string[]} argv
 * @param {{
 *   env?: NodeJS.ProcessEnv,
 *   stdin?: NodeJS.ReadableStream & { isTTY?: boolean },
 *   stdout?: { write: (text: string) => any },
 *   stderr?: { write: (text: string) => any }
 * }} [io]
 * @returns {Promise<number>} the exit code
 */
export async function run(
	argv,
	{
		env = process.env,
		stdin = process.stdin,
		stdout = process.stdout,
		stderr = process.stderr
	} = {}
) {
	const say = (/** @type {string} */ text) => void stderr.write(`${text}\n`);
	const answer = (/** @type {any} */ value) => void stdout.write(`${JSON.stringify(value)}\n`);
	const usage = (/** @type {string} */ text) => {
		say(`${text}\n\n${USAGE}`);
		return 2;
	};

	let parsed;
	try {
		parsed = parseArgs({
			args: argv,
			allowPositionals: true,
			options: { label: { type: 'string' }, help: { type: 'boolean', short: 'h' } }
		});
	} catch (error) {
		return usage(/** @type {Error} */ (error).message);
	}
	const [command, operand, ...more] = parsed.positionals;
	if (parsed.values.help) {
		stdout.write(USAGE);
		return 0;
	}
	if (!command) return usage('Which command?');
	if (more.length > 0) return usage(`Too much: ${more.join(' ')}`);

	const state = openState(stateFolder(env));

	/** The proposal, or null after its problems were told. */
	async function proposal() {
		if (!operand && stdin.isTTY) say('Paste the proposal (JSON), then press Ctrl-D.');
		const text = operand && operand !== '-' ? await readFile(operand, 'utf8') : await all(stdin);
		let value;
		try {
			value = JSON.parse(text);
		} catch {
			throw new AgentError('The proposal is not JSON.');
		}
		const problems = checkProposal(value);
		if (problems.length === 0) return value;
		answer({ problems });
		say('The proposal was not sent:');
		for (const { field, code } of problems) say(`- ${field ? `${field}: ` : ''}${code}`);
		return null;
	}

	try {
		switch (command) {
			case 'pair': {
				// Never as an argument: it carries a secret, and arguments are in
				// the shell's history and in every process list.
				if (operand) return usage('The invitation is asked for, not given as an argument.');
				const terminal = createInterface({ input: stdin, output: undefined });
				say('In the invoice app: "Verbindungen", make an invitation, copy it, paste it here:');
				const { value: invitation = '' } = await terminal[Symbol.asyncIterator]().next();
				terminal.close();
				const { pair } = await import('./app.js');
				const grant = await pair({
					state,
					invitation: String(invitation).trim(),
					label: parsed.values.label?.trim() || DEFAULT_LABEL,
					onCode: (code) => say(`Type these six digits into the app: ${code}`)
				});
				say('Paired.');
				answer({ paired: true, scopes: grant.scopes });
				return 0;
			}
			case 'check': {
				if (!(await proposal())) return 1;
				say('The app will take this proposal.');
				answer({ problems: [] });
				return 0;
			}
			case 'draft': {
				const args = await proposal();
				if (!args) return 1;
				const made = await withApp({ state, env }, (app) => app.call('create-draft', args));
				answer(made);
				say(
					made.state === 'draft'
						? 'The app has the draft. A person checks it there and issues it.'
						: `The app already has an invoice for this reference: ${made.state}. Nothing was made.`
				);
				return 0;
			}
			case 'status': {
				if (!operand) return usage('Which document?');
				answer(await withApp({ state, env }, (app) => app.call('status', { documentId: operand })));
				return 0;
			}
			case 'unpair': {
				if (operand) return usage(`Too much: ${operand}`);
				await withApp({ state, env }, (app) => app.unpair());
				await state.forgetProvider();
				answer({ paired: false });
				return 0;
			}
			case 'mcp': {
				if (operand) return usage(`Too much: ${operand}`);
				await serveMcp({ state, stdin, stdout, label: parsed.values.label?.trim() });
				return 0;
			}
			default:
				return usage(`Unknown command: ${command}`);
		}
	} catch (error) {
		const { code, message, exit, data } = /** @type {any} */ (error);
		say(REASONS[code] ?? message);
		if (code === 'INVALID_ARGUMENTS' && data?.field) {
			answer({ problems: [{ field: data.field, code: message }] });
		}
		return exit ?? 1;
	}
}
