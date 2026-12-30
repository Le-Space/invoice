/**
 * The classic layout (`CLASSIC` in presentation.js): the invoice as a small
 * company sends it, on one page where it fits.
 *
 * The logo top left and every detail of the company top right; the address
 * field where a window envelope expects it, the number large beside it with
 * the dates under it; the lines between rules, without a position; the sums
 * without a currency sign, which the total names once; the GiroCode with the
 * sentence that says how to pay; the company again at the foot of every page.
 * A letter and a closing are drawn only where the template has them.
 *
 * `document.js` decides what is said, this file where it stands.
 */

import { drawQrCode, embedLogo, encodable, linkTo, wrap } from './pdf-tools.js';

const A4 = { width: 595.28, height: 841.89 };
const LEFT = 56;
const RIGHT = 545;
const WIDTH = RIGHT - LEFT;
const TOP = 48;
/** What the foot of the page takes; nothing else is drawn below it. */
const BOTTOM = 84;
const SIZE = { tiny: 6.2, small: 7.2, body: 8.4, number: 10, due: 10.5 };
/** From one line of the body to the next. */
const LEADING = 12.6;
/** The least room between two columns. */
const GAP = 9;
/** How far a bullet's text sits in from its dash. */
const BULLET = 9;
/** Where the row of the lines' first text sits under the rule above it. */
const ROW = { above: 12.5, below: 7.5 };
const QR = 78;

/**
 * @param {{
 *   pdf: any, lib: typeof import('pdf-lib'), model: any,
 *   labels: Record<string, string>, named: string,
 *   fonts: { regular: any, bold: any, embedded: boolean }
 * }} context
 */
export async function drawClassic({ pdf, lib, model, labels, named, fonts }) {
	const { regular, bold, embedded } = fonts;
	const { rgb } = lib;
	const ink = rgb(0.11, 0.13, 0.15);
	const soft = rgb(0.36, 0.39, 0.44);
	const rule = rgb(0.55, 0.6, 0.65);
	const hair = rgb(0.78, 0.8, 0.83);
	const alarm = rgb(0.7, 0.16, 0.12);

	let page = pdf.addPage([A4.width, A4.height]);
	let y = A4.height - TOP;

	const shown = (/** @type {unknown} */ text) => encodable(text, embedded);
	const measure = (/** @type {unknown} */ text, size = SIZE.body, font = regular) =>
		font.widthOfTextAtSize(shown(text), size);
	/** Lines of `text` no wider than `width`; a URL breaks where one can. */
	const broken = (
		/** @type {string} */ text,
		/** @type {number} */ width,
		size = SIZE.body,
		font = regular
	) => wrap(shown(text), font, size, width, { urls: true });

	/**
	 * @param {unknown} text
	 * @param {{ x?: number, right?: number, center?: number, size?: number, font?: any, color?: any }} [options]
	 */
	const write = (
		text,
		{ x = LEFT, right, center, size = SIZE.body, font = regular, color = ink } = {}
	) => {
		const value = shown(text);
		if (value === '') return;
		const width = font.widthOfTextAtSize(value, size);
		const at = right !== undefined ? right - width : center !== undefined ? center - width / 2 : x;
		page.drawText(value, { x: at, y, size, font, color });
	};

	const line = (/** @type {number} */ at, x1 = LEFT, x2 = RIGHT, color = rule, thickness = 0.75) =>
		page.drawLine({ start: { x: x1, y: at }, end: { x: x2, y: at }, thickness, color });

	/**
	 * Labels in bold with their values, one after the other on one line.
	 *
	 * @param {{ label?: string, value: string, strong?: boolean }[]} cells
	 * @param {{ right?: number, center?: number, size: number, color?: any, strongColor?: any, between?: string }} options
	 */
	const writeCells = (
		cells,
		{ right, center, size, color = ink, strongColor = color, between }
	) => {
		const parts = cells.flatMap((cell, index) => [
			...(index > 0 ? [{ text: between ?? ' · ', font: regular, color }] : []),
			...(cell.label
				? [
						{ text: cell.label, font: bold, color: strongColor },
						{ text: ' ', font: regular, color }
					]
				: []),
			{
				text: cell.value,
				font: cell.strong ? bold : regular,
				color: cell.strong ? strongColor : color
			}
		]);
		const width = parts.reduce((sum, part) => sum + measure(part.text, size, part.font), 0);
		let x = right !== undefined ? right - width : center !== undefined ? center - width / 2 : LEFT;
		for (const part of parts) {
			write(part.text, { x, size, font: part.font, color: part.color });
			x += measure(part.text, size, part.font);
		}
	};

	/**
	 * Words with their font, broken into lines: bold is measured as bold, so a
	 * line ends where it is drawn to end.
	 *
	 * @param {{ text: string, bold: boolean }[]} runs
	 * @param {number} width
	 * @param {number} size
	 * @returns {{ text: string, font: any }[][]}
	 */
	const brokenRuns = (runs, width, size) => {
		/** @type {{ text: string, font: any }[][]} */
		const lines = [[]];
		let used = 0;
		for (const run of runs) {
			const font = run.bold ? bold : regular;
			// Words and the spaces between them, so a run that starts or ends
			// inside a word stays with it.
			for (const piece of shown(run.text).split(/(\s+)/).filter(Boolean)) {
				const pieces = /^\s+$/.test(piece) ? [' '] : broken(piece, width, size, font);
				for (const part of pieces) {
					const wide = font.widthOfTextAtSize(part, size);
					const current = lines[lines.length - 1];
					if (part === ' ' && current.length === 0) continue;
					if (part !== ' ' && used + wide > width && current.length > 0) {
						lines.push([]);
						used = 0;
					}
					lines[lines.length - 1].push({ text: part, font });
					used += wide;
				}
			}
		}
		return lines;
	};

	/**
	 * A block of the template: paragraphs and bullets.
	 *
	 * @param {any[]} block
	 * @param {{ x: number, width: number, draw?: boolean }} options `draw: false` only measures it
	 * @returns {number} its height
	 */
	const writeBlock = (block, { x, width, draw = true }) => {
		let height = 0;
		block.forEach((item, index) => {
			const indent = item.kind === 'bullet' ? BULLET : 0;
			const above = index === 0 ? 0 : item.gap ? 7 : 1.5;
			height += above;
			if (draw) y -= above;
			brokenRuns(item.runs, width - indent, SIZE.body).forEach((parts, at) => {
				height += LEADING;
				if (!draw) return;
				room(LEADING);
				if (indent && at === 0) write('–', { x });
				let cursor = x + indent;
				for (const part of parts) {
					write(part.text, { x: cursor, font: part.font });
					cursor += part.font.widthOfTextAtSize(part.text, SIZE.body);
				}
				y -= LEADING;
			});
		});
		return height;
	};

	/** A new page when the next block would run into the foot. */
	const room = (/** @type {number} */ needed) => {
		if (y - needed >= BOTTOM) return false;
		page = pdf.addPage([A4.width, A4.height]);
		y = A4.height - TOP;
		return true;
	};

	// The mark, top left, as wide as a wordmark needs and no taller than the
	// company's details beside it.
	const image = model.logo ? await embedLogo(pdf, model.logo) : null;
	if (image) {
		const scale = Math.min(150 / image.width, 60 / image.height);
		page.drawImage(image, {
			x: LEFT,
			y: A4.height - TOP + 7 - image.height * scale,
			width: image.width * scale,
			height: image.height * scale
		});
	}

	// Who is charging, top right.
	for (const cells of model.headerLines) {
		writeCells(cells, { right: RIGHT, size: SIZE.small + 0.4, between: '   ' });
		y -= 12.4;
	}

	// The address field, where a window envelope expects it.
	const field = Math.min(y - 22, A4.height - 170);
	y = field;
	write(broken(model.sender, 236, SIZE.tiny)[0], { size: SIZE.tiny, color: soft });
	line(y - 4.5, LEFT, 297, hair);
	y -= 21;
	for (const [index, text] of model.recipient.entries()) {
		for (const part of broken(text, 236, SIZE.body, index === 0 ? bold : regular)) {
			write(part, { font: index === 0 ? bold : regular });
			y -= 12.4;
		}
	}
	const addressEnd = y;

	// Beside it the number, large, and the dates: two columns, both to the right.
	y = field;
	const values = Math.max(
		measure(model.number, SIZE.number, bold),
		...model.meta.map((/** @type {[string, string]} */ [, value]) => measure(value))
	);
	const labelsEnd = RIGHT - values - 18;
	write(`${model.title}:`, { right: labelsEnd, size: SIZE.number, font: bold });
	write(model.number, { right: RIGHT, size: SIZE.number, font: bold });
	y -= 20;
	// Where the number goes, a draft says that it is one.
	if (model.draft) {
		write(model.draft, { right: RIGHT, font: bold, color: alarm });
		y -= 17;
	}
	for (const [label, value] of model.meta) {
		write(`${label}:`, { right: labelsEnd, color: soft });
		write(value, { right: RIGHT });
		y -= 16.5;
	}

	y = Math.min(y, addressEnd, field - 96) - 18;

	if (model.intro.length > 0) {
		writeBlock(model.intro, { x: LEFT, width: WIDTH });
		y -= 6;
	}

	// The lines. Every figure ends on its column's edge; the description gets
	// what the figures leave, so an amount in Ether never runs into the next.
	const [, description, ...headings] = model.columns;
	const keys = ['quantity', 'unit', 'unitPrice', 'vat', 'net'];
	const widths = keys.map((key, index) =>
		Math.max(
			measure(headings[index], SIZE.body, bold),
			...model.rows.map((/** @type {any} */ row) => measure(row[key]))
		)
	);
	/** @type {number[]} the right edge of each column of figures */
	const edges = [];
	let edge = RIGHT;
	for (let index = keys.length - 1; index >= 0; index -= 1) {
		edges[index] = edge;
		edge -= widths[index] + GAP;
	}
	const textWidth = edge - LEFT - 6;
	/** The unit reads from the left, beside its quantity. */
	const place = (/** @type {number} */ index) =>
		keys[index] === 'unit' ? { x: edges[index] - widths[index] } : { right: edges[index] };

	const heading = () => {
		line(y);
		y -= ROW.above + 1.5;
		write(description, { font: bold });
		headings.forEach((/** @type {string} */ text, /** @type {number} */ index) =>
			write(text, { ...place(index), font: bold })
		);
		y -= ROW.below + 1.5;
		line(y);
	};
	room(60);
	heading();

	for (const row of model.rows) {
		const title = broken(row.description, textWidth, SIZE.body, bold);
		const subtitle = row.subtitle
			? String(row.subtitle)
					.split('\n')
					.flatMap((part) => broken(part, textWidth, SIZE.small))
			: [];
		const details = row.details.map((/** @type {string} */ detail) =>
			broken(detail, textWidth - BULLET, SIZE.small)
		);
		const height =
			ROW.above +
			ROW.below +
			(title.length - 1) * LEADING +
			(subtitle.length + details.flat().length) * 10.6;
		if (room(Math.min(height, 260))) heading();

		y -= ROW.above;
		keys.forEach((key, index) => write(row[key], place(index)));
		title.forEach((text, index) => {
			if (index > 0) y -= LEADING;
			write(text, { font: bold });
		});
		for (const text of subtitle) {
			y -= 10.6;
			write(text, { size: SIZE.small, color: soft });
		}
		for (const detail of details) {
			detail.forEach((/** @type {string} */ text, /** @type {number} */ index) => {
				if (room(20)) heading();
				y -= 10.6;
				if (index === 0) write('–', { size: SIZE.small, color: soft });
				write(text, { x: LEFT + BULLET, size: SIZE.small, color: soft });
			});
		}
		y -= ROW.below;
		line(y);
	}

	y -= 11;
	write(model.netNote, { size: SIZE.small, color: soft });

	// The sums, to the right, under the figures they sum.
	const sums = model.totals.map((/** @type {any} */ total) => ({
		...total,
		size: total.due ? SIZE.due : SIZE.body,
		font: total.due || total.strong ? bold : regular
	}));
	const sumsLeft = Math.min(
		RIGHT - 250,
		...sums.map(
			(/** @type {any} */ sum) =>
				RIGHT - measure(sum.value, sum.size, sum.font) - 14 - measure(sum.label, sum.size, sum.font)
		)
	);
	room(24 + sums.length * 17);
	y -= 21;
	for (const sum of sums) {
		if (sum.strong) {
			line(y + 7.5, sumsLeft, RIGHT);
			y -= 5;
		}
		if (sum.due) y -= 2.5;
		write(sum.label, { x: sumsLeft, size: sum.size, font: sum.font });
		write(sum.value, { right: RIGHT, size: sum.size, font: sum.font });
		y -= 17;
	}

	// What the tax mode obliges the invoice to say, and what it says of its own.
	for (const text of [model.rateNote, model.note, model.freeText]) {
		if (!text) continue;
		y -= 4;
		for (const part of broken(text, WIDTH)) {
			room(LEADING);
			write(part);
			y -= LEADING;
		}
	}

	await payment();

	if (model.closing.length > 0) {
		// The closing stays together: no signature alone on a page.
		const height = writeBlock(model.closing, { x: LEFT, width: WIDTH, draw: false });
		room(Math.min(height + 14, 400));
		y -= 14;
		writeBlock(model.closing, { x: LEFT, width: WIDTH });
	}

	foot();

	/** The code to scan, and beside it how to pay. */
	async function payment() {
		const scan = model.giro ?? model.payCode;
		const link = model.payPage;
		const x = scan ? LEFT + QR + 18 : LEFT;
		// A payment page (Le-Space/invoice#88) has its code at the right edge.
		const width = RIGHT - x - (link?.url ? QR + 18 : 0);
		if (!scan && !link && model.paymentBlock.length === 0) return;
		const text = writeBlock(model.paymentBlock, { x, width, draw: false });
		room(Math.max(scan || link?.url ? QR + 18 : 0, text + (scan ? 30 : 0) + (link ? 34 : 0)) + 14);
		y -= 14;
		const top = y;
		let lowest = y;
		const code = async (
			/** @type {string} */ payload,
			/** @type {string} */ caption,
			/** @type {number} */ left
		) => {
			await drawQrCode(page, payload, { x: left, top: top + 8, size: QR, ink });
			y = top + 8 - QR - 10;
			write(caption, { center: left + QR / 2, size: SIZE.small, font: bold, color: soft });
			lowest = Math.min(lowest, y - 8);
			y = top;
		};
		if (scan) await code(scan.payload, scan.caption, LEFT);
		if (link?.url) await code(link.url, link.caption, RIGHT - QR);

		writeBlock(model.paymentBlock, { x, width });
		const small = (/** @type {string} */ value, font = regular, color = soft) => {
			for (const part of broken(value, width, SIZE.small, font)) {
				write(part, { x, size: SIZE.small, font, color });
				y -= 10.6;
			}
		};
		// The address written out, for whoever types rather than scans.
		if (model.payCode) small(model.payCode.address, bold, ink);
		if (scan) {
			y -= 2;
			small(scan.hint);
		}
		if (link) {
			y -= 4;
			writeBlock([{ kind: 'paragraph', runs: [{ text: link.sentence, bold: false }] }], {
				x,
				width
			});
			for (const part of broken(link.url || link.pending, width, SIZE.small, bold)) {
				write(part, { x, size: SIZE.small, font: link.url ? bold : regular });
				if (link.url) {
					const end = x + measure(part, SIZE.small, bold);
					linkTo(pdf, lib, page, link.url, [x, y - 2, end, y + SIZE.small]);
				}
				y -= 10.6;
			}
		}
		y = Math.min(y, lowest);
	}

	/** The foot of every page, once the number of pages is known. */
	function foot() {
		const pages = pdf.getPages();
		pages.forEach((/** @type {any} */ sheet, /** @type {number} */ index) => {
			page = sheet;
			line(BOTTOM - 14, LEFT, RIGHT, hair);
			y = BOTTOM - 26;
			for (const cells of model.footer) {
				// A line too long for the page is written smaller, never cut off.
				const wide = cells.reduce(
					(/** @type {number} */ sum, /** @type {any} */ cell) =>
						sum +
						measure(`${cell.label} `, SIZE.tiny, bold) +
						measure(`${cell.value} · `, SIZE.tiny, cell.strong ? bold : regular),
					0
				);
				writeCells(cells, {
					center: A4.width / 2,
					size: SIZE.tiny * Math.min(1, WIDTH / wide),
					color: soft
				});
				y -= 9.4;
			}
			const which = (labels.page ?? 'Seite {page} von {pages}')
				.replace('{page}', String(index + 1))
				.replace('{pages}', String(pages.length));
			write(`${which} · ${named}`, { center: A4.width / 2, size: SIZE.tiny, color: soft });
		});
	}
}
