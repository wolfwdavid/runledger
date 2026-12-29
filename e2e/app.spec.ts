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
	await ready(page);
	await decide(page, 'r001');
	await expect(page.locator('body')).not.toHaveText(
		/slice-regression|latency-blowup|too-few-samples|stale-eval-set/i
	);
	const headers = await page.getByRole('table', { name: 'Runs' }).locator('thead th').allTextContents();
	expect(headers.filter((header) => /fault/i.test(header))).toEqual([]);
});

async function ready(page: Page) {
	await page.goto('./');
	await page.locator('form[data-ready]').waitFor();
}

// Chooses a candidate, asks for the decision and returns its heading text.
async function decide(page: Page, runId: string): Promise<string> {
	await page.getByLabel('Candidate', { exact: true }).selectOption(runId);
	await page.getByRole('button', { name: 'Evaluate candidate' }).click();
	const heading = page.getByRole('heading', { name: new RegExp(`^Decision for ${runId}:`) });
	await heading.waitFor();
	return (await heading.textContent()) ?? '';
}

const focusOutline = (page: Page) =>
	page.evaluate(() => {
		const style = getComputedStyle(document.activeElement ?? document.body);
		return [style.outlineStyle, style.outlineWidth];
	});

test('the default policy is on the page', async ({ page }) => {
	await page.goto('./');
	const body = await rows(page, 'Default promotion policy');
	expect(body.map((row) => row[1])).toEqual(['90.40%', '2.0 noise bands', '150 ms', '400', 'v3']);
});

test('a decision from the keyboard alone', async ({ page }) => {
	await ready(page);
	const focusedId = () => page.evaluate(() => document.activeElement?.id ?? '');
	for (let presses = 0; presses < 10 && (await focusedId()) !== 'candidate'; presses++) {
		await page.keyboard.press('Tab');
	}
	expect(await focusedId()).toBe('candidate');
	expect(await focusOutline(page)).toEqual(['solid', '3px']);

	await page.keyboard.press('ArrowDown');
	await page.keyboard.press('ArrowDown');
	await expect(page.locator('#candidate')).toHaveValue('r002');
	await page.keyboard.press('Tab');
	await expect(page.getByRole('button', { name: 'Evaluate candidate' })).toBeFocused();
	expect(await focusOutline(page)).toEqual(['solid', '3px']);
	await page.keyboard.press('Enter');

	await expect(
		page.getByRole('heading', { name: /^Decision for r002: (Pass|Block)$/ })
	).toBeVisible();
	const checks = page.getByRole('table', { name: 'Checks' });
	await expect(checks.locator('thead th')).toHaveText([
		'Check',
		'Measured',
		'Threshold',
		'Outcome'
	]);
	expect(await rows(page, 'Checks')).toHaveLength(10);
	await expect(page.getByRole('status')).toHaveCount(1);
	await expect(page.getByRole('status')).toHaveText(/^(r002 passes the gate\.|r002 is blocked\.)/);
});

test('evaluating with no candidate chosen is announced as an error', async ({ page }) => {
	await ready(page);
	await page.getByRole('button', { name: 'Evaluate candidate' }).click();
	await expect(page.getByRole('status')).toHaveText('Choose a candidate first.');
	await expect(page.getByRole('heading', { name: /^Decision for/ })).toHaveCount(0);
});

test("every candidate's decision is complete and consistent", async ({ page }) => {
	test.slow();
	await ready(page);
	const registry = await rows(page, 'Runs');
	for (let index = 1; index <= 60; index++) {
		const runId = id(index);
		const heading = await decide(page, runId);
		const checks = await rows(page, 'Checks');
		expect(checks, runId).toHaveLength(10);
		const names = checks.map((row) => row[0]);
		expect(names[0]).toBe('Overall accuracy');
		for (const name of names.slice(1, 7)) expect(name).toMatch(/^Slice /);
		expect(names.slice(7)).toEqual([
			'Latency (p95)',
			'Smallest slice sample count',
			'Evaluation set'
		]);
		const outcomes = checks.map((row) => row[3]);
		for (const outcome of outcomes) expect(outcome).toMatch(/^(Pass|Fail|Cannot be computed)/);
		expect(heading.endsWith('Block'), runId).toBe(
			outcomes.some((outcome) => !outcome.startsWith('Pass'))
		);
		for (const row of checks.slice(1, 7)) expect(row[1]).toContain('noise band');
		for (const cell of checks.flat()) expect(cell).not.toMatch(/NaN|Infinity|undefined|null/);
		// From the data and the rule alone: a run evaluated on the old set cannot pass.
		if (registry[index][2] === 'v2') {
			expect(heading.endsWith('Block'), runId).toBe(true);
			expect(checks[9][3]).toMatch(/^Fail/);
		}
	}
});

test('the status region is the only one', async ({ page }) => {
	await ready(page);
	await expect(page.getByRole('status')).toHaveCount(1);
	await decide(page, 'r001');
	await expect(page.getByRole('status')).toHaveCount(1);
});
