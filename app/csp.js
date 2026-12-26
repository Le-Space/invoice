// Ported from Le-Space/belege (app/csp.js) at a4a37f7 and published here under
// AGPL-3.0-or-later by its author. Changed: no frame (this app embeds no payment
// page), no Trusted Types yet (a step of its own), no allowance for a bridge on
// 127.0.0.1 in `frame-src`.
//
// The page's Content-Security-Policy: what the app may load, run and talk to.
// SvelteKit writes it into every built page as a `<meta http-equiv>`
// (vite.config.js, `kit.csp`) and adds the hash of its own start script – a
// header is not ours to set on an IPFS gateway.
//
// What it does: no script but the app's own files (no inline script, no
// `eval`, nothing from another host), no plugin content, no `<base>` pointing
// elsewhere, no form posted anywhere, no frame. What it does not do: a meta
// policy cannot forbid being framed, and `connect-src` stays wide.

/** @returns {Record<string, string[]>} */
export function cspDirectives() {
	return {
		'default-src': ['none'],
		// WebAssembly is compiled (the cryptography of the dependencies); that is
		// all `wasm-unsafe-eval` allows. No `unsafe-eval`, no `unsafe-inline`.
		'script-src': ['self', 'wasm-unsafe-eval'],
		'style-src': ['self'],
		// `style="…"` attributes, which the components' markup carries. Not
		// stylesheets: those are the app's own files only.
		'style-src-attr': ['unsafe-inline'],
		// QR codes and the PDF preview are data: and blob: URLs.
		'img-src': ['self', 'data:', 'blob:'],
		'font-src': ['self'],
		// Not a list of hosts: the relays are found on Aleph at run time
		// (lib/ucep/net.js) or set with VITE_RELAY_ADDRS, and the backup talks to
		// Aleph's API and gateways (lib/backup.js). So: TLS anywhere, and this
		// machine in the clear (a relay or a fake Aleph in the specs, a paired
		// app's bridge on 127.0.0.1).
		'connect-src': [
			'self',
			'https:',
			'wss:',
			'data:',
			'blob:',
			'http://127.0.0.1:*',
			'ws://127.0.0.1:*',
			'http://localhost:*',
			'ws://localhost:*'
		],
		'worker-src': ['self'],
		'manifest-src': ['self'],
		'media-src': ['self', 'blob:'],
		'frame-src': ['none'],
		'object-src': ['none'],
		'base-uri': ['self'],
		'form-action': ['none']
	};
}
