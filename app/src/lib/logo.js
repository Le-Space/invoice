// The logo on an invoice: whatever somebody picks, kept as a small PNG.
//
// It is stored in the settings and copied into every invoice that is issued,
// so its size is bounded. Drawing it onto a canvas also turns an SVG or a WebP
// into something pdf-lib can embed, and white behind it leaves no transparency
// in the PDF of a ZUGFeRD (PDF/A-3b).

/** The longest side a logo is kept in, in pixels: sharp in print at 6 cm. */
export const LOGO_MAX_PIXELS = 600;
/** How long the kept PNG may be, as a data URL. */
export const LOGO_MAX_LENGTH = 400_000;

/**
 * The size an image is kept in: no side longer than `LOGO_MAX_PIXELS`, never
 * enlarged.
 *
 * @param {number} width
 * @param {number} height
 */
export function logoSize(width, height) {
	const scale = Math.min(1, LOGO_MAX_PIXELS / (Math.max(width, height) || 1));
	return {
		width: Math.max(1, Math.round(width * scale)),
		height: Math.max(1, Math.round(height * scale))
	};
}

/**
 * @param {File} file a PNG, JPEG, WebP or SVG
 * @returns {Promise<string>} a PNG as a data URL; rejects what is no image, or stays too large
 */
export async function logoFromFile(file) {
	const url = URL.createObjectURL(file);
	try {
		const image = new Image();
		image.src = url;
		await image.decode();
		// An SVG without a size of its own has none to scale; it is drawn square.
		const { width, height } = logoSize(
			image.naturalWidth || LOGO_MAX_PIXELS,
			image.naturalHeight || LOGO_MAX_PIXELS
		);
		const canvas = document.createElement('canvas');
		canvas.width = width;
		canvas.height = height;
		const context = canvas.getContext('2d');
		if (!context) throw new Error('no canvas');
		context.fillStyle = '#ffffff';
		context.fillRect(0, 0, width, height);
		context.drawImage(image, 0, 0, width, height);
		const png = canvas.toDataURL('image/png');
		if (png.length > LOGO_MAX_LENGTH) throw new Error('too large');
		return png;
	} finally {
		URL.revokeObjectURL(url);
	}
}
