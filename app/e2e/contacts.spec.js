// The invoice app as a consumer of an address book's `contacts` extension
// (Le-Space/invoice#90), through the specs' relay: an address book as strict
// as deContact's (src/lib/contacts/fake-address-book.spec-helpers.js) runs in
// Node; the app pairs with its invitation, bound to the passkey's DID (one
// passkey prompt, a real WebAuthn assertion the address book checks), finds
// a customer in the draft, takes the card over, says so when the address book
// is closed, and disconnects; and a customer typed in while the address book
// is closed reaches it, once, when it opens again. Made-up cards.
import { readFile } from 'node:fs/promises';
import { test, expect } from '@playwright/test';
import { createLibp2p } from 'libp2p';
import { noise } from '@chainsafe/libp2p-noise';
import { yamux } from '@chainsafe/libp2p-yamux';
import { identify, identifyPush } from '@libp2p/identify';
import { webSockets } from '@libp2p/websockets';
import { circuitRelayTransport } from '@libp2p/circuit-relay-v2';
import { generateKeyPair } from '@libp2p/crypto/keys';
import { addVirtualAuthenticator, recordCeremonies, takeCeremonies } from './webauthn.js';
import { relayAddr } from './relay.js';
import { everythingStoredAsText } from './storage-scan.js';
import { CARDS, fakeAddressBook } from '../src/lib/contacts/fake-address-book.spec-helpers.js';
import { BILLING_TEMPLATE_CID } from '../src/lib/contacts/form-link.js';

/**
 * A node as an address book in a browser runs it: reachable through the
 * relay, with a reservation there.
 *
 * @param {string} relay
 * @param {any} [privateKey] the same key again: the same address book, opened again
 */
async function startAddressBookNode(relay, privateKey) {
	const node = await createLibp2p({
		...(privateKey ? { privateKey } : {}),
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

/**
 * Pair the app with the address book: its invitation pasted, the passkey asked,
 * the six digits typed there. UCEP runs already.
 *
 * @param {import('@playwright/test').Page} page
 * @param {ReturnType<typeof fakeAddressBook>} book
 * @param {any} bookNode
 */
async function pairWith(page, book, bookNode) {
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
	return request;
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
		// One card carries a customer number, as an extra field.
		const cards = CARDS.map((card) =>
			card.organization === 'Muster & Co. KG'
				? { ...card, extras: [...card.extras, { key: 'customer-number', value: '20017' }] }
				: card
		);
		const book = fakeAddressBook({ libp2p: bookNode, cards });
		await book.provider.start();
		const request = await pairWith(page, book, bookNode);
		await expect(page.getByTestId('contacts-scopes')).toHaveText(
			'Karten suchen, Ausgewählte Karte lesen, Neue Karten anlegen, Formular-Links erstellen'
		);
		await expect(page.getByTestId('contacts-template')).toBeVisible();
		await expect(page.getByTestId('contacts-repair')).toHaveCount(0);
		// It asked for nothing but searching, reading, adding cards and form links, for the person
		// behind the passkey.
		expect(request.label).toBe('Le Space Rechnungen');
		expect(request.scopes).toEqual([
			'contacts:card:search',
			'contacts:card:read',
			'contacts:card:create',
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
		expect(book.calls).toEqual({ search: 1, get: 1, formLink: [], add: [] });

		// A number typed for this customer stays theirs: the next card brings its own.
		await expect(page.getByTestId('customer-number')).toHaveValue('');
		await page.getByTestId('customer-number').fill('10001');

		// A card without a country: the person is asked for it.
		await search.fill('beispielhausen');
		await expect(matches).toHaveCount(1);
		await matches.first().click();
		await expect(page.getByTestId('customer-name')).toHaveValue('Muster & Co. KG');
		await expect(page.getByTestId('customer-number')).toHaveValue('20017');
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
		await expect(page.getByTestId('customer-number')).toHaveValue('');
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
			'https://kontakte.le-space.de/'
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

test('a customer typed in while the address book is closed reaches it once it opens, once', async ({
	page
}) => {
	const relay = await relayAddr();
	// the address book's key: closed and opened again, it is the same address book
	const key = await generateKeyPair('Ed25519');
	/** @type {any} */
	let bookNode;
	try {
		await addVirtualAuthenticator(page);
		await recordCeremonies(page);
		await page.goto('/');
		await page.getByRole('button', { name: 'Passkey anlegen' }).click();
		const didBadge = page.getByTestId('own-did');
		await expect(didBadge).toBeVisible();
		const did = await didBadge.getAttribute('data-did');
		await page.getByRole('link', { name: 'Einstellungen' }).click();
		await page.getByTestId('issuer-name').fill('Beispiel Software UG');
		await page.getByTestId('issuer-address').fill('Beispielweg 2\n54321 Beispielstadt');
		await page.getByTestId('save-settings').click();
		await expect(page.getByRole('status')).toContainText('Gespeichert');

		await page.getByRole('link', { name: 'Verbindungen' }).click();
		await page.getByTestId('ucep-start').click();
		await expect(page.getByTestId('ucep-online')).toHaveAttribute('data-online', 'true');
		bookNode = await startAddressBookNode(relay, key);
		const book = fakeAddressBook({ libp2p: bookNode });
		await book.provider.start();
		await pairWith(page, book, bookNode);

		// The address book closes.
		await book.provider.stop();
		await bookNode.stop();
		bookNode = null;

		// A new customer, typed in the draft's own fields; "Also save in Contacts" is ticked.
		await page.getByRole('link', { name: 'Rechnungen', exact: true }).click();
		await page.getByTestId('new-invoice').click();
		await expect(page.getByTestId('draft-editor')).toBeVisible();
		await page.getByTestId('new-customer-open').click();
		await page.getByTestId('new-customer-given-name').fill('Wolfgang');
		await page.getByTestId('new-customer-family-name').fill('Beispiel');
		await page.getByTestId('new-customer-organization').fill('Wolkenfabrik Hosting GmbH');
		await page.getByTestId('new-customer-street').fill('Musterstraße 1');
		await page.getByTestId('new-customer-postcode').fill('12345');
		await page.getByTestId('new-customer-city').fill('Musterstadt');
		await expect(page.getByTestId('new-customer-country')).toHaveValue('DE');
		await page.getByTestId('new-customer-email').fill('rechnung@wolkenfabrik.example');
		await page.getByTestId('new-customer-vat-id').fill('DE000000000');
		await expect(page.getByTestId('new-customer-save')).toBeChecked();
		await page.getByTestId('new-customer-take').click();
		await expect(page.getByTestId('new-customer-panel')).toHaveCount(0);
		await expect(page.getByTestId('customer-name')).toHaveValue('Wolkenfabrik Hosting GmbH');
		await expect(page.getByTestId('customer-address')).toHaveValue(
			'Wolfgang Beispiel\nMusterstraße 1\n12345 Musterstadt'
		);
		await expect(page.getByTestId('customer-vat-id')).toHaveValue('DE000000000');
		// It went for the address book at once, which is closed: the card waits.
		const waiting = page.getByTestId('waiting-card');
		await expect(waiting).toHaveCount(1);
		await expect(waiting).toHaveAttribute('data-problem', 'offline', { timeout: 30_000 });
		await expect(waiting).toContainText('Wolkenfabrik Hosting GmbH');

		// The invoice does not wait for it.
		await page.getByTestId('line-description').fill('Serverbetrieb');
		await page.getByTestId('line-price').fill('100');
		await expect(page.getByTestId('problems')).toHaveCount(0);
		page.once('dialog', (dialog) => dialog.accept());
		await page.getByTestId('issue').click();
		await expect(page.getByTestId('issued-invoice')).toBeVisible();
		await expect(waiting).toHaveCount(1);

		// Sealed: the card in the queue is nowhere on disk as it is.
		const { text } = await everythingStoredAsText(page);
		expect(text).not.toContain('Wolkenfabrik');
		expect(text).not.toContain('rechnung@wolkenfabrik.example');

		// A reload: the card still waits, kept with the books.
		await page.reload();
		await page.getByRole('button', { name: 'Mit gespeichertem Passkey entsperren' }).click();
		await expect(didBadge).toHaveAttribute('data-did', /** @type {string} */ (did));
		await page.getByRole('link', { name: 'Verbindungen' }).click();
		await expect(waiting).toHaveCount(1);
		await expect(waiting).toContainText('Wolkenfabrik Hosting GmbH');
		// UCEP started with the books and tried the card at once, finding the
		// address book closed. It opens again only once that try is over: a try
		// that meets it sends the card on its own, and there is nothing to press.
		await expect(page.getByTestId('contacts-reach')).toHaveAttribute('data-reach', 'offline');
		const send = page.getByTestId('waiting-send');
		await expect(send).toBeEnabled();

		// The address book opens again: the card goes, once.
		bookNode = await startAddressBookNode(relay, key);
		await book.reopen(bookNode);
		await send.click();
		await expect(waiting).toHaveCount(0, { timeout: 30_000 });
		expect(book.calls.add).toHaveLength(1);
		const added = book.added();
		expect(added).toHaveLength(1);
		expect(added[0]).toMatchObject({
			label: 'Le Space Rechnungen',
			card: {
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
			}
		});

		// The search finds it, like any card.
		await page.getByRole('link', { name: 'Rechnungen', exact: true }).click();
		await page.getByTestId('new-invoice').click();
		await page.getByTestId('contact-search-input').fill('wolken');
		const matches = page.getByTestId('contact-match');
		await expect(matches).toHaveCount(1);
		await matches.first().click();
		await expect(page.getByTestId('customer-name')).toHaveValue('Wolkenfabrik Hosting GmbH');
		await expect(page.getByTestId('customer-from-contacts')).toBeVisible();
		expect(book.calls.add).toHaveLength(1);
	} finally {
		await bookNode?.stop();
	}
});
