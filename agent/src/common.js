// What every command needs, apart from app.js and local.js: those load libp2p,
// which takes a second or more. An AI application starts the MCP server with
// every session, also the many that never write an invoice.

/** What the app calls the agent, on the draft and among the paired apps. */
export const DEFAULT_LABEL = 'KI-Agent';

/** The exit code for "not reached": the same command may work later. */
export const NOT_REACHED = 3;

/** Something the person or the agent can act on; `exit` is the exit code. */
export class AgentError extends Error {
	constructor(/** @type {string} */ message, /** @type {number} */ exit = 1) {
		super(message);
		this.name = 'AgentError';
		this.exit = exit;
	}
}
