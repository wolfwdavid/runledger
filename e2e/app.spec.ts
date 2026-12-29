import { expect, test, type Page } from '@playwright/test';

let failedResponses: string[];
let consoleErrors: string[];
let offOriginRequests: string[];

test.beforeEach(({ page, baseURL }) => {
	const origin = new URL(baseURL ?? '').origin + '/';
	failedResponses = [];
	consoleErrors = [];
	offOriginRequests = [];
	page.on('response', (response) => {
		if (response.status() >= 400) failedResponses.push(`${response.status()} ${response.url()}`);
	});
	page.on('console', (message) => {
		if (message.type() === 'error') consoleErrors.push(message.text());
	});
	page.on('request', (request) => {
		if (!request.url().startsWith(origin)) offOriginRequests.push(request.url());
	});
});

test.afterEach(() => {
	expect(failedResponses).toEqual([]);
	expect(consoleErrors).toEqual([]);
	expect(offOriginRequests).toEqual([]);
});

// Body rows of a table found by its caption, as lists of cell texts.
async function rows(page: Page, caption: string): Promise<string[][]> {
	return page
		.getByRole('table', { name: caption })
		.locator('tbody tr')
		.evaluateAll((trs) =>
			trs.map((tr) =>
				[...tr.querySelectorAll('th, td')].map((cell) => (cell.textContent ?? '').trim())
			)
		);
}

const id = (index: number) => 'r' + String(index).padStart(3, '0');

test('loads under the base path with the invented-data notice', async ({ page }) => {
	await page.goto('./');
	expect(new URL(page.url()).pathname).toBe('/runledger/');
	await expect(page.locator('h1')).toHaveText('Model registry');
	await expect(page.getByText('All data on this page is invented.')).toBeVisible();
});

test('every run is listed with stage, configuration and headline metrics', async ({ page }) => {
	await page.goto('./');
	const table = page.getByRole('table', { name: 'Runs' });
	await expect(table.locator('thead th')).toHaveText([
		'Run',
		'Stage',
		'Evaluation set',
		'Learning rate',
		'Batch size',
		'Layers',
		'Overall accuracy',
		'p50 latency',
		'p95 latency'
	]);
	const body = await rows(page, 'Runs');
	expect(body).toHaveLength(61);
	expect(body.map((row) => row[0])).toEqual(body.map((_, index) => id(index)));
	expect(body.map((row) => row[1])).toEqual(
		body.map((_, index) => (index === 0 ? 'production' : 'candidate'))
	);
	for (const row of body) {
		expect(row).toHaveLength(9);
		expect(row[2]).toMatch(/^v[23]$/);
		expect(row[3]).toMatch(/^0\.\d{6}$/);
		expect(row[4]).toMatch(/^\d+$/);
		expect(row[5]).toMatch(/^\d+$/);
		expect(row[6]).toMatch(/^\d{2}\.\d{2}%$/);
		expect(row[7]).toMatch(/^\d+ ms$/);
		expect(row[8]).toMatch(/^\d+ ms$/);
		for (const cell of row) expect(cell).not.toMatch(/NaN|undefined|null/);
	}
});

test('the registry is the same after a reload', async ({ page }) => {
	await page.goto('./');
	const before = await rows(page, 'Runs');
	expect(before).toHaveLength(61);
	await page.reload();
	expect(await rows(page, 'Runs')).toEqual(before);
});

test('no fault kind is shown', async ({ page }) => {
	await page.goto('./');
	await expect(page.locator('body')).not.toHaveText(
		/slice-regression|latency-blowup|too-few-samples|stale-eval-set/i
	);
	const headers = await page.getByRole('table', { name: 'Runs' }).locator('thead th').allTextContents();
	expect(headers.filter((header) => /fault/i.test(header))).toEqual([]);
});
