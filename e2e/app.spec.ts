import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import type { Results } from '../src/lib/core/report.ts';
import { checkCells } from '../src/lib/ui/checks.ts';
import { percent } from '../src/lib/ui/format.ts';
import { CHECK_NAMES, KIND_NAMES, ratioText } from '../src/lib/ui/report-text.ts';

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
		'p95 latency',
		'Derived from'
	]);
	const body = await rows(page, 'Runs');
	expect(body).toHaveLength(61);
	expect(body.map((row) => row[0])).toEqual(body.map((_, index) => id(index)));
	expect(body.map((row) => row[1])).toEqual(
		body.map((_, index) => (index === 0 ? 'production' : 'candidate'))
	);
	for (const row of body) {
		expect(row).toHaveLength(10);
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

async function readyReport(page: Page) {
	await page.goto('./report');
	await page.locator('section[data-ready]').waitFor();
}

// The committed results file, read from disk: the page must show exactly these counts.
const committed = () =>
	JSON.parse(
		readFileSync(fileURLToPath(new URL('../src/lib/data/results.json', import.meta.url)), 'utf8')
	) as Results;

test('the registry and the gate report link to each other', async ({ page }) => {
	await ready(page);
	const nav = page.getByRole('navigation', { name: 'Pages' });
	await nav.getByRole('link', { name: 'Gate report', exact: true }).click();
	await page.locator('section[data-ready]').waitFor();
	expect(new URL(page.url()).pathname).toBe('/runledger/report');
	await expect(page.locator('h1')).toHaveText('Gate report');
	await expect(page.getByText('All data on this page is invented.')).toBeVisible();
	await nav.getByRole('link', { name: 'Registry', exact: true }).click();
	await page.locator('form[data-ready]').waitFor();
	expect(new URL(page.url()).pathname).toBe('/runledger/');
});

test('planted-fault counts equal the committed results file', async ({ page }) => {
	const { kinds, faults } = committed();
	await readyReport(page);
	const caption = 'Planted faults under the default policy';
	const table = page.getByRole('table', { name: caption });
	await expect(table.locator('thead th')).toHaveText([
		'Fault kind',
		'Caught',
		'Blocked for another reason',
		'Passed the gate'
	]);
	const line = (
		name: string,
		entry: { planted: number; caught: number; blockedOtherReason: number; passed: number }
	) => [
		name,
		ratioText({ count: entry.caught, of: entry.planted }),
		ratioText({ count: entry.blockedOtherReason, of: entry.planted }),
		ratioText({ count: entry.passed, of: entry.planted })
	];
	expect(await rows(page, caption)).toEqual([
		...kinds.map((entry) => line(KIND_NAMES[entry.kind], entry)),
		line('All planted faults', faults)
	]);
	await expect(table.locator('tbody tr > th[scope="row"]:first-child')).toHaveCount(
		kinds.length + 1
	);
});

test('clean-candidate counts equal the committed results file', async ({ page }) => {
	const { clean } = committed();
	await readyReport(page);
	const caption = 'Clean candidates under the default policy';
	await expect(page.getByRole('table', { name: caption }).locator('thead th')).toHaveText([
		'Result',
		'Candidates'
	]);
	expect(await rows(page, caption)).toEqual([
		['Wrongly blocked', ratioText({ count: clean.blocked, of: clean.candidates })],
		['Passed the gate', ratioText({ count: clean.passed, of: clean.candidates })]
	]);
});

test('the page says what is caught by construction, and the definitions are one click away', async ({
	page
}) => {
	await readyReport(page);
	await expect(page.getByText(/^A stale evaluation set is caught by construction:/)).toBeVisible();
	const definition = page.locator('dt', { hasText: 'Blocked for another reason' });
	await expect(definition).toBeHidden();
	await page.locator('summary', { hasText: 'What these counts mean' }).click();
	await expect(definition).toBeVisible();
});

test('the registry still shows no fault kind after the report was visited', async ({ page }) => {
	await readyReport(page);
	await page
		.getByRole('navigation', { name: 'Pages' })
		.getByRole('link', { name: 'Registry', exact: true })
		.click();
	await page.locator('form[data-ready]').waitFor();
	const text = (await page.getByRole('table', { name: 'Runs' }).textContent()) ?? '';
	expect(text.length).toBeGreaterThan(0);
	for (const [kind, name] of Object.entries(KIND_NAMES)) {
		expect(text).not.toContain(kind);
		expect(text).not.toContain(name);
	}
});

type Entry = Results['missed'][number];

// One list of the report: its count sentence, then a heading and a checks table per entry, in
// file order. Returns the outcome cells of each table.
async function list(
	page: Page,
	title: string,
	sentence: string,
	entries: Entry[]
): Promise<string[][]> {
	const region = page.getByRole('region', { name: title, exact: true });
	await expect(region.getByRole('heading', { level: 2 })).toHaveText(title);
	await expect(region.getByText(sentence, { exact: true })).toBeVisible();
	await expect(region.getByRole('heading', { level: 3 })).toHaveCount(entries.length);
	await expect(region.getByRole('table')).toHaveCount(entries.length);
	await expect(region.getByText('None.', { exact: true })).toHaveCount(entries.length ? 0 : 1);
	expect(await region.getByRole('heading', { level: 3 }).allTextContents()).toEqual(
		entries.map(
			(entry) =>
				`${entry.runId}: ${entry.kind === 'none' ? 'no planted fault' : KIND_NAMES[entry.kind]}`
		)
	);
	const outcomes: string[][] = [];
	for (const entry of entries) {
		const caption = `Checks for ${entry.runId}`;
		await expect(
			region.getByRole('table', { name: caption, exact: true }).locator('thead th')
		).toHaveText(['Check', 'Measured', 'Threshold', 'Outcome']);
		const body = await rows(page, caption);
		expect(body, entry.runId).toEqual(entry.checks.map(checkCells));
		outcomes.push(body.map((row) => row[3]));
	}
	return outcomes;
}

test('planted faults that passed equal the committed results file', async ({ page }) => {
	const { faults, missed } = committed();
	await readyReport(page);
	const outcomes = await list(
		page,
		'Planted faults that passed the gate',
		`${ratioText({ count: faults.passed, of: faults.planted })} planted faults passed the gate.`,
		missed
	);
	for (const cells of outcomes) {
		expect(cells.length).toBeGreaterThan(0);
		for (const cell of cells) expect(cell).toBe('Pass');
	}
});

test('planted faults blocked for another reason equal the committed results file', async ({
	page
}) => {
	const { faults, otherReason } = committed();
	await readyReport(page);
	const outcomes = await list(
		page,
		'Planted faults blocked for another reason',
		`${ratioText({ count: faults.blockedOtherReason, of: faults.planted })} planted faults were blocked while the check for their own fault passed. They are not counted as caught.`,
		otherReason
	);
	for (const cells of outcomes) {
		expect(cells.some((cell) => !cell.startsWith('Pass'))).toBe(true);
	}
});

test('wrongly blocked clean candidates equal the committed results file', async ({ page }) => {
	const { clean, falseBlocks } = committed();
	await readyReport(page);
	const outcomes = await list(
		page,
		'Clean candidates wrongly blocked',
		`${ratioText({ count: clean.blocked, of: clean.candidates })} clean candidates were blocked.`,
		falseBlocks
	);
	for (const cells of outcomes) {
		expect(cells.length).toBeGreaterThan(0);
		for (const cell of cells) expect(cell.startsWith('Pass')).toBe(false);
	}
});

test('the checks that blocked clean candidates equal the committed results file', async ({
	page
}) => {
	const { clean, cleanBlockedByCheck } = committed();
	await readyReport(page);
	const caption = 'Checks that blocked clean candidates';
	await expect(page.getByRole('table', { name: caption }).locator('thead th')).toHaveText([
		'Check',
		'Clean candidates it blocked'
	]);
	const body = await rows(page, caption);
	expect(body).toHaveLength(5);
	expect(body).toEqual(
		cleanBlockedByCheck.map((entry) => [
			CHECK_NAMES[entry.check],
			ratioText({ count: entry.count, of: clean.candidates })
		])
	);
	await expect(
		page.getByText('A candidate blocked by two checks is counted in both rows.')
	).toBeVisible();
});

test('the floor paragraph is built from the results file', async ({ page }) => {
	const { production, policy } = committed();
	await readyReport(page);
	await expect(
		page.getByText(
			`The production run ${production.id} scores ${percent(production.overallBp)} overall, ` +
				`${production.overallBp - policy.minOverallBp} bp above the policy's floor of ` +
				`${percent(policy.minOverallBp)}.`
		)
	).toBeVisible();
	await expect(
		page.getByText(
			'The floor was fixed before any run was measured and was not moved afterwards. A clean ' +
				'candidate that scores a little lower than production can fall below it; the first row ' +
				'of the table above counts the clean candidates the overall accuracy check blocked.'
		)
	).toBeVisible();
});

test('the report lists agree with the registry', async ({ page }) => {
	const { missed, otherReason, falseBlocks } = committed();
	await ready(page);
	const expected: [Entry[], string][] = [
		[missed, 'Pass'],
		[otherReason, 'Block'],
		[falseBlocks, 'Block']
	];
	for (const [entries, outcome] of expected) {
		if (entries.length === 0) continue;
		const heading = await decide(page, entries[0].runId);
		expect(heading.endsWith(outcome), entries[0].runId).toBe(true);
	}
});

test('one status region on the report page', async ({ page }) => {
	await readyReport(page);
	await expect(page.getByRole('status')).toHaveCount(1);
	await expect(page.getByRole('status')).toHaveText('');
});

// Walks the candidates upwards until one's decision ends as asked, and returns its id.
async function firstWith(page: Page, ending: 'Pass' | 'Block'): Promise<string> {
	for (let index = 1; index <= 60; index++) {
		if ((await decide(page, id(index))).endsWith(ending)) return id(index);
	}
	throw new Error(`No candidate's decision ends with ${ending}.`);
}

const logRows = (page: Page) => rows(page, 'Transition log');

const stageOf = async (page: Page, runId: string) =>
	(await rows(page, 'Runs')).find((row) => row[0] === runId)?.[1];

// Moves the first passing candidate to staging and then to production, and returns its id.
async function promote(page: Page): Promise<string> {
	const runId = await firstWith(page, 'Pass');
	await page.getByRole('button', { name: `Move ${runId} to staging` }).click();
	await expect(page.getByRole('status')).toHaveText(`${runId} moved to staging.`);
	await decide(page, runId);
	await page.getByRole('button', { name: `Move ${runId} to production` }).click();
	await expect(page.getByRole('status')).toHaveText(
		`${runId} moved to production. r000 archived.`
	);
	return runId;
}

test('a blocked candidate is refused with its reasons', async ({ page }) => {
	await ready(page);
	const runId = await firstWith(page, 'Block');
	const notPassed = (await rows(page, 'Checks')).filter((row) => !row[3].startsWith('Pass')).length;
	expect(notPassed).toBeGreaterThan(0);
	await page.getByRole('button', { name: `Move ${runId} to staging` }).click();
	const message = `${runId} cannot move to staging: ${notPassed} of 10 checks did not pass against the production run r000.`;
	await expect(page.getByRole('status')).toHaveText(message);
	await expect(page.locator('main p').filter({ hasText: message })).toBeVisible();
	expect(await rows(page, 'Checks')).toHaveLength(10);
	expect(await stageOf(page, runId)).toBe('candidate');
	await expect(page.getByText('No transitions yet.', { exact: true })).toBeVisible();
	await expect(page.getByRole('table', { name: 'Transition log' })).toHaveCount(0);
});

test('a passing candidate moves to staging and to production', async ({ page }) => {
	await ready(page);
	const runId = await firstWith(page, 'Pass');
	const toStaging = page.getByRole('button', { name: `Move ${runId} to staging` });
	await page.keyboard.press('Tab');
	await expect(toStaging).toBeFocused();
	expect(await focusOutline(page)).toEqual(['solid', '3px']);
	await page.keyboard.press('Enter');
	await expect(page.getByRole('status')).toHaveText(`${runId} moved to staging.`);
	expect(await logRows(page)).toEqual([['1', runId, 'candidate', 'staging', 'Pass']]);
	expect(await stageOf(page, runId)).toBe('staging');
	await expect(page.getByRole('heading', { name: /^Decision for/ })).toHaveCount(0);

	await decide(page, runId);
	await page.getByRole('button', { name: `Move ${runId} to production` }).click();
	await expect(page.getByRole('status')).toHaveText(
		`${runId} moved to production. r000 archived.`
	);
	const log = await logRows(page);
	expect(log).toHaveLength(3);
	expect(log[1]).toEqual(['2', runId, 'staging', 'production', 'Pass']);
	expect(log[2]).toEqual(['3', 'r000', 'production', 'archived', 'Not applicable (replaced)']);
	expect(await stageOf(page, 'r000')).toBe('archived');
	expect(await stageOf(page, runId)).toBe('production');
	await expect(
		page.getByText(`The candidate is compared with the production run ${runId}.`)
	).toBeVisible();
	await expect(page.locator(`#candidate option[value="${runId}"]`)).toHaveCount(0);
	await expect(page.locator('#candidate option')).toHaveCount(60);
});

test('rollback restores the previous production model as new entries', async ({ page }) => {
	await ready(page);
	const runId = await promote(page);
	const before = await logRows(page);
	expect(before).toHaveLength(3);
	const rollBack = page.getByRole('button', { name: 'Roll back production' });
	await rollBack.click();
	await expect(page.getByRole('status')).toHaveText(
		`Rolled back: r000 is production again. ${runId} archived.`
	);
	const after = await logRows(page);
	expect(after).toHaveLength(5);
	expect(after.slice(0, 3)).toEqual(before);
	expect(after[3]).toEqual(['4', runId, 'production', 'archived', 'Not applicable (rollback)']);
	expect(after[4]).toEqual(['5', 'r000', 'archived', 'production', 'Not applicable (rollback)']);
	expect(await stageOf(page, 'r000')).toBe('production');
	expect(await stageOf(page, runId)).toBe('archived');

	await rollBack.click();
	await expect(page.getByRole('status')).toHaveText(
		'There is no earlier production model to roll back to.'
	);
	expect(await logRows(page)).toEqual(after);
});

test('the log is lost on reload, and the page says so', async ({ page }) => {
	await ready(page);
	await expect(
		page.getByText('The log is held in memory and is lost when the page is reloaded.')
	).toBeVisible();
	await expect(
		page.getByText(
			'Entries are never edited or removed: a rollback adds entries. A refused move changes nothing and is not logged. A rollback is not gated. Promotion always uses the default policy.'
		)
	).toBeVisible();
	const runId = await firstWith(page, 'Pass');
	await page.getByRole('button', { name: `Move ${runId} to staging` }).click();
	await expect(page.getByRole('status')).toHaveText(`${runId} moved to staging.`);
	expect(await logRows(page)).toHaveLength(1);
	await page.reload();
	await page.locator('form[data-ready]').waitFor();
	await expect(page.getByText('No transitions yet.', { exact: true })).toBeVisible();
	expect(await stageOf(page, runId)).toBe('candidate');
});

test('filter by stage', async ({ page }) => {
	await ready(page);
	const stage = page.getByLabel('Stage', { exact: true });
	await expect(stage.locator('option')).toHaveText([
		'All stages',
		'candidate',
		'staging',
		'production',
		'archived'
	]);
	await expect(page.getByText('Showing 61 of 61 runs.', { exact: true })).toBeVisible();

	await stage.selectOption({ label: 'production' });
	await expect(page.getByRole('status')).toHaveText('Showing 1 of 61 runs.');
	await expect(page.locator('main p').filter({ hasText: 'Showing 1 of 61 runs.' })).toBeVisible();
	expect((await rows(page, 'Runs')).map((row) => row[0])).toEqual(['r000']);

	await stage.selectOption({ label: 'staging' });
	await expect(page.getByRole('status')).toHaveText('Showing 0 of 61 runs.');
	expect(await rows(page, 'Runs')).toHaveLength(0);

	await stage.selectOption({ label: 'All stages' });
	await expect(page.getByRole('status')).toHaveText('Showing 61 of 61 runs.');
	expect(await rows(page, 'Runs')).toHaveLength(61);
});

test('sort by a headline metric', async ({ page }) => {
	await ready(page);
	const original = await rows(page, 'Runs');
	const sort = page.getByLabel('Sort by', { exact: true });
	await expect(sort.locator('option')).toHaveText([
		'Run id',
		'Overall accuracy, highest first',
		'p95 latency, lowest first'
	]);

	await sort.selectOption({ label: 'Overall accuracy, highest first' });
	await expect(page.getByRole('status')).toHaveText('Showing 61 of 61 runs.');
	const byAccuracy = await rows(page, 'Runs');
	expect(byAccuracy).toHaveLength(61);
	expect(byAccuracy).not.toEqual(original);
	for (let index = 1; index < byAccuracy.length; index++) {
		const [above, below] = [byAccuracy[index - 1], byAccuracy[index]];
		expect(parseFloat(above[6]), below[0]).toBeGreaterThanOrEqual(parseFloat(below[6]));
		if (above[6] === below[6]) expect(above[0] < below[0], below[0]).toBe(true);
	}

	await sort.selectOption({ label: 'p95 latency, lowest first' });
	await expect(page.getByRole('status')).toHaveText('Showing 61 of 61 runs.');
	const byLatency = await rows(page, 'Runs');
	expect(byLatency).toHaveLength(61);
	for (let index = 1; index < byLatency.length; index++) {
		const [above, below] = [byLatency[index - 1], byLatency[index]];
		expect(parseInt(above[8]), below[0]).toBeLessThanOrEqual(parseInt(below[8]));
		if (above[8] === below[8]) expect(above[0] < below[0], below[0]).toBe(true);
	}

	await sort.selectOption({ label: 'Run id' });
	await expect(page.getByRole('status')).toHaveText('Showing 61 of 61 runs.');
	expect(await rows(page, 'Runs')).toEqual(original);
});

test('a candidate links to the run it was derived from', async ({ page }) => {
	await ready(page);
	const body = await rows(page, 'Runs');
	expect(body[0][9]).toBe('none');
	const table = page.getByRole('table', { name: 'Runs' });
	await expect(table.locator('tbody td:last-child a')).toHaveCount(60);
	for (const row of body.slice(1)) expect(row[9], row[0]).toMatch(/^r\d{3}$/);
	const hrefs = await table
		.locator('tbody td:last-child a')
		.evaluateAll((links) => links.map((link) => link.getAttribute('href')));
	expect(hrefs).toEqual(body.slice(1).map((row) => `#run-${row[9]}`));

	const stage = page.getByLabel('Stage', { exact: true });
	await stage.selectOption({ label: 'candidate' });
	await expect(page.locator('#run-r000')).toHaveCount(0);
	await table.locator('tbody tr', { has: page.locator('#run-r001') }).getByRole('link').click();
	await expect(stage).toHaveValue('');
	await expect(page.locator('#run-r000')).toBeFocused();
	expect(await focusOutline(page)).toEqual(['solid', '3px']);
	await expect(page.getByRole('status')).toHaveText(
		'Showing r000, the run r001 was derived from.'
	);
	expect(await rows(page, 'Runs')).toHaveLength(61);
});

async function readyCompare(page: Page) {
	await page.goto('./compare');
	await page.locator('form[data-ready]').waitFor();
}

async function readyPolicy(page: Page) {
	await page.goto('./policy');
	await page.locator('form[data-ready]').waitFor();
}

// Chooses two runs, asks for the comparison and waits for its heading.
async function compareRuns(page: Page, a: string, b: string) {
	await page.getByLabel('Run A', { exact: true }).selectOption(a);
	await page.getByLabel('Run B', { exact: true }).selectOption(b);
	await page.getByRole('button', { name: 'Compare runs' }).click();
	await page.getByRole('heading', { name: `${a} compared with ${b}`, exact: true }).waitFor();
}

const POLICY_LABELS = [
	'Minimum overall accuracy, in basis points (9040 is 90.40%)',
	'Largest slice drop, in tenths of a noise band (20 is 2.0 bands)',
	'Latency budget for p95, in ms',
	'Minimum samples per slice',
	'Required evaluation set version'
];
const LATENCY = POLICY_LABELS[2];
const EDITED_LABEL =
	'These results use your thresholds. They are not the published numbers: the gate report uses the default policy only.';
const CHANGES = 'Decisions that change under your thresholds';

// Sets the latency budget to 1 ms, which no candidate meets, and applies it.
async function tightenLatency(page: Page) {
	await page.getByLabel(LATENCY, { exact: true }).fill('1');
	await page.getByRole('button', { name: 'Apply thresholds' }).click();
	await page.getByRole('heading', { name: 'Under your thresholds' }).waitFor();
}

test('four pages in the navigation, in order', async ({ page }) => {
	await ready(page);
	const nav = page.getByRole('navigation', { name: 'Pages' });
	await expect(nav.getByRole('link')).toHaveText([
		'Registry',
		'Compare runs',
		'Try a policy',
		'Gate report'
	]);
	const pages: [string, string, string][] = [
		['Compare runs', 'Compare runs', '/runledger/compare'],
		['Try a policy', 'Try a policy', '/runledger/policy'],
		['Gate report', 'Gate report', '/runledger/report'],
		['Registry', 'Model registry', '/runledger/']
	];
	for (const [link, heading, path] of pages) {
		await nav.getByRole('link', { name: link, exact: true }).click();
		await expect(page.locator('h1')).toHaveText(heading);
		expect(new URL(page.url()).pathname).toBe(path);
		await expect(page.getByText('All data on this page is invented.')).toBeVisible();
	}
});

test('the configuration diff marks differing values in text', async ({ page }) => {
	await readyCompare(page);
	await compareRuns(page, 'r001', 'r000');
	await expect(
		page.getByRole('table', { name: 'Configuration' }).locator('thead th')
	).toHaveText(['Setting', 'r001', 'r000', 'Differs']);
	const body = await rows(page, 'Configuration');
	expect(body.map((row) => row[0])).toEqual([
		'Learning rate',
		'Batch size',
		'Layers',
		'Training seed',
		'Evaluation set',
		'Derived from'
	]);
	for (const row of body) {
		expect(row).toHaveLength(4);
		expect(row[3], row[0]).toBe(row[1] === row[2] ? 'Same' : 'Differs');
	}
	expect(body[5]).toEqual(['Derived from', 'r000', 'none', 'Differs']);
});

test('metric curves on a chart with a table alternative', async ({ page }) => {
	await ready(page);
	const registry = await rows(page, 'Runs');
	const overall = (runId: string) => registry.find((row) => row[0] === runId)?.[6];

	await readyCompare(page);
	await compareRuns(page, 'r001', 'r000');
	const chart = page.getByRole('img', {
		name: 'Accuracy by training step for r001 and r000. The same numbers are in the table below.',
		exact: true
	});
	await expect(chart).toHaveCount(1);
	const lines = await chart.locator('polyline').evaluateAll((all) =>
		all.map((line) => ({
			points: (line.getAttribute('points') ?? '').trim().split(/\s+/).length,
			dashed: getComputedStyle(line).strokeDasharray !== 'none'
		}))
	);
	expect(lines.map((line) => line.points)).toEqual([10, 10]);
	expect(lines.filter((line) => line.dashed)).toHaveLength(1);
	await expect(chart.locator('text', { hasText: 'A: r001' })).toHaveCount(1);
	await expect(chart.locator('text', { hasText: 'B: r000' })).toHaveCount(1);

	await expect(
		page.getByRole('table', { name: 'Metric curves' }).locator('thead th')
	).toHaveText(['Step', 'r001 accuracy', 'r001 loss', 'r000 accuracy', 'r000 loss']);
	const curve = await rows(page, 'Metric curves');
	expect(curve.map((row) => row[0])).toEqual(
		['100', '200', '300', '400', '500', '600', '700', '800', '900', '1000']
	);
	for (const row of curve) {
		expect(row[1]).toMatch(/^\d{2}\.\d{2}%$/);
		expect(row[2]).toMatch(/^\d+\.\d{3}$/);
		expect(row[3]).toMatch(/^\d{2}\.\d{2}%$/);
		expect(row[4]).toMatch(/^\d+\.\d{3}$/);
	}
	expect(curve[9][1]).toBe(overall('r001'));
	expect(curve[9][3]).toBe(overall('r000'));
});

test('slice changes against the noise band', async ({ page }) => {
	await readyCompare(page);
	await compareRuns(page, 'r001', 'r000');
	await expect(page.getByRole('table', { name: 'Slices' }).locator('thead th')).toHaveText([
		'Slice',
		'r001',
		'r000',
		'Change',
		'Noise band',
		'Against the band'
	]);
	const body = await rows(page, 'Slices');
	expect(body).toHaveLength(6);
	let beyond = 0;
	for (const row of body) {
		expect(row[5], row[0]).toMatch(/^(Beyond|Within) the noise band$/);
		expect(row[3], row[0]).toMatch(/^(\+\d+|-\d+|0) bp$/);
		expect(row[4], row[0]).toMatch(/^\d+\.\d bp$/);
		const change = Math.abs(parseInt(row[3]));
		const band = parseFloat(row[4]);
		// The band is shown rounded to one decimal, so a change that close to it is not judged here.
		if (change > band + 0.1) expect(row[5], row[0]).toBe('Beyond the noise band');
		if (change < band - 0.1) expect(row[5], row[0]).toBe('Within the noise band');
		if (row[5].startsWith('Beyond')) beyond += 1;
	}
	await expect(page.getByRole('status')).toHaveText(
		`Comparing r001 with r000: ${beyond} of 6 slices moved beyond the noise band.`
	);
	await expect(
		page.getByText(
			'A change is beyond the noise band when it is larger than the spread that repeated evaluation alone produces between these two runs.'
		)
	).toBeVisible();
});

test('choosing no runs or the same run twice is an error', async ({ page }) => {
	await readyCompare(page);
	await expect(page.getByLabel('Run A', { exact: true }).locator('option')).toHaveCount(62);
	await expect(page.getByLabel('Run B', { exact: true }).locator('option').first()).toHaveText(
		'Choose a run'
	);
	const button = page.getByRole('button', { name: 'Compare runs' });
	await button.click();
	await expect(page.getByRole('status')).toHaveText('Choose two runs first.');
	await expect(page.locator('main p').filter({ hasText: 'Choose two runs first.' })).toBeVisible();

	await page.getByLabel('Run A', { exact: true }).selectOption('r003');
	await button.click();
	await expect(page.getByRole('status')).toHaveText('Choose two runs first.');

	await page.getByLabel('Run B', { exact: true }).selectOption('r003');
	await button.click();
	await expect(page.getByRole('status')).toHaveText('Choose two different runs.');
	await expect(
		page.locator('main p').filter({ hasText: 'Choose two different runs.' })
	).toBeVisible();
	await expect(page.getByRole('heading', { name: /compared with/ })).toHaveCount(0);
	await expect(page.getByRole('table')).toHaveCount(0);
});

test('the default thresholds change nothing', async ({ page }) => {
	await readyPolicy(page);
	const values = ['9040', '20', '150', '400', '3'];
	for (const [index, label] of POLICY_LABELS.entries()) {
		await expect(page.getByLabel(label, { exact: true })).toHaveValue(values[index]);
	}
	await expect(
		page.getByText(
			'Change the thresholds to see which gate decisions change. Candidates are judged against the production run r000 (the id comes from the data). Nothing here changes the registry, promotion or the gate report: they always use the default policy.'
		)
	).toBeVisible();
	await page.getByRole('button', { name: 'Apply thresholds' }).click();
	const message = 'These are the default thresholds: no decision changes.';
	await expect(page.getByRole('status')).toHaveText(message);
	await expect(page.locator('main p').filter({ hasText: message })).toBeVisible();
	await expect(page.getByRole('table')).toHaveCount(0);
	await expect(page.getByRole('heading', { name: 'Under your thresholds' })).toHaveCount(0);
});

test('a tighter latency budget changes decisions, labelled as not the published numbers', async ({
	page
}) => {
	const { totals } = committed();
	await readyPolicy(page);
	await tightenLatency(page);
	const section = page.getByRole('region', { name: 'Under your thresholds', exact: true });
	// The label comes first in the results, before any number.
	await expect(section.locator('p').first()).toHaveText(EDITED_LABEL);
	await expect(section.getByRole('link', { name: 'gate report' })).toHaveAttribute(
		'href',
		/report$/
	);
	const sentence = `${totals.passed} of ${totals.candidates} decisions change. 0 candidates pass under your thresholds; ${totals.passed} pass under the default policy.`;
	await expect(page.getByRole('status')).toHaveText(sentence);
	await expect(section.locator('p').filter({ hasText: sentence })).toBeVisible();
	await expect(page.getByRole('table', { name: CHANGES }).locator('thead th')).toHaveText([
		'Run',
		'Default policy',
		'Your thresholds',
		'Checks whose outcome changed'
	]);
	const body = await rows(page, CHANGES);
	expect(body).toHaveLength(totals.passed);
	for (const row of body) {
		expect(row[0]).toMatch(/^r\d{3}$/);
		expect(row.slice(1, 3), row[0]).toEqual(['Pass', 'Block']);
		expect(row[3].split('; '), row[0]).toContain('Latency (p95)');
	}
});

test('an invalid threshold is rejected, naming the field', async ({ page }) => {
	await readyPolicy(page);
	await tightenLatency(page);
	const minimum = page.getByLabel(POLICY_LABELS[0], { exact: true });
	const apply = page.getByRole('button', { name: 'Apply thresholds' });
	for (const value of ['10001', '']) {
		await minimum.fill(value);
		await apply.click();
		await expect(page.getByRole('status')).toHaveText(/^Invalid policy at minOverallBp: /);
		await expect(
			page.locator('main p').filter({ hasText: /^Invalid policy at minOverallBp: / })
		).toBeVisible();
		// The earlier results are gone: nothing is shown for a policy that is not valid.
		await expect(page.getByRole('heading', { name: 'Under your thresholds' })).toHaveCount(0);
		await expect(page.getByRole('table')).toHaveCount(0);
	}
});

test('reset returns to the default policy', async ({ page }) => {
	await readyPolicy(page);
	await tightenLatency(page);
	await page.getByRole('button', { name: 'Reset to the default policy' }).click();
	await expect(page.getByRole('status')).toHaveText('Policy reset to the default.');
	const values = ['9040', '20', '150', '400', '3'];
	for (const [index, label] of POLICY_LABELS.entries()) {
		await expect(page.getByLabel(label, { exact: true })).toHaveValue(values[index]);
	}
	await expect(page.getByRole('heading', { name: 'Under your thresholds' })).toHaveCount(0);
	await expect(page.getByRole('table')).toHaveCount(0);
});

test('edited thresholds do not reach the gate report or the registry', async ({ page }) => {
	const { kinds, faults, clean } = committed();
	await readyPolicy(page);
	await tightenLatency(page);
	const nav = page.getByRole('navigation', { name: 'Pages' });

	// By the navigation link, with no reload: whatever the edit left in memory is still there.
	await nav.getByRole('link', { name: 'Gate report', exact: true }).click();
	await page.locator('section[data-ready]').waitFor();
	const line = (
		name: string,
		entry: { planted: number; caught: number; blockedOtherReason: number; passed: number }
	) => [
		name,
		ratioText({ count: entry.caught, of: entry.planted }),
		ratioText({ count: entry.blockedOtherReason, of: entry.planted }),
		ratioText({ count: entry.passed, of: entry.planted })
	];
	expect(await rows(page, 'Planted faults under the default policy')).toEqual([
		...kinds.map((entry) => line(KIND_NAMES[entry.kind], entry)),
		line('All planted faults', faults)
	]);
	expect(await rows(page, 'Clean candidates under the default policy')).toEqual([
		['Wrongly blocked', ratioText({ count: clean.blocked, of: clean.candidates })],
		['Passed the gate', ratioText({ count: clean.passed, of: clean.candidates })]
	]);

	await nav.getByRole('link', { name: 'Registry', exact: true }).click();
	await page.locator('form[data-ready]').waitFor();
	expect((await rows(page, 'Default promotion policy')).map((row) => row[1])).toEqual([
		'90.40%',
		'2.0 noise bands',
		'150 ms',
		'400',
		'v3'
	]);
	// Under a 1 ms budget no candidate would pass, so finding one shows the default is in use.
	const runId = await firstWith(page, 'Pass');
	const latency = (await rows(page, 'Checks')).find((row) => row[0] === 'Latency (p95)');
	expect(latency?.[2], runId).toBe('at most 150 ms');
});

test('comparison and policy pages are operable from the keyboard', async ({ page }) => {
	const tabTo = async (label: string) => {
		const control = page.getByLabel(label, { exact: true });
		const focused = () => control.evaluate((element) => element === document.activeElement);
		for (let presses = 0; presses < 12 && !(await focused()); presses++) {
			await page.keyboard.press('Tab');
		}
		await expect(control).toBeFocused();
		expect(await focusOutline(page), label).toEqual(['solid', '3px']);
	};
	const nextIs = async (name: string) => {
		await page.keyboard.press('Tab');
		await expect(page.getByRole('button', { name, exact: true })).toBeFocused();
		expect(await focusOutline(page), name).toEqual(['solid', '3px']);
	};

	await readyCompare(page);
	await tabTo('Run A');
	await page.keyboard.press('ArrowDown');
	await page.keyboard.press('ArrowDown');
	await expect(page.getByLabel('Run A', { exact: true })).toHaveValue('r001');
	await page.keyboard.press('Tab');
	await expect(page.getByLabel('Run B', { exact: true })).toBeFocused();
	expect(await focusOutline(page)).toEqual(['solid', '3px']);
	await page.keyboard.press('ArrowDown');
	await expect(page.getByLabel('Run B', { exact: true })).toHaveValue('r000');
	await nextIs('Compare runs');
	await page.keyboard.press('Enter');
	await expect(
		page.getByRole('heading', { name: 'r001 compared with r000', exact: true })
	).toBeVisible();

	await readyPolicy(page);
	await tabTo(POLICY_LABELS[0]);
	for (const label of POLICY_LABELS.slice(1)) {
		await page.keyboard.press('Tab');
		await expect(page.getByLabel(label, { exact: true })).toBeFocused();
		expect(await focusOutline(page), label).toEqual(['solid', '3px']);
	}
	await nextIs('Apply thresholds');
	await page.keyboard.press('Enter');
	await expect(page.getByRole('status')).toHaveText(
		'These are the default thresholds: no decision changes.'
	);
	await nextIs('Reset to the default policy');
});
