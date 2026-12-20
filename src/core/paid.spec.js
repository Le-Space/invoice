import { describe, expect, it } from 'vitest';
import { fixtures } from '../../scripts/xrechnung-fixtures.js';
import de from '../i18n/de.json';
import en from '../i18n/en.json';
import { documentModel } from './document.js';
import { documentLabels } from './labels.js';
import { PAID_AT_ISSUE, dueOn, paymentStatus, settledPayments } from './payments.js';
import {
	cancellationFor,
	draftProblems,
	emptyDraft,
	emptyLine,
	invoiceTotals,
	issue,
	paidAtIssue
} from './records.js';
import { xrechnungXml } from './xrechnung.js';
import { xrechnungProblems } from './xrechnung-rules.js';

const ISSUER = {
	name: 'Wolkenfabrik Hosting GmbH',
	address: 'Musterstraße 1\n12345 Musterstadt',
	vatId: 'DE123456789',
	bank: { name: 'Beispielbank', iban: 'DE00 0000 0000 0000 0000 00', bic: '' },
	crypto: { btc: 'bc1qexampleexampleexampleexampleexample0000' }
};

const codes = (/** @type {{ code: string }[]} */ problems) => problems.map((p) => p.code);

/** @param {Record<string, any>} changes */
function draft(changes = {}) {
	return {
		...emptyDraft({ issueDate: '2026-10-20' }),
		deliveryDate: '2026-10-15',
		customer: {
			...emptyDraft().customer,
			name: 'Beispiel Kunde GmbH',
			address: 'Kundenweg 7\n54321 Beispielstadt'
		},
		lines: [emptyLine({ description: 'Beratung', quantity: 1, unitPrice: '10000', vatRate: 19 })],
		...changes
	};
}

/** @param {Record<string, any>} changes */
function issued(changes = {}) {
	return issue(draft(changes), {
		number: 'RE-2026-0042',
		issuer: ISSUER,
		issuedBy: 'did:key:z6MkExample',
		issuedAt: '2026-10-20T09:00:00.000Z'
	});
}

const PAID = { paidOn: '2026-10-18', paidVia: 'Überweisung', paidReference: 'TX-0000-EXAMPLE' };

/** @param {string} key @param {any} catalogue */
const lookup = (key, catalogue) => key.split('.').reduce((node, part) => node?.[part], catalogue);
const translate = (/** @type {any} */ catalogue) => (/** @type {string} */ key) =>
	String(lookup(key, catalogue) ?? key);

describe('an invoice already paid', () => {
	it('owes nothing: all of the gross is prepaid', () => {
		const totals = invoiceTotals(issued(PAID));
		expect(totals).toMatchObject({ gross: '11900', prepaid: '11900', due: '0' });
		expect(invoiceTotals(issued())).toMatchObject({ prepaid: '0', due: '11900' });
	});

	it('wants a day not after the invoice date, and how it was paid', () => {
		expect(draftProblems(draft(PAID), { issuer: ISSUER })).toEqual([]);
		expect(codes(draftProblems(draft({ paidOn: '2026-10-21' }), { issuer: ISSUER }))).toEqual([
			'invoice.problem.paidOn',
			'invoice.problem.paidVia'
		]);
		expect(
			codes(draftProblems(draft({ ...PAID, paidOn: '2026-02-30' }), { issuer: ISSUER }))
		).toEqual(['invoice.problem.paidOn']);
	});

	it('is never a Storno, and its Storno is not paid', () => {
		const storno = cancellationFor(issued(PAID), { issueDate: '2026-10-22' });
		expect(paidAtIssue(storno)).toBeNull();
		expect(
			codes(draftProblems({ ...storno, ...PAID }, { issuer: ISSUER })).includes(
				'invoice.problem.paidCancellation'
			)
		).toBe(true);
	});

	it('confirms the payment instead of asking for it, with no code to pay with', () => {
		const model = documentModel(issued(PAID), documentLabels(translate(de)), {
			locale: 'de-DE'
		});
		const plain = (/** @type {unknown} */ text) => String(text).replace(/\s/g, ' ');
		expect(plain(model.payment)).toBe(
			'Den Betrag von 119,00 € haben wir am 18.10.2026 per Überweisung erhalten. Vielen Dank. Referenz der Zahlung: TX-0000-EXAMPLE.'
		);
		expect(model.giro).toBeNull();
		expect(model.payCode).toBeNull();
		expect(model.payPage).toBeNull();
		expect(model.meta.map(([label]) => label)).not.toContain(de.invoice.document.dueDate);
		expect(model.totals.slice(-2).map((row) => ({ ...row, value: plain(row.value) }))).toEqual([
			{ label: 'Bereits bezahlt am 18.10.2026', value: '-119,00 €' },
			{ label: 'Zu zahlender Betrag', value: '0,00 €', due: true }
		]);
	});

	it('says so in English too', () => {
		const model = documentModel(issued(PAID), documentLabels(translate(en)), {
			locale: 'en-GB'
		});
		expect(model.payment).toMatch(/^We received the amount of .+ by Überweisung\. Thank you\./);
	});

	it('in the XML: BT-113 the gross, BT-115 zero, no IBAN needed', () => {
		const invoice = fixtures().find(({ name }) => name === '13-already-paid')?.invoice;
		const xml = xrechnungXml(invoice);
		expect(xml).toContain('<ram:GrandTotalAmount>174.93</ram:GrandTotalAmount>');
		expect(xml).toContain('<ram:TotalPrepaidAmount>174.93</ram:TotalPrepaidAmount>');
		expect(xml).toContain('<ram:DuePayableAmount>0.00</ram:DuePayableAmount>');
		expect(xml).not.toContain('DueDateDateTime');
		expect(xml).toContain(
			'Bereits bezahlt am 18.10.2026 per Überweisung, Referenz TX-0000-EXAMPLE.'
		);
		const noIban = { ...invoice.issuer, bank: { iban: '' } };
		expect(codes(xrechnungProblems({ ...invoice, issuer: noIban }))).not.toContain(
			'invoice.problem.xr.iban'
		);
	});

	it('counts as paid, on the day it names, without a due day', () => {
		const invoice = issued(PAID);
		expect(dueOn(invoice)).toBe('');
		expect(settledPayments(invoice)).toEqual([
			{ paidOn: '2026-10-18', units: '11900', reference: PAID_AT_ISSUE }
		]);
		expect(paymentStatus(invoice, '11900', '2026-12-31')).toEqual({
			status: 'paid',
			paidOn: '2026-10-18'
		});
		expect(paymentStatus(issued(), '11900', '2026-12-31').status).toBe('overdue');
	});
});
