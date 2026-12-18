// The invoice app as a consumer of an address book's `contacts` extension
// (Le-Space/invoice#90), through the specs' relay: an address book as strict
// as deContact's (src/lib/contacts/fake-address-book.spec-helpers.js) runs in
// Node; the app pairs with its invitation, bound to the passkey's DID (one
// passkey prompt, a real WebAuthn assertion the address book checks), finds
// a customer in the draft, takes the card over, says so when the address book
// is closed, and disconnects. Made-up cards.
import { readFile } from 'node:fs/promises';
import { test, expect } from '@playwright/test';
import { createLibp2p } from 'libp2p';
import { noise } from '@chainsafe/libp2p-noise';
import { yamux } from '@chainsafe/libp2p-yamux';
import { identify, identifyPush } from '@libp2p/identify';
import { webSockets } from '@libp2p/websockets';
import { circuitRelayTransport } from '@libp2p/circuit-relay-v2';
import { addVirtualAuthenticator, recordCeremonies, takeCeremonies } from './webauthn.js';
import { relayAddr } from './relay.js';
import { fakeAddressBook } from '../src/lib/contacts/fake-address-book.spec-helpers.js';
import { BILLING_TEMPLATE_CID } from '../src/lib/contacts/form-link.js';

/**
 * A node as an address book in a browser runs it: reachable through the
 * relay, with a reservation there.
 *
 * @param {string} relay
 */
async function startAddressBookNode(relay) {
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

test('pairs with an address book, finds the customer in the draft, takes the card over, and asks a new customer by link', async ({
	page
}) => {
	const relay = await relayAddr();
	/** @type {any} */
	let bookNode;
	try {
		await addVirtualAuthenticator(page);
		await recordCeremonies(page);
		await page.goto('/');
		await page.getByRole('button', { name: 'Passkey anlegen' }).click();
		await expect(page.getByTestId('own-did')).toBeVisible();

		// Nothing to search before an address book is connected.
		await page.getByRole('link', { name: 'Rechnungen', exact: true }).click();
		await page.getByTestId('new-invoice').click();
		await expect(page.getByTestId('draft-editor')).toBeVisible();
		await expect(page.getByTestId('contact-search')).toHaveCount(0);

		await page.getByRole('link', { name: 'Verbindungen' }).click();
		await expect(page.getByTestId('contacts-connection')).toContainText('Adressbuch');
		await expect(page.getByTestId('contacts-connect')).toBeDisabled();
		await page.getByTestId('ucep-start').click();
		await expect(page.getByTestId('ucep-online')).toHaveAttribute('data-online', 'true');

		bookNode = await startAddressBookNode(relay);
		const book = fakeAddressBook({ libp2p: bookNode });
		await book.provider.start();
		const { uri } = await book.provider.createInvitation({
			scopes: [
				'contacts:card:search',
				'contacts:card:read',
				'contacts:card:create',
				'contacts:form-link:create'
			],
			addrs: bookNode
				.getMultiaddrs()
				.map(String)
				.filter((/** @type {string} */ addr) => addr.includes('/p2p-circuit/'))
		});

		await takeCeremonies(page);
		await page.getByTestId('contacts-link').fill(uri);
		await page.getByTestId('contacts-connect').click();
		// The address book's human types the six digits the app shows.
		const code = page.getByTestId('contacts-code');
		await expect(code).toHaveText(/^\d{6}$/);
		const request = await book.approveLatest(/** @type {string} */ (await code.textContent()));
		await expect(page.getByTestId('contacts-book')).toContainText('Verbunden mit Adressbuch');
		await expect(page.getByTestId('contacts-reach')).toHaveAttribute('data-reach', 'online');
		await expect(page.getByTestId('contacts-scopes')).toHaveText(
			'Karten suchen, Ausgewählte Karte lesen, Formular-Links erstellen'
		);
		await expect(page.getByTestId('contacts-template')).toBeVisible();
		// It asked for nothing but searching, reading and form links, for the person behind the passkey.
		expect(request.label).toBe('Le Space Rechnungen');
		expect(request.scopes).toEqual([
			'contacts:card:search',
			'contacts:card:read',
			'contacts:form-link:create'
		]);
		expect(request.did).toMatch(/^did:key:zDn/);
		const [grant] = await book.provider.grants();
		expect(grant.did).toBe(request.did);
		// The app shows the DID as the address book knows it, so the person can compare.
		await expect(page.getByTestId('contacts-did')).toHaveText(request.did);
		// One passkey prompt: the proof of the DID.
		expect((await takeCeremonies(page)).map((c) => c.kind)).toEqual(['get']);

		// The draft: type, pick with the keys, and the customer is filled.
		await page.getByRole('link', { name: 'Rechnungen', exact: true }).click();
		await page.getByTestId('new-invoice').click();
		await page.getByTestId('e-invoice').selectOption('xrechnung');
		const search = page.getByTestId('contact-search-input');
		await search.fill('muster');
		const matches = page.getByTestId('contact-match');
		await expect(matches).toHaveCount(2);
		await expect(matches.first()).toHaveText('Erika Mustermann · Beispiel GmbH · Musterstadt');
		await expect(matches.nth(1)).toHaveText('Muster & Co. KG · Beispielhausen');
		await search.press('Enter');
		await expect(page.getByTestId('customer-name')).toHaveValue('Beispiel GmbH');
		await expect(page.getByTestId('customer-address')).toHaveValue(
			'Erika Mustermann\nMusterstraße 1\n12345 Musterstadt'
		);
		await expect(page.getByTestId('customer-vat-id')).toHaveValue('DE000000000');
		await expect(page.getByTestId('customer-email')).toHaveValue('rechnung@beispiel.example');
		await expect(page.getByTestId('customer-buyer-reference')).toHaveValue('PO-0000-01');
		await expect(page.getByTestId('customer-country')).toHaveValue('DE');
		await expect(page.getByTestId('customer-postcode')).toHaveValue('12345');
		await expect(page.getByTestId('customer-city')).toHaveValue('Musterstadt');
		await expect(page.getByTestId('customer-from-contacts')).toBeVisible();
		// One search once typing paused, one read for the card picked.
		expect(book.calls).toEqual({ search: 1, get: 1, formLink: [] });

		// A card without a country: the person is asked for it.
		await search.fill('beispielhausen');
		await expect(matches).toHaveCount(1);
		await matches.first().click();
		await expect(page.getByTestId('customer-name')).toHaveValue('Muster & Co. KG');
		await expect(page.getByTestId('customer-vat-id')).toHaveValue('');
		await expect(page.getByTestId('customer-country')).toHaveValue('');
		await expect(page.getByTestId('customer-from-contacts')).toContainText('nennt kein Land');

		// A new customer by link. The address book cannot fetch this app's template (the app
		// serves no block), so the person downloads the file and adds it there; then the link.
		await page.getByTestId('form-link-open').click();
		await page.getByTestId('form-link-label').fill('Wolkenfabrik');
		await page.getByTestId('form-link-ask').click();
		await expect(page.getByTestId('form-link-error')).toHaveAttribute(
			'data-problem',
			'template-unreachable'
		);
		const downloading = page.waitForEvent('download');
		await page.getByTestId('form-link-template').click();
		const download = await downloading;
		expect(download.suggestedFilename()).toBe('rechnungsadresse.json');
		const file = new Uint8Array(await readFile(await download.path()));
		expect(await book.addTemplateFile(file)).toBe(BILLING_TEMPLATE_CID);
		await page.getByTestId('form-link-ask').click();
		const shown = page.getByTestId('form-link-link');
		await expect(shown).toHaveValue(/^https:\/\/adressbuch\.example\/#/);
		const link = await shown.inputValue();
		expect(book.links).toHaveLength(1);
		expect(book.links[0]).toMatchObject({
			link,
			cid: BILLING_TEMPLATE_CID,
			label: 'Wolkenfabrik',
			state: 'open'
		});
		expect(await page.getByTestId('form-link-mail').getAttribute('href')).toContain(
			encodeURIComponent(link)
		);
		// The new customer fills the form in and sends it; the search finds their card.
		book.fillForm(link, {
			name: 'Wolfgang Beispiel',
			organization: 'Wolkenfabrik Hosting GmbH',
			addresses: [
				{
					label: 'work',
					street: 'Musterstraße 1',
					postalCode: '12345',
					city: 'Musterstadt',
					country: 'DE'
				}
			],
			emails: [{ label: 'work', value: 'rechnung@wolkenfabrik.example' }],
			extras: [{ key: 'vat-id', label: 'USt-IdNr.', value: 'DE000000000' }]
		});
		await search.fill('wolken');
		await expect(matches).toHaveCount(1);
		await matches.first().click();
		await expect(page.getByTestId('customer-name')).toHaveValue('Wolkenfabrik Hosting GmbH');
		await expect(page.getByTestId('customer-vat-id')).toHaveValue('DE000000000');
		await expect(page.getByTestId('customer-email')).toHaveValue('rechnung@wolkenfabrik.example');

		// The address book closes: the draft says so, and is typed by hand.
		await book.provider.stop();
		await bookNode.stop();
		bookNode = null;
		await search.fill('erika');
		await expect(page.getByTestId('contacts-offline')).toBeVisible();
		await expect(page.getByTestId('contacts-open')).toHaveAttribute(
			'href',
			'https://kontakt.le-space.de/'
		);
		await page.getByTestId('customer-name').fill('Von Hand GmbH');

		// Disconnect: the app forgets the address book, also while it is closed.
		await page.getByRole('link', { name: 'Verbindungen' }).click();
		await page.getByTestId('contacts-disconnect').click();
		await expect(page.getByTestId('contacts-book')).toHaveCount(0);
		await expect(page.getByTestId('contacts-link')).toBeVisible();
	} finally {
		await bookNode?.stop();
	}
});
