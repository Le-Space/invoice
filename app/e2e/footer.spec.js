// The footer, after Le-Space/belege (app/e2e/consent-footer.spec.js) at
// a4a37f7: what is deployed, where its source is, and who offers it – on the
// first screen already, before any passkey.
import { test, expect } from '@playwright/test';

test('the footer names the release, the build and the source, and links imprint and privacy policy', async ({
	page
}) => {
	await page.goto('/');
	const footer = page.getByTestId('app-footer');
	await expect(footer).toBeVisible();

	const credit = footer.getByTestId('le-space-credit');
	await expect(credit).toHaveAttribute('href', 'https://le-space.de');
	await expect(credit).toHaveAccessibleName('Le Space');
	await expect(footer).toContainText('Gebaut mit');

	// The release: v0.1.0 on a tag, v0.1.0+3 after it, linked to its GitHub release.
	const release = footer.getByTestId('release');
	await expect(release).toHaveText(/^v\d+\.\d+\.\d+(\+\d+)?$/);
	await expect(release).toHaveAttribute(
		'href',
		/^https:\/\/github\.com\/Le-Space\/invoice\/releases\/tag\/v\d+\.\d+\.\d+$/
	);

	// The build: the commit's instant, UTC on hover and for machines, and the
	// commit in this repository.
	const stamp = footer.getByTestId('build-stamp');
	await expect(stamp).toContainText('Stand');
	const time = stamp.locator('time');
	await expect(time).toHaveAttribute('datetime', /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.000Z$/);
	await expect(time).toHaveAttribute('title', /^\d{4}-\d\d-\d\d \d\d:\d\d UTC$/);
	const commit = stamp.getByRole('link');
	await expect(commit).toHaveText(/^[0-9a-f]{7}$/);
	await expect(commit).toHaveAttribute(
		'href',
		/^https:\/\/github\.com\/Le-Space\/invoice\/commit\/[0-9a-f]{40}$/
	);

	const source = footer.getByTestId('source-link');
	await expect(source).toHaveText('Quellcode');
	await expect(source).toHaveAttribute('href', 'https://github.com/Le-Space/invoice');

	await expect(footer.getByTestId('privacy-link')).toHaveText('Datenschutzerklärung');
	await expect(footer.getByTestId('privacy-link')).toHaveAttribute(
		'href',
		'https://credits.le-space.de/datenschutz'
	);
	await expect(footer.getByTestId('imprint-link')).toHaveText('Impressum');
	await expect(footer.getByTestId('imprint-link')).toHaveAttribute(
		'href',
		'https://le-space.de/#impressum'
	);
});

test('the first page says how anybody checks that this is the published app', async ({ page }) => {
	await page.goto('/');
	const note = page.getByTestId('verify-note');
	await expect(note).toBeVisible();
	await expect(note).toContainText('Ist das die echte App? Prüf es nach.');
	const guide = note.getByTestId('verify-link');
	await expect(guide).toHaveAttribute(
		'href',
		'https://github.com/Le-Space/invoice/blob/main/docs/verify.de.md'
	);
	await expect(guide).toHaveAttribute('target', '_blank');
});
