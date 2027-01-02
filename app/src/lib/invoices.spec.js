import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { normaliseInvoiceSettings } from '@le-space/invoice/settings';
import { emptyLine, foldCancellations, setCurrency } from '@le-space/invoice/records';
import { documentModel } from '@le-space/invoice/document';
import { documentLabels } from '@le-space/invoice/labels';
import { CLASSIC, LAYOUTS } from '@le-space/invoice/presentation';
import { dueDay } from '@le-space/invoice/document';
import { facturxXml } from '@le-space/invoice/facturx';
import de from '@le-space/invoice/i18n/de.json';
import { startFakePayout } from '../../e2e/fake-payout.js';
import { alephAddressOf } from './aleph-signer.js';
import { payoutClient } from './payout.js';
import {
	canMarkPaid,
	closeCancelledPaymentPage,
	createDraft,
	draftCancellation,
	draftPreview,
	issueDraft,
	markPaid,
	paymentOf,
	sampleInvoice,
	saveDraft,
	saveSettings,
	takeBackMark,
	today,
	updatePayments
} from './invoices.js';
import { invoiceLabels } from './invoice-labels.js';

/** A collection that keeps records in memory, the way store/repository.js does. */
function memoryCollection() {
	/** @type {Map<string, any>} */
	const records = new Map();
	let next = 0;
	return {
		async put(/** @type {any} */ input) {
			const id = input.id ?? `01J${String(next++).padStart(23, '0')}`;
			const record = { ...(records.get(id) ?? {}), ...input, id };
			records.set(id, record);
			return record;
		},
		async get(/** @type {string} */ id) {
			return records.get(id) ?? null;
		},
		async list({ where = null } = {}) {
			const all = [...records.values()];
			return where ? all.filter(where) : all;
		}
	};
}

const DID = 'did:key:z6MkInvoiceAppSpec';
const store = /** @type {any} */ ({ invoices: memoryCollection(), settings: memoryCollection() });
const settings = normaliseInvoiceSettings(
	{
		issuer: {
			name: 'Wolkenfabrik Hosting UG',
			address: 'Musterstraße 1\n12345 Musterstadt',
			crypto: { eth: '0x0000000000000000000000000000000000000001' }
		},
		taxMode: 'kleinunternehmer'
	},
	DID
);
const customer = { name: 'Stromwerk Test AG', address: 'Beispielweg 2\n54321 Beispielstadt' };

describe('the invoice actions', () => {
	it('create a draft with the store’s id and the settings’ tax mode', async () => {
		const draft = await createDraft(store, settings);
		expect(draft.id).toMatch(/^01J/);
		expect(draft).toMatchObject({ state: 'draft', taxMode: 'kleinunternehmer', currency: 'EUR' });
	});

	it('issue a draft with the next number of this passkey’s circle, and never rewrite it', async () => {
		const draft = await createDraft(store, settings);
		const ready = await saveDraft(store, {
			...setCurrency(/** @type {any} */ (draft), 'USDC'),
			network: 'base',
			customer,
			lines: [{ ...draft.lines[0], description: 'Serverbetrieb', unitPrice: '12500000' }]
		});
		const now = new Date('2026-09-26T10:00:00Z');
		const issued = await issueDraft(store, { draft: ready, settings, did: DID, invoices: [], now });
		expect(issued.state).toBe('issued');
		expect(issued.id).toBe(draft.id);
		expect(issued.number).toMatch(/^2026-\d{5}-001$/);
		// Without a letter of its own, the default letter, with the sentence on
		// currency and network at the end of it.
		expect(issued.template).toMatch(/^## Anschreiben\n\nSehr geehrte Damen und Herren,/);
		expect(issued.template).toContain('im Netzwerk **{{netzwerk}}**');
		await expect(saveDraft(store, { ...issued, notes: 'changed' })).rejects.toThrow(
			/not rewritten/
		);

		const second = await createDraft(store, settings);
		const next = await issueDraft(store, {
			draft: await saveDraft(store, {
				...second,
				customer,
				lines: [emptyLine({ description: 'Beratung', unitPrice: '10000' })]
			}),
			settings,
			did: DID,
			invoices: [issued],
			now
		});
		expect(next.number).toMatch(/-002$/);
	});

	it('issue a draft for a customer abroad in English, and freeze it so', async () => {
		const draft = await createDraft(store, settings);
		const issued = await issueDraft(store, {
			draft: await saveDraft(store, {
				...draft,
				customer: { ...customer, country: 'US' },
				lines: [emptyLine({ description: 'Consulting', unitPrice: '10000' })]
			}),
			settings,
			did: DID,
			invoices: [],
			now: new Date('2026-09-26T10:00:00Z')
		});
		expect(issued).toMatchObject({ language: 'en', layout: 2 });
		expect(issued.template).toMatch(/^## Letter\n\nDear Sir or Madam,/);
		const labels = invoiceLabels(issued);
		expect(documentModel(issued, labels).heading).toBe(`Invoice No. ${issued.number}`);
		// Chosen in the draft, the language wins over the country.
		expect(invoiceLabels({ ...draft, language: 'de', customer: { country: 'US' } }).title).toBe(
			'Rechnung'
		);
	});

	it('issue with the settings’ letter, and add the network to it only when paid on a chain', async () => {
		const lettered = {
			...settings,
			template: '## Anschreiben\n\nGuten Tag,\n\n## Schluss\n\nViele Grüße'
		};
		const ready = async (/** @type {(draft: any) => any} */ change) =>
			saveDraft(store, {
				...change(await createDraft(store, lettered)),
				customer,
				lines: [emptyLine({ description: 'Serverbetrieb', unitPrice: '10000' })]
			});
		const euros = await issueDraft(store, {
			draft: await ready((draft) => draft),
			settings: lettered,
			did: DID,
			invoices: []
		});
		expect(euros.template).toBe(lettered.template);

		const onChain = await issueDraft(store, {
			draft: await ready((draft) => ({ ...setCurrency(draft, 'ETH'), network: 'base' })),
			settings: lettered,
			did: DID,
			invoices: [euros]
		});
		expect(onChain.template).toContain('Guten Tag,');
		expect(onChain.template).toContain(
			'Zahlbar in **{{waehrung}}** im Netzwerk **{{netzwerk}}** – eine Zahlung in einem anderen Netzwerk kommt bei uns nicht an.'
		);
		expect(onChain.template).toContain('## Schluss\n\nViele Grüße');
	});

	it('show a draft as issuing it would, without a number and without storing anything', async () => {
		const lettered = { ...settings, template: '## Anschreiben\n\nGuten Tag,' };
		const draft = await saveDraft(store, {
			...setCurrency(/** @type {any} */ (await createDraft(store, lettered)), 'ETH'),
			network: 'base',
			customer,
			lines: [emptyLine({ description: 'Serverbetrieb', unitPrice: '10000' })]
		});
		const before = (await store.invoices.list()).length;
		const preview = draftPreview(draft, lettered);
		expect(preview).toMatchObject({
			id: draft.id,
			state: 'draft',
			number: '',
			issuer: lettered.issuer,
			noteCode: 'invoice.note.kleinunternehmer'
		});
		expect(preview.template).toContain('Guten Tag,');
		expect(preview.template).toContain('im Netzwerk **{{netzwerk}}**');
		expect((await store.invoices.list()).length).toBe(before);
		expect(await store.invoices.get(draft.id)).toMatchObject({ state: 'draft' });
		expect((await store.invoices.get(draft.id)).template ?? '').not.toContain('Guten Tag');
	});

	it('issue in the settings’ layout, and in the format they start with', async () => {
		const classic = normaliseInvoiceSettings(
			{ ...settings, layout: CLASSIC, eInvoice: 'zugferd' },
			DID
		);
		const draft = await createDraft(store, classic);
		expect(draft.customer.eInvoice).toBe('zugferd');
		const ready = await saveDraft(store, {
			...draft,
			customer: { ...customer, eInvoice: 'pdf' },
			lines: [emptyLine({ description: 'Serverbetrieb', unitPrice: '10000' })]
		});
		expect(draftPreview(ready, classic).layout).toBe(CLASSIC);
		const issued = await issueDraft(store, {
			draft: ready,
			settings: classic,
			did: DID,
			invoices: []
		});
		expect(issued.layout).toBe(CLASSIC);
		// The usual letter belongs to the other layout; this one starts with its lines.
		expect(issued.template ?? '').not.toContain('Anschreiben');
		// Another choice later changes nothing that is issued.
		expect(
			documentModel(
				issued,
				documentLabels((key) => key)
			).layout
		).toBe(CLASSIC);
	});

	it('show an example of the settings before they are kept, in either layout', () => {
		for (const layout of LAYOUTS) {
			const sample = sampleInvoice({ ...settings, layout }, '2026-006');
			const model = documentModel(sample, invoiceLabels(sample));
			expect([model.layout, model.number, model.rows.length]).toEqual([layout, '2026-006', 2]);
			expect(model.draft).not.toBe('');
		}
	});

	it('refuse to issue a draft with problems', async () => {
		const draft = await createDraft(store, settings);
		await expect(issueDraft(store, { draft, settings, did: DID, invoices: [] })).rejects.toThrow(
			/not ready/
		);
	});

	it('draft a Storno that cancels the issued invoice', async () => {
		const draft = await createDraft(store, settings);
		const issued = await issueDraft(store, {
			draft: await saveDraft(store, {
				...draft,
				customer,
				lines: [emptyLine({ description: 'Beratung', unitPrice: '10000' })]
			}),
			settings,
			did: DID,
			invoices: []
		});
		const storno = await draftCancellation(store, issued);
		expect(storno).toMatchObject({ state: 'draft', cancels: issued.number });
		expect(storno.id).not.toBe(issued.id);
		expect(storno.lines[0].quantity).toBe(-1);
	});

	it('keep reported payments on an issued invoice, and write nothing else', async () => {
		const draft = await createDraft(store, settings);
		const issued = await issueDraft(store, {
			draft: await saveDraft(store, {
				...draft,
				customer,
				lines: [emptyLine({ description: 'Beratung', unitPrice: '10000' })]
			}),
			settings,
			did: DID,
			invoices: [],
			now: new Date('2026-09-01T10:00:00Z')
		});
		const payment = {
			paidOn: '2026-09-05',
			units: '4000',
			reference: { system: 'belege', id: '01J0000000000000000000000D' }
		};
		const after = await updatePayments(store, issued.id, (payments) => [...payments, payment]);
		const { payments, ...rest } = after;
		expect(rest).toEqual(issued);
		expect(payments).toEqual([payment]);

		// Kleinunternehmer: 100.00 due, 40.00 paid.
		expect(paymentOf(after, after.issueDate)).toMatchObject({
			status: 'partially-paid',
			total: 10000n,
			paid: 4000n
		});
		// Past its payment terms (14 days from the draft's issue date).
		expect(paymentOf(after, '2999-01-01')?.status).toBe('overdue');
		expect(paymentOf({ ...after, cancelledBy: 'X' }, '2026-09-10')).toBeNull();

		// The guard for everything else stays.
		await expect(saveDraft(store, { ...after, notes: 'changed' })).rejects.toThrow(/not rewritten/);
		// A draft takes no payment, and neither does an id nobody knows.
		await expect(updatePayments(store, 'none', (p) => p)).rejects.toThrow(/issued invoices only/);
		const other = await createDraft(store, settings);
		await expect(updatePayments(store, other.id, (p) => p)).rejects.toThrow(/issued invoices only/);
		expect(paymentOf(other, '2026-09-10')).toBeNull();
		expect(today(new Date(2026, 8, 28, 23, 30))).toBe('2026-09-28');
	});

	it('are marked as paid by hand, beside the invoice, and the mark is taken back', async () => {
		const now = new Date('2026-12-20T12:00:00Z');
		const day = today(now);
		const draft = {
			...(await createDraft(store, settings)),
			customer: { name: 'Beispiel & Partner GmbH', address: 'Beispielweg 2\n54321 Beispielstadt' },
			lines: [emptyLine({ description: 'Serverbetrieb', unitPrice: '10000' })]
		};
		await saveDraft(store, draft);
		expect(canMarkPaid(draft, day)).toBe(false);
		const invoices = await store.invoices.list();
		const issued = await issueDraft(store, { draft, settings, did: DID, invoices });
		expect(canMarkPaid(issued, day)).toBe(true);

		// No day, no such day, or one that is still to come.
		for (const bad of ['', '2026-02-30', '2026-12-21']) {
			await expect(markPaid(store, issued, bad, { now })).rejects.toThrow(/up to today/);
		}
		const marked = await markPaid(store, issued, '2026-12-18', { now });
		const { payments, ...rest } = marked;
		expect(rest).toEqual(issued);
		expect(payments).toEqual([
			{
				paidOn: '2026-12-18',
				units: '10000',
				reference: { system: 'by-hand', id: 'paid' },
				recordedAt: now.toISOString()
			}
		]);
		expect(paymentOf(marked, day)).toMatchObject({ status: 'paid', paidOn: '2026-12-18' });
		expect(canMarkPaid(marked, day)).toBe(false);
		await expect(markPaid(store, marked, '2026-12-19', { now })).rejects.toThrow(/still open/);

		// Belege reports the same transfer: once. Taking the mark back leaves it.
		const both = await updatePayments(store, issued.id, (all) => [
			...all,
			{ paidOn: '2026-12-18', units: '10000', reference: { system: 'belege', id: 'A' } }
		]);
		expect(paymentOf(both, day)).toMatchObject({ status: 'paid', paid: 10000n });
		const back = await takeBackMark(store, issued.id);
		expect(back.payments.map((/** @type {any} */ p) => p.reference.system)).toEqual(['belege']);

		// Nothing to mark: cancelled, a Storno, an Eigenbeleg, paid when it was issued.
		const open = /** @type {any} */ ({ ...issued, payments: [] });
		for (const other of [
			{ ...open, cancelledBy: 'X' },
			{ ...open, cancels: 'X' },
			{ ...open, kind: 'eigenbeleg' },
			{ ...open, paidOn: open.issueDate, paidVia: 'Überweisung' }
		]) {
			expect(canMarkPaid(other, day)).toBe(false);
			await expect(markPaid(store, other, '2026-12-18', { now })).rejects.toThrow(/still open/);
		}
	});

	it('keep the settings under one key', async () => {
		await saveSettings(store, settings);
		const [record] = await store.settings.list();
		expect(record).toMatchObject({ key: 'invoice', value: settings });
	});
});

describe('issuing with the payout service (Le-Space/invoice#88)', () => {
	/** A made-up key: 31 zero bytes and an 11. */
	const KEY = Uint8Array.from({ length: 32 }, (_, i) => (i === 31 ? 11 : 0));
	const euro = normaliseInvoiceSettings(
		{
			issuer: {
				name: 'Wolkenfabrik Hosting UG',
				address: 'Musterstraße 1\n12345 Musterstadt',
				bank: { name: 'Testbank', iban: 'DE89370400440532013000', bic: 'COBADEFFXXX' }
			},
			payout: { bitcoin: true }
		},
		DID
	);
	const labels = documentLabels(
		(key) => key.split('.').reduce((/** @type {any} */ node, part) => node?.[part], de) ?? ''
	);
	/** @type {Awaited<ReturnType<typeof startFakePayout>>} */ let fake;
	/** @type {import('./payout.js').PayoutClient} */ let payout;
	const close = (/** @type {{ service: string, token: string }} */ page) =>
		payoutClient({ origin: page.service, key: KEY }).cancel(page.token);

	beforeAll(async () => {
		fake = await startFakePayout();
		fake.allow(alephAddressOf(KEY));
		payout = payoutClient({ origin: fake.url, key: KEY, timeoutMs: 2000 });
	});
	afterAll(async () => {
		await fake?.close();
	});

	/** @param {any} own @param {string} [description] */
	async function euroDraft(own, description = 'Beratung') {
		const draft = await createDraft(own, euro);
		return saveDraft(own, {
			...draft,
			customer,
			lines: [emptyLine({ description, unitPrice: '10000' })]
		});
	}

	it('registers a euro invoice, freezes the link, and the document shows it', async () => {
		const own = /** @type {any} */ ({ invoices: memoryCollection(), settings: memoryCollection() });
		const warnings = /** @type {any[]} */ ([]);
		const now = new Date('2026-12-01T10:00:00Z');
		const issued = await issueDraft(own, {
			draft: await euroDraft(own),
			settings: euro,
			did: DID,
			invoices: [],
			now,
			payout,
			onPayoutWarning: (w) => warnings.push(w)
		});
		expect(warnings).toEqual([]);
		const [registered] = fake.invoices();
		expect(registered).toMatchObject({
			number: issued.number,
			amountCents: 11900,
			// The day of issue plus the 14 days of the settings.
			dueDate: dueDay(issued.issueDate, 14),
			state: 'open'
		});
		// The number, the amount, the due date and the token: nobody's name.
		const sent = fake.requests.at(-1)?.body;
		expect(Object.keys(sent).sort()).toEqual([
			'amountCents',
			'currency',
			'dueDate',
			'number',
			'token'
		]);
		expect(JSON.stringify(sent)).not.toContain('Stromwerk');
		expect(issued.paymentPage).toEqual({
			url: `${fake.url}/zahlen/${registered.token}`,
			token: registered.token,
			service: fake.url
		});
		expect(await own.invoices.get(issued.id)).toMatchObject({ paymentPage: issued.paymentPage });

		const model = documentModel(issued, labels);
		expect(model.payPage).toEqual({
			sentence: 'Sie können auch in Bitcoin zahlen:',
			url: issued.paymentPage.url,
			caption: 'Bitcoin',
			pending: ''
		});
		expect(model.giro).not.toBeNull();
	});

	it('puts the link into the XML of an e-invoice, with the number and the amount it was registered with', async () => {
		const own = /** @type {any} */ ({ invoices: memoryCollection(), settings: memoryCollection() });
		const issued = await issueDraft(own, {
			draft: await saveDraft(own, {
				...(await euroDraft(own)),
				customer: { ...customer, country: 'DE', eInvoice: 'zugferd' }
			}),
			settings: {
				...euro,
				issuer: { ...euro.issuer, country: 'DE', taxNumber: '12/345/67890' }
			},
			did: DID,
			invoices: [],
			payout
		});
		expect(issued.paymentPage).toMatchObject({ inEInvoice: true });
		const registered = fake.invoices().find((i) => i.token === issued.paymentPage.token);
		const stored = await own.invoices.get(issued.id);
		const xml = facturxXml(stored);
		const text = /<ram:Information>([^<]*)</.exec(xml)?.[1];
		expect(text).toBe(`Online bezahlen: ${issued.paymentPage.url}`);
		expect(xml).toContain(`<ram:ID>${registered?.number}</ram:ID>`);
		const due = /<ram:DuePayableAmount>([\d.]+)</.exec(xml)?.[1];
		expect(Number(due?.replace('.', ''))).toBe(registered?.amountCents);

		// One issued before the app wrote it there: the XML the customer has.
		const { inEInvoice, ...page } = stored.paymentPage;
		expect(inEInvoice).toBe(true);
		const before = facturxXml({ ...stored, paymentPage: page });
		expect(before).not.toContain('ram:Information');
		expect(before).toBe(xml.replace(/<ram:Information>[^<]*<\/ram:Information>/, ''));
	});

	it('issues without the link, and says why, when the service cannot be reached or refuses', async () => {
		const own = /** @type {any} */ ({ invoices: memoryCollection(), settings: memoryCollection() });
		const warnings = /** @type {any[]} */ ([]);
		fake.down();
		let unreachable;
		try {
			unreachable = await issueDraft(own, {
				draft: await euroDraft(own),
				settings: euro,
				did: DID,
				invoices: [],
				payout,
				onPayoutWarning: (w) => warnings.push(w)
			});
		} finally {
			fake.up();
		}
		expect(unreachable.state).toBe('issued');
		expect(unreachable.paymentPage).toBeUndefined();
		expect(documentModel(unreachable, labels).payPage).toBeNull();
		expect(warnings).toEqual([
			expect.objectContaining({ step: 'register', code: 'UNREACHABLE', number: unreachable.number })
		]);

		const stranger = payoutClient({
			origin: fake.url,
			key: Uint8Array.from({ length: 32 }, (_, i) => (i === 31 ? 13 : 0))
		});
		const refused = await issueDraft(own, {
			draft: await euroDraft(own),
			settings: euro,
			did: DID,
			invoices: [unreachable],
			payout: stranger,
			onPayoutWarning: (w) => warnings.push(w)
		});
		expect(refused.paymentPage).toBeUndefined();
		expect(warnings.at(-1)).toMatchObject({ step: 'register', code: 'NOT_ISSUER' });
	});

	it('registers nothing with the switch off, for a Storno, or for an invoice in another currency', async () => {
		const own = /** @type {any} */ ({ invoices: memoryCollection(), settings: memoryCollection() });
		const before = fake.requests.length;
		const plain = await issueDraft(own, {
			draft: await euroDraft(own),
			settings: euro,
			did: DID,
			invoices: [],
			payout: null
		});
		expect(plain.paymentPage).toBeUndefined();
		const dollars = await issueDraft(own, {
			draft: await saveDraft(own, {
				...setCurrency(/** @type {any} */ (await createDraft(own, euro)), 'USD'),
				taxMode: 'kleinunternehmer',
				customer,
				lines: [emptyLine({ description: 'Beratung', unitPrice: '10000' })]
			}),
			settings: euro,
			did: DID,
			invoices: [plain],
			payout
		});
		expect(dollars.paymentPage).toBeUndefined();
		const storno = await issueDraft(own, {
			draft: await draftCancellation(own, plain),
			settings: euro,
			did: DID,
			invoices: [plain, dollars],
			payout
		});
		expect(storno.paymentPage).toBeUndefined();
		expect(fake.requests.length).toBe(before);
	});

	it('closes the payment page when a Storno is issued, and says so when it was paid', async () => {
		const own = /** @type {any} */ ({ invoices: memoryCollection(), settings: memoryCollection() });
		const warnings = /** @type {any[]} */ ([]);
		const original = await issueDraft(own, {
			draft: await euroDraft(own),
			settings: euro,
			did: DID,
			invoices: [],
			payout
		});
		const storno = await issueDraft(own, {
			draft: await draftCancellation(own, original),
			settings: euro,
			did: DID,
			invoices: [original],
			payout,
			closePaymentPage: close,
			onPayoutWarning: (w) => warnings.push(w)
		});
		expect(storno.cancels).toBe(original.number);
		expect(storno.paymentPage).toBeUndefined();
		expect(warnings).toEqual([]);
		expect(fake.invoices().find((i) => i.token === original.paymentPage.token)?.state).toBe(
			'cancelled'
		);
		// A Storno never draws the link, even if one were on it.
		expect(
			documentModel({ ...storno, paymentPage: original.paymentPage }, labels).payPage
		).toBeNull();

		// Paid in Bitcoin already: the Storno stands, and the page says the refund is in euros.
		const paid = await issueDraft(own, {
			draft: await euroDraft(own),
			settings: euro,
			did: DID,
			invoices: [original, storno],
			payout
		});
		fake.pay(paid.paymentPage.token);
		const second = await issueDraft(own, {
			draft: await draftCancellation(own, paid),
			settings: euro,
			did: DID,
			invoices: [original, storno, paid],
			payout,
			closePaymentPage: close,
			onPayoutWarning: (w) => warnings.push(w)
		});
		expect(second.state).toBe('issued');
		expect(warnings).toEqual([
			expect.objectContaining({ step: 'cancel', code: 'PAID', number: paid.number })
		]);
	});

	it('closes it later when the service was away when the Storno was issued', async () => {
		const own = /** @type {any} */ ({ invoices: memoryCollection(), settings: memoryCollection() });
		const warnings = /** @type {any[]} */ ([]);
		const original = await issueDraft(own, {
			draft: await euroDraft(own),
			settings: euro,
			did: DID,
			invoices: [],
			payout
		});
		fake.down();
		let storno;
		try {
			storno = await issueDraft(own, {
				draft: await draftCancellation(own, original),
				settings: euro,
				did: DID,
				invoices: [original],
				closePaymentPage: (page) =>
					payoutClient({ origin: page.service, key: KEY, timeoutMs: 2000 }).cancel(page.token),
				onPayoutWarning: (w) => warnings.push(w)
			});
		} finally {
			fake.up();
		}
		expect(storno.state).toBe('issued');
		expect(warnings).toEqual([
			expect.objectContaining({ step: 'cancel', code: 'UNREACHABLE', number: original.number })
		]);
		const [cancelled] = foldCancellations(/** @type {any[]} */ ([original, storno]));
		await closeCancelledPaymentPage(cancelled, close);
		expect(fake.invoices().find((i) => i.token === original.paymentPage.token)?.state).toBe(
			'cancelled'
		);
		await expect(closeCancelledPaymentPage(original, close)).rejects.toThrow(/cancelled invoice/);
	});

	it('shows a draft that issuing will register, without a link yet', async () => {
		const own = /** @type {any} */ ({ invoices: memoryCollection(), settings: memoryCollection() });
		const draft = await euroDraft(own);
		const preview = draftPreview(draft, euro);
		expect(preview.paymentPage).toEqual({ url: '' });
		expect(documentModel(preview, labels).payPage).toEqual({
			sentence: 'Sie können auch in Bitcoin zahlen:',
			url: '',
			caption: 'Bitcoin',
			pending: 'Den Link zur Bezahlseite setzt das Ausstellen ein.'
		});
		expect(
			draftPreview(draft, { ...euro, payout: { ...euro.payout, bitcoin: false } })
		).not.toHaveProperty('paymentPage');
	});
});
