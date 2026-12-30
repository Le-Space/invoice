// The app switch in the header (src/lib/apps/): which apps this one is
// connected to, and which would fit. Before anything is paired it shows the
// two that fit and starts no network; an app that asks shows at the switch on
// every page, is paired by the six digits it shows, typed here, is found
// through the relay while it is open and said to be away once it is closed,
// and is disconnected from the same place. All of it within the page's
// Content-Security-Policy. The other app runs in Node, as in ucep.spec.js.
import { test, expect } from '@playwright/test';
import { createLibp2p } from 'libp2p';
import { noise } from '@chainsafe/libp2p-noise';
import { yamux } from '@chainsafe/libp2p-yamux';
import { identify, identifyPush } from '@libp2p/identify';
import { webSockets } from '@libp2p/websockets';
import { circuitRelayTransport } from '@libp2p/circuit-relay-v2';
import { peerIdFromString } from '@libp2p/peer-id';
import { UcepError, createConsumer } from '@le-space/ucep';
import { addVirtualAuthenticator } from './webauthn.js';
import { RELAY_PORT, relayAddr } from './relay.js';

/**
 * What the browser refuses under the page's policy, from the first script on.
 *
 * @param {import('@playwright/test').Page} page
 */
async function noteRefused(page) {
	/** @type {string[]} */
	const refused = [];
	await page.exposeFunction('noteViolation', (/** @type {string} */ v) => refused.push(v));
	await page.addInitScript(() => {
		document.addEventListener('securitypolicyviolation', (e) =>
			/** @type {any} */ (window).noteViolation(`${e.effectiveDirective} ${e.blockedURI}`)
		);
	});
	// cbor-x tries `Function('')` once at load (csp.spec.js); nothing else may be refused.
	return () => refused.filter((v) => v !== 'script-src eval');
}

/**
 * What moves in the switch from now on: its transitions and its animations.
 * Asking empties the list.
 *
 * @param {import('@playwright/test').Page} page
 */
async function noteMotion(page) {
	await page.getByTestId('apps').evaluate((element) => {
		const root = /** @type {ShadowRoot} */ (element.shadowRoot);
		/** @type {string[]} */
		const moved = /** @type {any} */ (window.__appsMoved = []);
		root.addEventListener('transitionrun', (event) =>
			moved.push(`${/** @type {Element} */ (event.target).className}: ${event.propertyName}`)
		);
		const animate = Element.prototype.animate;
		Element.prototype.animate = function (...args) {
			if (root.contains(this)) moved.push(`${this.className}: animation`);
			return animate.apply(this, args);
		};
	});
	return () => page.evaluate(() => /** @type {any} */ (window).__appsMoved.splice(0).map(String));
}

/**
 * A node as an app in a browser runs it: with a reservation at the relay, so
 * that it can be called there as long as it is open.
 *
 * @param {string} relay
 */
async function startAppNode(relay) {
	const node = await createLibp2p({
		addresses: { listen: [`${relay}/p2p-circuit`] },
		transports: [webSockets(), circuitRelayTransport()],
		connectionEncrypters: [noise()],
		streamMuxers: [yamux()],
		connectionGater: { denyDialMultiaddr: () => false },
		services: { identify: identify(), identifyPush: identifyPush() }
	});
	await expect
		.poll(() => node.getMultiaddrs().some((addr) => String(addr).includes('/p2p-circuit/')))
		.toBe(true);
	return node;
}

/** @param {import('@playwright/test').Page} page */
async function openBooks(page) {
	await addVirtualAuthenticator(page);
	await page.goto('/');
	// The switch belongs to the open books: nothing of it before the passkey.
	await expect(page.getByTestId('passkey-onboarding')).toBeVisible();
	await expect(page.getByTestId('apps-switch')).toHaveCount(0);
	await page.getByRole('button', { name: 'Passkey anlegen' }).click();
	await expect(page.getByTestId('own-did')).toBeVisible();
}

test('shows the apps that fit before anything is paired, and starts no network', async ({
	page
}) => {
	const refused = await noteRefused(page);
	/** @type {string[]} */
	const sockets = [];
	page.on('websocket', (socket) => sockets.push(socket.url()));
	const online = () =>
		page.evaluate(() => /** @type {any} */ (window).__invoiceE2E.ucepPeerId() !== null);
	await openBooks(page);

	const button = page.getByTestId('apps-switch');
	const panel = page.getByTestId('apps-panel');
	const rows = page.getByTestId('apps-row');
	await expect(button).toHaveAccessibleName('Apps');
	await expect(button).toHaveAttribute('data-network', 'off');
	await expect(button).toHaveAttribute('aria-expanded', 'false');
	await expect(panel).toBeHidden();
	// Nothing is paired: no app beside the switch, and the closed panel holds nothing.
	await expect(page.getByTestId('apps-docked')).toHaveCount(0);
	await expect(rows).toHaveCount(0);

	await button.click();
	await expect(panel).toBeVisible();
	await expect(button).toHaveAttribute('aria-expanded', 'true');
	await expect(page.getByTestId('apps-network')).toContainText('Diese App ist nicht im Netz.');
	await expect(rows).toHaveCount(2);
	await expect(rows.nth(0)).toHaveAttribute('data-app', 'contacts');
	await expect(rows.nth(0)).toHaveAttribute('data-state', 'possible');
	await expect(rows.nth(0)).toContainText('Kontakte');
	await expect(rows.nth(0)).toContainText('nicht verbunden');
	await expect(rows.nth(1)).toHaveAttribute('data-app', 'belege');
	await expect(rows.nth(1)).toHaveAttribute('data-state', 'possible');

	// Escape shuts it, and the keyboard is back at the switch.
	await page.keyboard.press('Escape');
	await expect(panel).toBeHidden();
	await expect(button).toBeFocused();
	await expect(rows).toHaveCount(0);
	// So does a click beside it.
	await button.click();
	await expect(panel).toBeVisible();
	await page.getByTestId('app-name').click();
	await expect(panel).toBeHidden();

	// What an app could do, and where to open it: its own page, in a new tab.
	await button.click();
	await rows.nth(0).click();
	const detail = page.getByTestId('apps-detail');
	await expect(detail).toHaveAttribute('data-app', 'contacts');
	await expect(detail).toHaveAttribute('data-state', 'possible');
	await expect(page.getByTestId('apps-can')).toContainText('Verbunden darf Rechnungen dort');
	await expect(page.getByTestId('apps-can').locator('li')).toHaveText([
		'Karten suchen',
		'Ausgewählte Karte lesen',
		'Neue Karten anlegen',
		'Formular-Links erstellen'
	]);
	const open = page.getByTestId('apps-open');
	await expect(open).toHaveText('Kontakte öffnen');
	await expect(open).toHaveAttribute('href', 'https://kontakte.le-space.de/');
	await expect(open).toHaveAttribute('target', '_blank');
	await expect(open).toHaveAttribute('rel', 'noopener noreferrer');
	await expect(page.getByTestId('apps-disconnect')).toHaveCount(0);
	await page.getByTestId('apps-back').click();
	await expect(rows).toHaveCount(2);

	// "Verbinden" leads to where the address book is paired, and gets out of the way.
	await rows.nth(0).click();
	await page.getByTestId('apps-connect').click();
	await expect(page).toHaveURL(/\/verbindungen#adressbuch$/);
	await expect(panel).toBeHidden();
	await expect(page.getByTestId('contacts-connection')).toBeInViewport();
	// And for Belege to where an invitation is made.
	await button.click();
	await rows.nth(1).click();
	await expect(page.getByTestId('apps-can')).toContainText('Verbunden darf Belege hier');
	await page.getByTestId('apps-connect').click();
	await expect(page).toHaveURL(/\/verbindungen#einladung$/);
	await expect(page.getByTestId('create-invitation')).toBeInViewport();

	// On a phone the panel stays inside the window, and nothing pushes the page wide.
	await page.setViewportSize({ width: 390, height: 844 });
	await button.click();
	await expect(panel).toBeVisible();
	const box = /** @type {{ x: number, y: number, width: number, height: number }} */ (
		await panel.boundingBox()
	);
	expect(box.x).toBeGreaterThanOrEqual(0);
	expect(box.x + box.width).toBeLessThanOrEqual(390);
	expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
		true
	);
	await expect(page.getByTestId('lock')).toBeInViewport();
	await page.keyboard.press('Escape');

	// Looking is not connecting: the app never went online, and asked no relay.
	await expect(button).toHaveAttribute('data-network', 'off');
	expect(await online()).toBe(false);
	await expect(page.getByTestId('ucep-start')).toBeVisible();
	expect(sockets.filter((url) => url.includes(`:${RELAY_PORT}`))).toEqual([]);
	expect(refused()).toEqual([]);
});

test('an app that asks is declined or paired at the switch, found while it is open, and disconnected there', async ({
	page
}) => {
	const relay = await relayAddr();
	const refused = await noteRefused(page);
	/** @type {any[]} */
	const nodes = [];
	try {
		await openBooks(page);
		const button = page.getByTestId('apps-switch');
		const panel = page.getByTestId('apps-panel');
		const detail = page.getByTestId('apps-detail');
		const docked = page.getByTestId('apps-docked');
		const count = page.getByTestId('apps-count');
		const belegeRow = page.locator('[data-testid="apps-row"][data-app="belege"]');

		await page.getByRole('link', { name: 'Verbindungen' }).click();
		await page.getByTestId('ucep-start').click();
		await expect(page.getByTestId('ucep-online')).toHaveAttribute('data-online', 'true');
		await expect(button).toHaveAttribute('data-network', 'on');
		const self = /** @type {string} */ (
			await page.getByTestId('ucep-peer-id').getAttribute('data-peer-id')
		);

		const node = await startAppNode(relay);
		nodes.push(node);
		const belege = createConsumer({ libp2p: node, label: 'Belege' });
		await belege.start();

		/** A fresh invitation, used by the app at once. */
		const ask = async () => {
			await page.getByRole('link', { name: 'Verbindungen' }).click();
			await page.getByTestId('create-invitation').click();
			const uri = await page.getByTestId('invitation-uri').inputValue();
			const asking = { code: '', done: /** @type {Promise<any>} */ (Promise.resolve()) };
			asking.done = belege.pairWithInvitation(uri, {
				onCode: (/** @type {string} */ code) => (asking.code = code)
			});
			// a refusal is looked at where the spec expects it
			asking.done.catch(() => {});
			await expect.poll(() => asking.code).toMatch(/^\d{6}$/);
			return asking;
		};

		// ——— Declined ———
		const first = await ask();
		// The switch says so on every page, not only under "Verbindungen".
		await page.getByRole('link', { name: 'Rechnungen', exact: true }).click();
		await expect(count).toHaveText('1');
		await expect(button).toHaveAccessibleName('Apps, Anfragen: 1');
		// One app asks: the switch opens on it.
		await button.click();
		await expect(detail).toHaveAttribute('data-state', 'asks');
		await expect(detail).toContainText('Nennt sich so, noch nicht bestätigt');
		await expect(page.getByTestId('apps-can')).toContainText(
			'Belege möchte sich verbinden und darf dann:'
		);
		await expect(page.getByTestId('apps-can').locator('li')).toHaveText([
			'Eigenbelege anfordern',
			'Rechnungsentwürfe vorschlagen',
			'die selbst angeforderten Dokumente lesen',
			'ausgestellte Rechnungen lesen',
			'melden, was bezahlt ist'
		]);
		// The digits are the other app's to show: this side only takes them.
		await expect(panel).not.toContainText(first.code);
		await page.getByTestId('apps-decline').click();
		await expect(count).toHaveCount(0);
		await expect(first.done).rejects.toBeInstanceOf(UcepError);
		await expect(belegeRow).toHaveAttribute('data-state', 'possible');
		await expect(docked).toHaveCount(0);
		await page.keyboard.press('Escape');

		// ——— Paired ———
		const second = await ask();
		await expect(count).toHaveText('1');
		await button.click();
		await expect(detail).toHaveAttribute('data-state', 'asks');
		const code = page.getByTestId('apps-code');
		const error = page.getByTestId('apps-error');
		// Other digits: said so, the request stays, and so does what was typed.
		const wrong = second.code === '000000' ? '111111' : '000000';
		await code.fill(wrong);
		await code.evaluate((/** @type {HTMLInputElement} */ input) => input.setSelectionRange(2, 2));
		await code.press('Enter');
		await expect(error).toHaveText('Das sind andere Ziffern. Vergleich sie noch einmal.');
		await expect(detail).toHaveAttribute('data-state', 'asks');
		// The panel was drawn anew for the complaint: the field is as it was left.
		await expect(code).toHaveValue(wrong);
		await expect(code).toBeFocused();
		expect(
			await code.evaluate((/** @type {HTMLInputElement} */ input) => input.selectionStart)
		).toBe(2);
		await expect(page.getByTestId('grant')).toHaveCount(0);
		// Typing again takes the complaint away; the digits may be typed in two groups.
		await code.fill(`${second.code.slice(0, 3)} ${second.code.slice(3)}`);
		await expect(error).toHaveCount(0);
		const moved = await noteMotion(page);
		await page.getByTestId('apps-approve').click();
		await second.done;

		// Paired: beside the switch, and here, since it is connected.
		await expect(count).toHaveCount(0);
		await expect(docked).toHaveCount(1);
		await expect(docked).toHaveAttribute('data-app', 'belege');
		await expect(docked).toHaveAttribute('data-presence', 'here');
		await expect(docked).toHaveAccessibleName('Belege, verbunden');
		await expect(belegeRow).toHaveAttribute('data-state', 'paired');
		await expect(belegeRow).toContainText('Von dir gekoppelt am');
		await expect(page.getByTestId('grant').filter({ hasText: 'Belege' })).toBeVisible();
		// Something changed, so something moved: the picture, and the app into the header.
		await expect.poll(async () => (await moved()).length).toBeGreaterThan(0);

		// ——— Found while it is open ———
		// Its connection ends. With the panel shut nobody looks: paired is all that is known.
		await page.keyboard.press('Escape');
		await node.hangUp(peerIdFromString(self));
		await expect(docked).toHaveAttribute('data-presence', 'unknown');
		await expect(docked).toHaveAccessibleName('Belege, gekoppelt');
		// The panel opens: this app calls it through the relay, and it answers.
		await button.click();
		await expect(belegeRow).toHaveAttribute('data-presence', 'here');
		await expect(belegeRow).toContainText('verbunden');

		// ——— Away once it is closed ———
		nodes.pop();
		await node.stop();
		await expect(belegeRow).toHaveAttribute('data-presence', 'away');
		await expect(belegeRow).toContainText('nicht erreichbar');
		await expect(docked).toHaveAccessibleName('Belege, nicht erreichbar');

		// ——— Disconnected ———
		await belegeRow.click();
		await expect(detail).toHaveAttribute('data-state', 'paired');
		await expect(page.getByTestId('apps-can')).toContainText('Belege darf');
		await expect(page.getByTestId('apps-open')).toHaveAttribute(
			'href',
			'https://belege.le-space.de/'
		);
		// Whoever asked for less motion gets none: the same change, and nothing moves.
		await page.emulateMedia({ reducedMotion: 'reduce' });
		await moved();
		await page.getByTestId('apps-disconnect').click();
		await expect(docked).toHaveCount(0);
		await expect(detail).toHaveAttribute('data-state', 'possible');
		await expect(page.getByTestId('no-grants')).toBeVisible();
		await page.getByTestId('apps-back').click();
		await expect(belegeRow).toHaveAttribute('data-state', 'possible');
		expect(await moved()).toEqual([]);

		expect(refused()).toEqual([]);
	} finally {
		for (const node of nodes) await node.stop().catch(() => {});
	}
});
