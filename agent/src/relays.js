// Where the app is when it is no longer where the invitation said: the relays
// Le Space runs now. A relay deployed again has another name and another peer
// id; the app finds it on Aleph, and so does this tool, by the same rule.

import { discoverAlephBootstrapMultiaddrs } from '@le-space/aleph-bootstrap';

/**
 * As in the app (app/src/lib/ucep/net.js), which says why; relays.spec.js
 * fails when the two differ. Not imported from there: that module brings the
 * app's whole node along, WebRTC included.
 */
export const ALEPH_RELAY_SCOPE = Object.freeze({
	profile: 'orbitdb-relay',
	registrationId: 'relay:orbitdb-relay:orbitdb-relay'
});
export const TRUSTED_RELAY_OWNERS = Object.freeze([
	'0x28129bdDa64310221480d4eF903446b0cdFD4BEb',
	'0x2bd014B41FEa490320187b5FAdf413dab88f7628'
]);

/**
 * @param {NodeJS.ProcessEnv} env `INVOICE_AGENT_RELAYS`, comma-separated, instead of asking Aleph
 * @returns {Promise<string[]>}
 */
export async function currentRelays(env) {
	const configured = (env.INVOICE_AGENT_RELAYS ?? '')
		.split(',')
		.map((addr) => addr.trim())
		.filter(Boolean);
	if (configured.length > 0) return configured;
	return discoverAlephBootstrapMultiaddrs({
		...ALEPH_RELAY_SCOPE,
		trustedOwnerAddresses: TRUSTED_RELAY_OWNERS,
		browserDialableOnly: true
	}).catch(() => []);
}
