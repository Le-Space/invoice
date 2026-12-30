/**
 * The invoice as a document: what is printed, in the order it is printed.
 *
 * Kept apart from the drawing so the part that decides *what* an invoice says
 * can be read and tested without a PDF library — and so a second renderer (the
 * screen, a future XRechnung export) works from the same model rather than
 * from a second reading of the record.
 *
 * The labels come from the caller, so the document speaks the language the
 * reader was using. Everything else comes from the issued invoice, which
 * carries its own copy of the addresses and totals.
 */

import { cryptoSubtotals } from './crypto-lines.js';
import { giroCodePayload, remittanceFor } from './girocode.js';
import { cryptoPaymentCode, cryptoShown } from './payment-code.js';
import { fillPlaceholders, parseTemplate, renderBlock, templateContext } from './template.js';
import { VAT_CURRENCY, currencyOf } from './currency.js';
import { formatAmount, formatMoney } from './money.js';
import { CLASSIC, invoiceLanguage, layoutOf, localeOf } from './presentation.js';
import {
	invoiceTotals,
	moneyUnit,
	paidAtIssue,
	upgradeInvoice,
	vatInEuroCents
} from './records.js';

/** @typedef {Record<string, string>} Labels */

/** Month names for the English form; `Intl` spells medium dates differently
 * from one engine and ICU version to the next, and a date on an invoice should
 * not depend on which browser exported it. */
const EN_MONTHS = [
	'Jan',
	'Feb',
	'Mar',
	'Apr',
	'May',
	'Jun',
	'Jul',
	'Aug',
	'Sep',
	'Oct',
	'Nov',
	'Dec'
];

/** @param {string} isoDay */
export function formatDay(isoDay, locale = 'de-DE') {
	if (!/^\d{4}-\d{2}-\d{2}$/.test(String(isoDay ?? ''))) return '';
	const [year, month, day] = isoDay.split('-');
	// `08.10.2026` reads as August to an English reader, so the English form
	// names the month instead of numbering it.
	return locale.startsWith('de')
		? `${day}.${month}.${year}`
		: `${day} ${EN_MONTHS[Number(month) - 1]} ${year}`;
}

/**
 * A period of service, the year once where both days share it: "28.12. bis
 * 30.12.2026", "28 Dec to 30 Dec 2026", "28.12.2026 bis 03.01.2027".
 *
 * @param {string} from YYYY-MM-DD
 * @param {string} to YYYY-MM-DD
 * @param {string} pattern the words between them, `{from}` and `{to}`
 * @param {string} [locale]
 */
export function formatPeriod(from, to, pattern, locale = 'de-DE') {
	const first = formatDay(from, locale);
	const shown = from.slice(0, 4) === to.slice(0, 4) ? first.replace(/ ?\d{4}$/, '') : first;
	return pattern.replace('{from}', shown).replace('{to}', formatDay(to, locale));
}

/**
 * The day payment is due: the invoice date plus the agreed days.
 *
 * @param {string} isoDay
 * @param {number} days
 */
export function dueDay(isoDay, days) {
	if (!/^\d{4}-\d{2}-\d{2}$/.test(String(isoDay ?? ''))) return '';
	const date = new Date(`${isoDay}T12:00:00`);
	date.setDate(date.getDate() + (Number.isFinite(days) ? days : 0));
	return date.toISOString().slice(0, 10);
}

/**
 * The printable lines of an address block.
 *
 * An address is typed into a textarea, so it arrives with newlines in it. A
 * renderer draws one string per line and has no reason to look inside them, so
 * the splitting belongs here — a newline that travels on into the drawing is
 * printed as a stray character, which is how `Kölner Straße 9?50667 Köln`
 * reached a customer's invoice once.
 *
 * @param {unknown[]} parts
 * @returns {string[]}
 */
function asLines(parts) {
	return parts
		.filter(Boolean)
		.flatMap((part) => String(part).split(/\r?\n/))
		.map((line) => line.trim())
		.filter((line) => line !== '');
}

/**
 * An IBAN in groups of four, the way it is printed and read aloud.
 *
 * @param {unknown} value
 */
export function formatIban(value) {
	const account = String(value ?? '')
		.replace(/\s+/g, '')
		.toUpperCase();
	return account.replace(/(.{4})/g, '$1 ').trim();
}

/**
 * A rate as it was given, with German grouping and decimal comma:
 * "3210.98" → "3.210,98". Not rounded — it is the rate the VAT was taken at.
 *
 * @param {unknown} rate
 */
export function formatRate(rate) {
	const [whole, fraction] = String(rate ?? '')
		.replace(',', '.')
		.split('.');
	const grouped = /^\d+$/.test(whole)
		? new Intl.NumberFormat('de-DE').format(BigInt(whole))
		: String(whole);
	return fraction ? `${grouped},${fraction}` : grouped;
}

/** @param {number} quantity */
function formatQuantity(quantity) {
	return new Intl.NumberFormat('de-DE', { maximumFractionDigits: 4 }).format(quantity);
}

/**
 * A label and its value, as the header and footer print them: "IBAN: DE…".
 *
 * @param {string} label
 * @param {unknown} value
 */
function pair(label, value) {
	const text = String(value ?? '').trim();
	return text === '' ? null : { label, value: text };
}

/**
 * Everything the printed invoice shows, already formatted.
 *
 * @param {any} invoice an issued invoice
 * @param {Labels} labels
 * @param {{ locale?: string }} [options] the dates' locale; the invoice's language's by default
 */
export function documentModel(
	invoice,
	labels,
	{ locale = localeOf(invoiceLanguage(invoice)) } = {}
) {
	invoice = upgradeInvoice(invoice);
	const totals = invoiceTotals(invoice);
	const currency = invoice.currency;
	const unit = moneyUnit(invoice);
	const money = (/** @type {string} */ amount) => formatMoney(amount, unit);
	const taxInEuroCents = vatInEuroCents(invoice, totals);
	const issuer = invoice.issuer ?? {};
	const customer = invoice.customer ?? {};
	const bank = issuer.bank ?? {};
	const register = issuer.register ?? {};
	// An issued invoice shows the addresses frozen with it; a draft shows what
	// issuing will freeze: only the address it is paid to, none in euros.
	const crypto =
		invoice.state === 'issued'
			? (issuer.crypto ?? {})
			: cryptoShown(String(currency), issuer.crypto);
	// An invoice paid before it was written asks for nothing: no due day, no
	// code to pay with, the day and the way it was paid instead.
	const paid = paidAtIssue(invoice);
	const due = paid ? '' : dueDay(invoice.issueDate, invoice.paymentTermsDays);
	const address = asLines([issuer.address]);

	const registerEntry = [register.court, register.number].filter(Boolean).join(', ');
	const reference = remittanceFor(invoice.number, labels);
	// Frozen with the invoice (`presentation.js`): an invoice issued in layout 1
	// says what it said, where it said it.
	const layout = layoutOf(invoice);
	const v2 = layout === 2;
	const classic = layout === CLASSIC;
	const title = invoice.cancels ? labels.titleCancellation : labels.title;
	const number = String(invoice.number ?? '');
	const contact = String(issuer.contactName ?? '').trim();
	/**
	 * When the service was rendered (§14 Abs. 4 Nr. 6 UStG): the day, or the
	 * period it ended.
	 *
	 * @type {[string, string][]}
	 */
	const delivery = !invoice.deliveryDate
		? []
		: invoice.deliveryFrom && invoice.deliveryFrom !== invoice.deliveryDate
			? [
					[
						labels.deliveryPeriod,
						formatPeriod(invoice.deliveryFrom, invoice.deliveryDate, labels.period ?? '', locale)
					]
				]
			: [[labels.deliveryDate, formatDay(invoice.deliveryDate, locale)]];
	// The classic layout names the currency once, with the total, and writes
	// every figure plain; the others put the sign behind each.
	const figure = (/** @type {string} */ amount) =>
		classic ? formatAmount(amount, unit) : money(amount);
	const inCurrency = (/** @type {string} */ label) => (classic ? `${label} ${currency}` : label);
	/**
	 * The account to transfer to, in the payment block where the sentence
	 * asks for the transfer (layout 2): a euro invoice with something to pay.
	 */
	const account =
		v2 &&
		!paid &&
		currency === VAT_CURRENCY &&
		String(bank.iban ?? '').trim() &&
		due &&
		BigInt(totals.due) > 0n
			? /** @type {{ label: string, value: string }[]} */ (
					[
						pair(labels.accountHolder, issuer.name),
						pair(labels.iban, formatIban(bank.iban)),
						pair(labels.bic, bank.bic),
						pair(labels.bank, bank.name)
					].filter(Boolean)
				)
			: [];

	/** That it is paid, how, and by which payment, for an invoice paid before it was written. */
	const paidText = paid
		? [
				(labels.paidTerms ?? '')
					.replace('{amount}', money(totals.gross))
					.replace('{date}', formatDay(paid.on, locale))
					.replace('{via}', paid.via),
				paid.reference ? (labels.paidReference ?? '').replace('{reference}', paid.reference) : ''
			]
				.filter(Boolean)
				.join(' ')
		: '';

	/**
	 * How to pay, in the classic layout: the usual sentence, with what somebody
	 * types into a transfer in bold. `own` says that the template's words
	 * (`## Zahlung`) may stand in for it: they speak of a transfer, so not on an
	 * invoice paid on a chain, nor on one already paid. A Storno asks for nothing.
	 *
	 * @returns {{ own: boolean, standard: string }}
	 */
	const classicPayment = () => {
		if (paid) return { own: false, standard: paidText };
		if (BigInt(totals.due) <= 0n) return { own: false, standard: '' };
		if (!due) return { own: false, standard: labels.paymentOnReceipt };
		const crypto = currencyOf(currency)?.kind === 'crypto';
		return {
			own: !crypto,
			standard: (crypto ? labels.paymentTermsCrypto : labels.paymentTerms)
				.replace('{amount}', `**${money(totals.due)}**`)
				.replace('{date}', `**${formatDay(due, locale)}**`)
				.replace('{number}', number ? `**${number}**` : '')
		};
	};

	/**
	 * The code a wallet scans, for an invoice in a crypto currency: the
	 * address, and for the currencies with a payment URI the amount too.
	 * Absent on a Storno and where the issuer named no address.
	 */
	const payCode = (() => {
		if (paid) return null;
		const code = cryptoPaymentCode({
			currency,
			network: invoice.network,
			unit,
			due: totals.due,
			crypto,
			label: issuer.name,
			message: reference
		});
		if (!code) return null;
		return {
			payload: code.payload,
			caption: labels.payCaption
				.replaceAll('{currency}', currency)
				.replaceAll('{network}', code.network),
			hint: code.withAmount ? labels.payHint : labels.payHintAddress,
			// The network is named with the address: sent on another chain,
			// the payment does not arrive.
			address: labels.payAddress
				.replace('{address}', code.address)
				.replace('{network}', code.network),
			to: code.address,
			network: code.network
		};
	})();

	/**
	 * The block top right in the classic layout, two details on a line where
	 * they belong together.
	 *
	 * @type {{ label: string, value: string, strong?: boolean }[][]}
	 */
	const classicHeader = /** @type {any[][]} */ ([
		[{ label: '', value: String(issuer.name ?? ''), strong: true }],
		[pair('', address.join(' · '))],
		[pair(labels.register, registerEntry)],
		[pair(labels.vatId, issuer.vatId) ?? pair(labels.taxNumber, issuer.taxNumber)],
		[pair(labels.email, issuer.email), pair(labels.phone, issuer.phone)],
		[pair(labels.web, issuer.web)]
	])
		.map((line) => line.filter(Boolean))
		.filter((line) => line.length > 0);

	/** @type {{ label: string, value: string, strong?: boolean }[]} */
	const company = /** @type {any[]} */ ([pair('', issuer.name)].filter(Boolean)).map((cell) =>
		classic ? { ...cell, strong: true } : cell
	);

	return {
		/** A PNG data URL, drawn top left, or '' when nobody uploaded one. */
		logo: String(issuer.logo ?? ''),
		/**
		 * The block top right: who is charging, and how to reach them.
		 *
		 * @type {{ label: string, value: string, strong?: boolean }[]}
		 */
		header: /** @type {{ label: string, value: string, strong?: boolean }[]} */ (
			(classic
				? classicHeader.flat()
				: v2
					? // Who is charging and how to reach them; the register and the
						// tax numbers are in the foot, once.
						[
							{ label: '', value: String(issuer.name ?? ''), strong: true },
							...address.map((line) => ({ label: '', value: line })),
							pair('', issuer.phone),
							pair('', issuer.email),
							pair('', issuer.web)
						]
					: [
							{ label: '', value: String(issuer.name ?? ''), strong: true },
							...address.map((line) => ({ label: '', value: line })),
							pair(labels.register, registerEntry),
							pair(labels.vatId, issuer.vatId),
							pair(labels.taxNumber, issuer.taxNumber),
							pair(labels.email, issuer.email),
							pair(labels.phone, issuer.phone),
							pair(labels.web, issuer.web)
						]
			).filter(Boolean)
		),
		/** The same block line by line, in the classic layout; [] otherwise. */
		headerLines: classic ? classicHeader : [],
		/** The line above the address field, as the post expects it. */
		sender: [issuer.name, ...address].filter(Boolean).join(' · '),
		/** Kept for the sender line and for anything that wants the raw block. */
		issuer: asLines([issuer.name, issuer.address, issuer.email]),
		/** The address field, as it goes into a window envelope. */
		recipient: asLines([
			customer.name,
			customer.address,
			customer.vatId && `${labels.vatId} ${customer.vatId}`
		]),
		/** 1, 2 or 3, as `presentation.js` says; the PDF draws by it. */
		layout,
		title,
		number,
		/** The title as layout 2 prints it: "Rechnung Nr. 2026-0001", or just "Rechnung" on a draft. */
		heading: number ? `${title} ${labels.numberPrefix ?? ''} ${number}`.replace(/ +/g, ' ') : title,
		/**
		 * What a draft says where an issued invoice has its number, so a preview
		 * or a printed draft is never taken for the invoice; '' once issued.
		 */
		draft: invoice.state === 'issued' ? '' : String(labels.draftMark ?? ''),
		/** Label/value pairs beside the title. */
		meta: /** @type {[string, string][]} */ (
			classic
				? [
						[labels.invoiceDate, formatDay(invoice.issueDate, locale)],
						// A Storno asks for nothing, so nothing falls due.
						...(due && BigInt(totals.due) > 0n ? [[labels.dueDate, formatDay(due, locale)]] : []),
						...delivery,
						...(customer.number ? [[labels.customerNumber, String(customer.number)]] : []),
						...(invoice.cancels ? [[labels.cancels, invoice.cancels]] : [])
					]
				: v2
					? [
							[labels.invoiceDate, formatDay(invoice.issueDate, locale)],
							// §14 Abs. 4 Nr. 6 UStG: when the service was rendered, where
							// the reader looks for the dates.
							...delivery,
							...(customer.number ? [[labels.customerNumber, String(customer.number)]] : []),
							...(due ? [[labels.dueDate, formatDay(due, locale)]] : []),
							...(invoice.cancels ? [[labels.cancels, invoice.cancels]] : []),
							...(contact ? [[labels.contact, contact]] : [])
						]
					: [
							[labels.invoiceDate, formatDay(invoice.issueDate, locale)],
							...(customer.number ? [[labels.customerNumber, String(customer.number)]] : []),
							...(due ? [[labels.dueDate, formatDay(due, locale)]] : []),
							...(invoice.cancels ? [[labels.cancels, invoice.cancels]] : [])
						]
		),
		columns: [
			labels.position,
			labels.description,
			labels.quantity,
			labels.unit,
			labels.unitPrice,
			labels.vat,
			labels.lineNet
		],
		/**
		 * One row per line: the figures, and underneath them whatever explains
		 * the line. Named rather than positional, because a row with a subtitle
		 * and four bullets under it is no longer a list of seven strings.
		 */
		rows: totals.lines.map((line, index) => ({
			position: String(index + 1),
			description: String(line.description ?? ''),
			subtitle: String(line.subtitle ?? '').trim(),
			details: (line.details ?? [])
				.map((/** @type {unknown} */ detail) => String(detail ?? '').trim())
				.filter(Boolean),
			quantity: formatQuantity(line.quantity),
			unit: String(line.unit ?? ''),
			unitPrice: formatAmount(line.unitPrice, unit),
			vat: invoice.taxMode === 'standard' ? `${line.vatRate} %` : '—',
			net: formatAmount(line.net, unit)
		})),
		/** The summing block, ending on the amount somebody has to pay. */
		// The rows stay plain and the note names the currency once, as the
		// template does; the sum carries the sign, because that is the figure
		// somebody looks for.
		totals: /** @type {{ label: string, value: string, strong?: boolean, due?: boolean }[]} */ ([
			// Lines of crypto, summed per asset: how much of it, and what those
			// lines come to — above the subtotal they are part of.
			...cryptoSubtotals(totals.lines).map((sum) => ({
				label: (labels.cryptoSubtotal ?? '')
					.replace('{quantity}', sum.quantity)
					.replaceAll('{asset}', sum.asset),
				value: figure(sum.net)
			})),
			{ label: labels.subtotal, value: figure(totals.net) },
			...(invoice.taxMode === 'standard'
				? totals.vatBreakdown.map((group) => ({
						label: labels.vatOf
							.replace('{rate}', String(group.rate))
							.replace('{base}', figure(group.taxable)),
						value: figure(group.tax)
					}))
				: []),
			{ label: inCurrency(labels.totalCurrency), value: figure(totals.gross), strong: true },
			...(paid
				? [
						{
							label: (labels.prepaid ?? '').replace('{date}', formatDay(paid.on, locale)),
							value: figure(`-${totals.prepaid}`)
						}
					]
				: []),
			{ label: inCurrency(labels.amountDue), value: figure(totals.due), due: true },
			// Art. 230 MwStSystRL, §16 Abs. 6 UStG: an invoice in another
			// currency states its VAT in euros too; the rate is in `rateNote`.
			...(taxInEuroCents === null
				? []
				: [
						{
							label: labels.vatInEuro,
							value: (classic ? formatAmount : formatMoney)(taxInEuroCents, VAT_CURRENCY)
						}
					])
		]),
		/** The rate the VAT in euros was taken at, by whose account and on which day. */
		rateNote:
			taxInEuroCents === null
				? ''
				: labels.rateNote
						.replace('{currency}', currency)
						.replace('{rate}', formatRate(invoice.eurRate.eurPerUnit))
						.replace('{source}', String(invoice.eurRate.source))
						.replace('{date}', formatDay(invoice.eurRate.date, locale)),
		/** The note the tax mode requires (`tax-modes.js`), with the provision of an exemption. */
		note: invoice.noteCode
			? String(labels[invoice.noteCode] ?? '').replace(
					'{reason}',
					String(invoice.taxExemption ?? '').trim()
				)
			: '',
		netNote: (labels.netNote ?? '').replace('{currency}', currency),
		/**
		 * When the service was rendered, under the table rather than in the
		 * head. §14 Abs. 4 Nr. 6 UStG asks for it on the invoice — the month is
		 * enough, the place is ours to choose — and without it the recipient's
		 * input-tax deduction is the thing at risk.
		 */
		deliveryNote:
			invoice.deliveryDate && layout === 1
				? `${labels.deliveryDate} ${formatDay(invoice.deliveryDate, locale)}`
				: '',
		payment: paid
			? paidText
			: due
				? // A crypto payment goes to an address, not to the account in the footer.
					(currencyOf(currency)?.kind === 'crypto'
						? labels.paymentTermsCrypto
						: account.length > 0
							? labels.paymentTermsAccount
							: labels.paymentTerms
					)
						.replace('{amount}', money(totals.due))
						.replace('{date}', formatDay(due, locale))
						.replace('{number}', String(invoice.number ?? ''))
				: labels.paymentOnReceipt,
		/**
		 * The transfer, as a banking app can read it. Absent where there is no
		 * IBAN to pay into, or nothing to pay — a Storno owes money the other
		 * way, and no credit transfer can carry that.
		 */
		giro: (() => {
			// EPC069-12 carries euros only; and an invoice already paid needs no transfer.
			if (currency !== VAT_CURRENCY || paid) return null;
			const payload = giroCodePayload({
				iban: bank.iban,
				bic: bank.bic,
				name: issuer.name,
				amountCents: Number(totals.due),
				reference
			});
			return payload ? { payload, caption: labels.giroCaption, hint: labels.giroHint } : null;
		})(),
		/** The code a wallet scans, for an invoice in a crypto currency. */
		payCode,
		/**
		 * The payment page a euro invoice can also be paid at in Bitcoin
		 * (Le-Space/invoice#88): the sentence, the link, and the caption under
		 * its code. Only where the invoice carries one — frozen at issuing, or
		 * on a draft the empty one issuing will fill in (`pending`, no link to
		 * draw yet). Never on a Storno or in another currency; an invoice
		 * without one is drawn exactly as before.
		 */
		payPage: paid ? null : payPageOf(invoice, labels),
		/** The account to transfer to, under the payment sentence (layout 2); [] otherwise. */
		account,
		/**
		 * The three lines every page carries at its foot; a line nobody filled
		 * in is left out rather than printed as a bare label.
		 *
		 * @type {{ label: string, value: string }[][]}
		 */
		footer: /** @type {{ label: string, value: string }[][]} */ (
			(v2
				? [
						// Layout 2 has the company in `footerColumns`; the addresses
						// paid to on a chain stay one line under them.
						[
							pair(labels.btc, crypto.btc),
							pair(labels.eth, crypto.eth),
							pair(labels.nym, crypto.nym),
							pair(labels.akt, crypto.akt)
						]
					]
				: [
						[
							...company,
							pair('', address.join(' · ')),
							pair(labels.email, issuer.email),
							pair(labels.phone, issuer.phone)
						],
						[
							pair(labels.managingDirector, register.managingDirector),
							pair(labels.registerCourt, registerEntry),
							pair(labels.vatId, issuer.vatId),
							pair(labels.taxNumber, issuer.taxNumber)
						],
						[
							pair(labels.bank, bank.name),
							pair(labels.iban, formatIban(bank.iban)),
							pair(labels.bic, bank.bic),
							pair(labels.accountHolder, issuer.name && bank.iban ? issuer.name : '')
						],
						[
							// As frozen: an invoice issued before showed every address the
							// settings had (NYM and Akash too); a new one only its own.
							pair(labels.btc, crypto.btc),
							pair(labels.eth, crypto.eth),
							pair(labels.nym, crypto.nym),
							pair(labels.akt, crypto.akt)
						]
					]
			)
				.map((line) => line.filter(Boolean))
				.filter((line) => line.length > 0)
		),
		/**
		 * The foot of layout 2, in columns: who the company is, where it is
		 * registered, its tax numbers. Nothing the header already says; an
		 * empty column is left out.
		 *
		 * @type {{ label: string, value: string }[][]}
		 */
		footerColumns: v2
			? /** @type {{ label: string, value: string }[][]} */ (
					[
						[pair('', issuer.name), pair(labels.managingDirector, register.managingDirector)],
						[
							pair(labels.registerCourt, register.court),
							pair(labels.registerNumber, register.number)
						],
						[pair(labels.vatId, issuer.vatId), pair(labels.taxNumber, issuer.taxNumber)]
					]
						.map((column) => column.filter(Boolean))
						.filter((column) => column.length > 0)
				)
			: [],
		freeText: String(invoice.notes ?? '').trim(),
		/** The wording from the template, filled in and ready to draw. */
		...renderTemplate(invoice, {
			number: String(invoice.number ?? ''),
			meta: /** @type {[string, string][]} */ ([
				[labels.invoiceDate, formatDay(invoice.issueDate, locale)],
				[labels.deliveryDate, formatDay(invoice.deliveryDate, locale)],
				...(due ? [[labels.dueDate, formatDay(due, locale)]] : [])
			]),
			totals: [{ label: labels.amountDue, value: money(totals.due), due: true }],
			payCode,
			paymentText: classic ? classicPayment() : null
		})
	};
}

/**
 * The payment page of a euro invoice, as the document shows it, or null.
 *
 * @param {any} invoice upgraded
 * @param {Labels} labels
 * @returns {{ sentence: string, url: string, caption: string, pending: string } | null}
 */
function payPageOf(invoice, labels) {
	const page = invoice.paymentPage;
	if (!page || typeof page !== 'object' || invoice.cancels || invoice.currency !== VAT_CURRENCY) {
		return null;
	}
	const url = typeof page.url === 'string' && /^https?:\/\//.test(page.url) ? page.url : '';
	// An issued invoice without a usable link shows none; a draft says that
	// issuing adds it.
	if (!url && invoice.state === 'issued') return null;
	return {
		sentence: String(labels.payPage ?? ''),
		url,
		caption: String(labels.payPageCaption ?? ''),
		pending: url ? '' : String(labels.payPagePending ?? '')
	};
}

/**
 * The template's blocks, with the invoice's own figures in them.
 *
 * @param {any} invoice
 * @param {any} model the parts of the model a placeholder can refer to
 */
function renderTemplate(invoice, model) {
	const { blocks } = parseTemplate(invoice.template ?? '');
	const context = templateContext(model, invoice);
	/** @type {string[]} */
	const missing = [];

	/** @param {string} name */
	const block = (name) => {
		const filled = fillPlaceholders(blocks[name] ?? '', context);
		missing.push(...filled.missing);
		return renderBlock(filled.text);
	};

	/** The payment block of the classic layout, [] in the others. */
	const payment = () => {
		if (!model.paymentText) return [];
		const own = model.paymentText.own ? block('payment') : [];
		return own.length > 0 ? own : renderBlock(model.paymentText.standard);
	};

	return {
		intro: block('intro'),
		paymentBlock: payment(),
		closing: block('closing'),
		missingPlaceholders: missing
	};
}
