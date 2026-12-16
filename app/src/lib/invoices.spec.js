import { describe, expect, it } from 'vitest';
import { normaliseInvoiceSettings } from '@le-space/invoice/settings';
import { emptyLine, setCurrency } from '@le-space/invoice/records';
import {
	createDraft,
	draftCancellation,
	draftPreview,
	issueDraft,
	paymentOf,
	saveDraft,
	saveSettings,
	today,
	updatePayments
} from './invoices.js';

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
		// Without a letter of its own, the sentence on currency and network is the letter.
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

	it('keep the settings under one key', async () => {
		await saveSettings(store, settings);
		const [record] = await store.settings.list();
		expect(record).toMatchObject({ key: 'invoice', value: settings });
	});
});
