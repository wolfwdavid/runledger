import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import type { Results } from '../src/lib/core/report.ts';
import { contrast, hexToRgb, type Rgb } from '../src/lib/ui/contrast.ts';

// Hand-written accessibility checks over every page, each in the state that shows all it has.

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

const PAGES = ['./', './compare', './policy', './report'] as const;
const SCHEMES = ['light', 'dark'] as const;
type Path = (typeof PAGES)[number];

const file = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8');
const committed = () => JSON.parse(file('../src/lib/data/results.json')) as Results;

async function rows(page: Page, caption: string): Promise<string[][]> {
	return page
		.getByRole('table', { name: caption, exact: true })
		.locator('tbody tr')
		.evaluateAll((trs) =>
			trs.map((tr) =>
				[...tr.querySelectorAll('th, td')].map((cell) => (cell.textContent ?? '').trim())
			)
		);
}

const id = (index: number) => 'r' + String(index).padStart(3, '0');

async function decide(page: Page, runId: string): Promise<string> {
	await page.getByLabel('Candidate', { exact: true }).selectOption(runId);
	await page.getByRole('button', { name: 'Evaluate candidate' }).click();
	const heading = page.getByRole('heading', { name: new RegExp(`^Decision for ${runId}:`) });
	await heading.waitFor();
	return (await heading.textContent()) ?? '';
}

// Walks the candidates still on offer until one's decision ends as asked, and returns its id.
async function firstWith(page: Page, ending: 'Pass' | 'Block'): Promise<string> {
	const offered = await page.locator('#candidate option').evaluateAll((options) =>
		options.map((option) => (option as HTMLOptionElement).value)
	);
	for (let index = 1; index <= 60; index++) {
		if (!offered.includes(id(index))) continue;
		if ((await decide(page, id(index))).endsWith(ending)) return id(index);
	}
	throw new Error(`No candidate's decision ends with ${ending}.`);
}

// Each page in a state that shows everything it has.
// Registry: one passing candidate moved to staging and to production, one rollback, then a blocked
// candidate refused, so the checks table, the refusal, the log with its three gate texts and every
// button are on screen. Compare: two runs compared. Policy: a latency budget nothing meets,
// applied. Report: the definitions opened.
async function everything(page: Page, path: Path) {
	await page.goto(path);
	if (path === './report') {
		await page.locator('section[data-ready]').waitFor();
		await page.locator('summary').click();
		await expect(page.locator('details dd').first()).toBeVisible();
		return;
	}
	await page.locator('form[data-ready]').waitFor();
	if (path === './compare') {
		await page.getByLabel('Run A', { exact: true }).selectOption('r001');
		await page.getByLabel('Run B', { exact: true }).selectOption('r000');
		await page.getByRole('button', { name: 'Compare runs' }).click();
		await page.getByRole('heading', { name: 'r001 compared with r000', exact: true }).waitFor();
		return;
	}
	if (path === './policy') {
		await page.getByLabel('Latency budget for p95, in ms', { exact: true }).fill('1');
		await page.getByRole('button', { name: 'Apply thresholds' }).click();
		await page.getByRole('heading', { name: 'Under your thresholds' }).waitFor();
		return;
	}
	const passing = await firstWith(page, 'Pass');
	await page.getByRole('button', { name: `Move ${passing} to staging` }).click();
	await expect(page.getByRole('status')).toHaveText(`${passing} moved to staging.`);
	await decide(page, passing);
	await page.getByRole('button', { name: `Move ${passing} to production` }).click();
	await expect(page.getByRole('status')).toHaveText(/ moved to production\. r000 archived\.$/);
	await page.getByRole('button', { name: 'Roll back production' }).click();
	await expect(page.getByRole('status')).toHaveText(/^Rolled back: r000 is production again\./);
	const blocked = await firstWith(page, 'Block');
	await page.getByRole('button', { name: `Move ${blocked} to staging` }).click();
	await expect(page.locator('main p').filter({ hasText: /cannot move to staging/ })).toBeVisible();
}

// The seven colour tokens of each scheme, read from the stylesheet, as the browser reports colours.
function tokens(): Record<(typeof SCHEMES)[number], Record<string, string>> {
	const [light, dark] = file('../src/lib/ui/theme.css').split('@media (prefers-color-scheme: dark)');
	const read = (block: string) =>
		Object.fromEntries(
			[...block.matchAll(/(--[a-z]+): (#[0-9a-f]{6});/g)].map((match) => [
				match[1],
				`rgb(${hexToRgb(match[2]).join(', ')})`
			])
		);
	const found = { light: read(light), dark: read(dark) };
	expect(Object.keys(found.light)).toHaveLength(7);
	expect(Object.keys(found.dark)).toEqual(Object.keys(found.light));
	return found;
}

// A colour the page reports that is not a plain opaque rgb() counts as no contrast at all.
function ratio(foreground: string, background: string): number {
	const read = (text: string): Rgb | null => {
		const parts = /^rgb\((\d+), (\d+), (\d+)\)$/.exec(text);
		return parts ? [Number(parts[1]), Number(parts[2]), Number(parts[3])] : null;
	};
	const [a, b] = [read(foreground), read(background)];
	return a && b ? contrast(a, b) : 0;
}

// The colours of everything visible that holds text or is a control, of the chart's lines and of
// the focused element's outline, as computed by the browser.
function colours(page: Page) {
	return page.evaluate(() => {
		// The nearest ancestor-or-self that paints a background.
		const behind = (start: Element | null): string => {
			for (let node = start; node; node = node.parentElement) {
				const colour = getComputedStyle(node).backgroundColor;
				if (colour !== 'rgba(0, 0, 0, 0)') return colour;
			}
			return 'none';
		};
		const what = (element: Element) =>
			`${element.tagName} ${(element.textContent ?? '').trim().slice(0, 40)}`;
		const focused = document.activeElement!;
		const outline = getComputedStyle(focused);
		return {
			body: getComputedStyle(document.body).backgroundColor,
			text: [
				...document.body.querySelectorAll(
					'h1, h2, h3, p, li, dt, dd, label, summary, a, button, input, select, option, th, td, caption, svg text'
				)
			]
				.filter((element) => element.checkVisibility())
				.map((element) => ({
					what: what(element),
					// Text inside the chart is painted with its fill.
					color:
						element instanceof SVGElement
							? getComputedStyle(element).fill
							: getComputedStyle(element).color,
					background: behind(element)
				})),
			borders: [...document.body.querySelectorAll('button, input, select, th, td')]
				.filter((element) => element.checkVisibility())
				.map((element) => ({
					what: what(element),
					style: getComputedStyle(element).borderTopStyle,
					color: getComputedStyle(element).borderTopColor,
					around: behind(element.parentElement)
				})),
			lines: [...document.body.querySelectorAll('svg polyline, svg line')].map((element) => ({
				what: element.outerHTML.slice(0, 40),
				color: getComputedStyle(element).stroke,
				around: behind(element)
			})),
			outline: {
				what: what(focused),
				style: outline.outlineStyle,
				width: outline.outlineWidth,
				color: outline.outlineColor,
				own: behind(focused),
				around: behind(focused.parentElement)
			}
		};
	});
}

// Puts keyboard focus on one of the page's controls, so its focus outline is drawn.
async function focusByKeyboard(page: Page, path: Path) {
	const control = {
		'./': page.getByRole('button', { name: 'Roll back production' }),
		'./compare': page.getByRole('button', { name: 'Compare runs' }),
		'./policy': page.getByRole('button', { name: 'Apply thresholds' }),
		'./report': page.locator('summary')
	}[path];
	await control.focus();
	await page.keyboard.press('Tab');
	await page.keyboard.press('Shift+Tab');
	await expect(control).toBeFocused();
}

test('meets contrast in light and dark themes', async ({ page }) => {
	test.slow();
	const theme = tokens();
	const lowest: string[] = [];
	for (const path of PAGES) {
		await everything(page, path);
		await focusByKeyboard(page, path);
		for (const scheme of SCHEMES) {
			await page.emulateMedia({ colorScheme: scheme });
			const allowed = Object.values(theme[scheme]);
			const seen = await colours(page);
			expect(seen.body).toBe(theme[scheme]['--bg']);
			expect(seen.text.length).toBeGreaterThan(20);
			// Every text colour and the background behind it is one of the scheme's tokens.
			expect(
				seen.text.filter(
					(entry) => !allowed.includes(entry.color) || !allowed.includes(entry.background)
				)
			).toEqual([]);
			const measured = seen.text.map((entry) => ({
				...entry,
				ratio: ratio(entry.color, entry.background)
			}));
			expect(measured.filter((entry) => entry.ratio < 4.5)).toEqual([]);
			expect(seen.borders.length).toBeGreaterThan(5);
			expect(
				seen.borders.filter(
					(entry) => entry.style !== 'solid' || ratio(entry.color, entry.around) < 3
				)
			).toEqual([]);
			expect(seen.lines.length).toBe(path === './compare' ? 6 : 0);
			expect(seen.lines.filter((entry) => ratio(entry.color, entry.around) < 3)).toEqual([]);
			expect([seen.outline.style, seen.outline.width]).toEqual(['solid', '3px']);
			expect(ratio(seen.outline.color, seen.outline.own)).toBeGreaterThanOrEqual(3);
			expect(ratio(seen.outline.color, seen.outline.around)).toBeGreaterThanOrEqual(3);
			lowest.push(
				`${path} ${scheme} ${Math.min(...measured.map((entry) => entry.ratio)).toFixed(2)}`
			);
		}
		await page.emulateMedia({ colorScheme: null });
	}
	// Shown in the test report: the lowest text contrast found on each rendered page.
	test.info().annotations.push({ type: 'lowest text contrast', description: lowest.join('; ') });
	console.log(`lowest text contrast: ${lowest.join('; ')}`);
});

test('state is never shown by colour alone', async ({ page }) => {
	test.slow();
	// In no table does one body cell differ from the others of its column by colour or background.
	const columnColours = () =>
		page.locator('table').evaluateAll((tables) =>
			tables.flatMap((table) => {
				const body = [...table.querySelectorAll('tbody tr')];
				const width = Math.max(0, ...body.map((row) => row.children.length));
				return Array.from({ length: width }, (_, column) => ({
					table: table.querySelector('caption')?.textContent?.trim(),
					column,
					colours: [
						...new Set(
							body.map((row) => {
								const style = getComputedStyle(row.children[column] ?? row);
								return style.color + style.backgroundColor;
							})
						)
					]
				})).filter((entry) => entry.colours.length !== 1);
			})
		);
	const cells = async (caption: string, column: number) =>
		(await rows(page, caption)).map((row) => row[column]);

	await everything(page, './');
	expect(await columnColours()).toEqual([]);
	await expect(page.getByRole('heading', { name: /^Decision for r\d{3}: Block$/ })).toBeVisible();
	for (const outcome of await cells('Checks', 3)) {
		expect(outcome).toMatch(/^(Pass|Fail|Cannot be computed)/);
	}
	const stages = await cells('Runs', 1);
	expect(new Set(stages)).toEqual(new Set(['candidate', 'production', 'archived']));
	const gates = await cells('Transition log', 4);
	expect(new Set(gates)).toEqual(
		new Set(['Pass', 'Not applicable (replaced)', 'Not applicable (rollback)'])
	);

	await everything(page, './compare');
	expect(await columnColours()).toEqual([]);
	for (const cell of await cells('Configuration', 3)) expect(cell).toMatch(/^(Differs|Same)$/);
	for (const cell of await cells('Slices', 5)) {
		expect(cell).toMatch(/^(Beyond|Within) the noise band$/);
	}
	// The two lines have one colour; they differ by dashes and each has a label in text.
	const lines = await page.locator('svg polyline').evaluateAll((all) =>
		all.map((line) => [getComputedStyle(line).stroke, getComputedStyle(line).strokeDasharray])
	);
	expect(lines).toHaveLength(2);
	expect(lines[0][0]).toBe(lines[1][0]);
	expect(lines[0][1]).toBe('none');
	expect(lines[1][1]).not.toBe('none');
	await expect(page.locator('svg text', { hasText: 'A: r001' })).toBeVisible();
	await expect(page.locator('svg text', { hasText: 'B: r000' })).toBeVisible();
	// Each label sits beside a sample of its own line.
	const key = await page.locator('svg > line:not(.axis)').evaluateAll((all) =>
		all.map((line) => getComputedStyle(line).strokeDasharray !== 'none')
	);
	expect(key).toEqual([false, true]);

	await everything(page, './policy');
	expect(await columnColours()).toEqual([]);
	await expect(
		page.getByText('These results use your thresholds. They are not the published numbers:')
	).toBeVisible();
	const changes = await rows(page, 'Decisions that change under your thresholds');
	expect(changes.length).toBeGreaterThan(0);
	for (const row of changes) expect(row.slice(1, 3)).toEqual(['Pass', 'Block']);

	await everything(page, './report');
	expect(await columnColours()).toEqual([]);
	const outcomes = await page
		.locator('table:has(th:text-is("Outcome")) tbody td:last-child')
		.allTextContents();
	expect(outcomes.length).toBeGreaterThan(0);
	for (const outcome of outcomes) expect(outcome.trim()).toMatch(/^(Pass|Fail|Cannot be computed)/);
});

type Named = Window & { nameOf: (element: Element) => string };

// Gives the page a function for the accessible name of a control, as far as these pages use the
// ways of giving one: aria-label, aria-labelledby, a label element, or the element's own text.
async function defineNameOf(page: Page) {
	await page.evaluate(() => {
		(window as unknown as Named).nameOf = (element) => {
			const labelledby = (element.getAttribute('aria-labelledby') ?? '')
				.split(' ')
				.map((id) => document.getElementById(id)?.textContent ?? '')
				.join(' ')
				.trim();
			const labels = [...((element as HTMLInputElement).labels ?? [])]
				.map((label) => label.textContent)
				.join(' ')
				.trim();
			const name = element.getAttribute('aria-label') ?? (labelledby || labels || element.textContent);
			return (name ?? '').trim().replace(/\s+/g, ' ');
		};
	});
}

const FOCUSABLE = 'a[href], button, input, select, summary, [tabindex="0"]';

test('has landmarks, one heading and a name for every control', async ({ page }) => {
	test.slow();
	const titles: string[] = [];
	for (const path of PAGES) {
		await everything(page, path);
		await expect(page.locator('html')).toHaveAttribute('lang', 'en');
		titles.push(await page.title());
		await expect(page.locator('main')).toHaveCount(1);
		await expect(page.locator('nav')).toHaveCount(1);
		await expect(page.getByRole('navigation', { name: 'Pages' })).toHaveCount(1);
		await expect(page.locator('h1')).toHaveCount(1);
		await defineNameOf(page);
		const found = await page.evaluate(
			(focusable) => {
				const name = (window as unknown as Named).nameOf;
				const controls = [...document.querySelectorAll(focusable)];
				return {
					firstFocusable: controls[0]?.getAttribute('href'),
					levels: [...document.querySelectorAll('h1, h2, h3, h4, h5, h6')].map((heading) =>
						Number(heading.tagName.slice(1))
					),
					controls: controls.length,
					unnamed: controls
						.filter((element) => name(element) === '')
						.map((element) => element.outerHTML.slice(0, 80)),
					// A form control is named by one visible label that points at it.
					unlabelled: [...document.querySelectorAll('input, select')]
						.filter((element) => {
							const labels = [...((element as HTMLInputElement).labels ?? [])];
							return labels.length !== 1 || labels[0].getAttribute('for') !== element.id;
						})
						.map((element) => element.outerHTML.slice(0, 80)),
					positive: document.querySelectorAll('[tabindex]:not([tabindex="0"]):not([tabindex="-1"])')
						.length
				};
			},
			FOCUSABLE
		);
		expect(found.firstFocusable, path).toBe('#main');
		expect(found.controls, path).toBeGreaterThanOrEqual(6);
		expect(found.unnamed, path).toEqual([]);
		expect(found.unlabelled, path).toEqual([]);
		expect(found.positive, path).toBe(0);
		expect(found.levels[0]).toBe(1);
		found.levels.forEach((level, index) => {
			if (index > 0) expect(level, path).toBeLessThanOrEqual(found.levels[index - 1] + 1);
		});

		// The skip link is the first stop and moves focus to the main landmark.
		await page.locator('a[href="#main"]').focus();
		await page.keyboard.press('Enter');
		expect(await page.evaluate(() => document.activeElement?.tagName)).toBe('MAIN');
	}
	expect(titles.every((title) => title.trim() !== '')).toBe(true);
	expect(new Set(titles).size).toBe(PAGES.length);
});

test('every table has real headers', async ({ page }) => {
	test.slow();
	const { missed, otherReason, falseBlocks } = committed();
	const counts: number[] = [];
	for (const path of PAGES) {
		await everything(page, path);
		const tables = await page.locator('table').evaluateAll((all) =>
			all.map((table) => ({
				name: table.querySelector('caption')?.textContent?.trim() ?? '',
				captions: table.querySelectorAll('caption').length,
				columns: table.querySelectorAll('thead th').length,
				scoped: table.querySelectorAll('thead th[scope="col"]').length,
				plainHead: table.querySelectorAll('thead td').length,
				bodyRows: table.querySelectorAll('tbody tr').length,
				headless: [...table.querySelectorAll('tbody tr')].filter(
					(row) => !row.firstElementChild?.matches('th[scope="row"]')
				).length,
				ragged: [...table.querySelectorAll('tbody tr')].filter(
					(row) => row.children.length !== table.querySelectorAll('thead th').length
				).length,
				roles: table.parentElement!.querySelectorAll('table[role], tr[role], th[role], td[role]')
					.length
			}))
		);
		counts.push(tables.length);
		for (const table of tables) {
			expect(table.name).not.toBe('');
			expect(table, table.name).toMatchObject({
				captions: 1,
				plainHead: 0,
				headless: 0,
				ragged: 0,
				roles: 0
			});
			// Data, not layout: at least two columns and a row.
			expect(table.columns, table.name).toBeGreaterThanOrEqual(2);
			expect(table.bodyRows, table.name).toBeGreaterThanOrEqual(1);
			expect(table.scoped, table.name).toBe(table.columns);
		}
		expect(new Set(tables.map((table) => table.name)).size).toBe(tables.length);
	}
	// Registry: policy, checks, log, runs. Compare: configuration, curves, slices. Policy: changed
	// decisions. Report: three count tables and one checks table per listed candidate.
	expect(counts).toEqual([4, 3, 1, 3 + missed.length + otherReason.length + falseBlocks.length]);
});

// Presses Tab from the skip link to the last control, and says what took focus.
async function tabStops(page: Page) {
	const total = await page.evaluate(
		(focusable) =>
			[...document.querySelectorAll(focusable)].filter((element) => element.checkVisibility())
				.length,
		FOCUSABLE
	);
	await defineNameOf(page);
	const stop = () =>
		page.evaluate(() => {
			const name = (window as unknown as Named).nameOf;
			const element = document.activeElement!;
			const style = getComputedStyle(element);
			return {
				name: name(element),
				position: [...document.querySelectorAll('*')].indexOf(element),
				outline: `${style.outlineStyle} ${style.outlineWidth}`
			};
		});
	// Onto the skip link by the keyboard, so that its outline is drawn as for a keyboard user.
	await page.locator('a[href="#main"]').focus();
	await page.keyboard.press('Tab');
	await page.keyboard.press('Shift+Tab');
	const stops = [await stop()];
	for (let press = 1; press < total; press++) {
		await page.keyboard.press('Tab');
		stops.push(await stop());
	}
	return stops;
}

const START = ['Skip to main content', 'Registry', 'Compare runs', 'Try a policy', 'Gate report'];

test('focus order follows the page', async ({ page }) => {
	test.slow();
	const order: Record<Path, string[]> = { './': [], './compare': [], './policy': [], './report': [] };
	for (const path of PAGES) {
		await everything(page, path);
		const stops = await tabStops(page);
		expect(stops.slice(0, 5).map((stop) => stop.name), path).toEqual(START);
		for (const [index, stop] of stops.entries()) {
			expect(stop.outline, `${path} ${stop.name}`).toBe('solid 3px');
			// Each stop comes later in the document than the one before it.
			if (index > 0) {
				expect(stop.position, `${path} ${stop.name}`).toBeGreaterThan(stops[index - 1].position);
			}
		}
		order[path] = stops.slice(5).map((stop) => stop.name);
	}

	const registry = order['./'];
	const links = registry.filter((name) => /^r\d{3}$/.test(name));
	expect(links).toHaveLength(60);
	const [, , move] = registry;
	expect(move).toMatch(/^Move r\d{3} to staging$/);
	expect(registry.slice(0, registry.length - 60)).toEqual([
		'Candidate',
		'Evaluate candidate',
		move,
		'Checks table',
		'Transition log table',
		'Roll back production',
		'Stage',
		'Sort by',
		'Runs table'
	]);
	expect(registry.slice(-60)).toEqual(links);

	expect(order['./compare']).toEqual([
		'Run A',
		'Run B',
		'Compare runs',
		'Configuration table',
		'Metric curves table',
		'Slices table'
	]);
	expect(order['./policy']).toEqual([
		'Minimum overall accuracy, in basis points (9040 is 90.40%)',
		'Largest slice drop, in tenths of a noise band (20 is 2.0 bands)',
		'Latency budget for p95, in ms',
		'Minimum samples per slice',
		'Required evaluation set version',
		'Apply thresholds',
		'Reset to the default policy',
		'gate report',
		'Decisions that change under your thresholds table'
	]);
	const { missed, otherReason, falseBlocks } = committed();
	expect(order['./report']).toEqual([
		'Registry page',
		'Planted faults under the default policy table',
		'Clean candidates under the default policy table',
		'Checks that blocked clean candidates table',
		...[...missed, ...otherReason, ...falseBlocks].map((entry) => `Checks for ${entry.runId} table`),
		'What these counts mean'
	]);
});

test('reflows at 320 pixels and keeps controls at least 24 pixels tall', async ({ page }) => {
	test.slow();
	await page.setViewportSize({ width: 320, height: 800 });
	const scrolling: number[] = [];
	for (const path of PAGES) {
		await everything(page, path);
		const found = await page.evaluate(() => ({
			width: document.documentElement.scrollWidth,
			controls: document.querySelectorAll('button, select, input, summary, nav a').length,
			short: [...document.querySelectorAll('button, select, input, summary, nav a')]
				.filter((element) => element.checkVisibility())
				.map((element) => ({ element, box: element.getBoundingClientRect() }))
				.filter(({ box }) => box.height < 24)
				.map(({ element, box }) => `${element.outerHTML.slice(0, 60)} ${box.width}x${box.height}`),
			// A box that scrolls sideways must be reachable and named, or its content is lost to a
			// keyboard user at this width.
			boxes: [...document.querySelectorAll('main *')]
				.filter((element) => element.scrollWidth > element.clientWidth + 1 && element.clientWidth > 0)
				.filter((element) => getComputedStyle(element).display !== 'inline')
				.map((element) => ({
					what: element.outerHTML.slice(0, 80),
					overflow: getComputedStyle(element).overflowX,
					reachable:
						element.getAttribute('tabindex') === '0' &&
						element.getAttribute('role') === 'region' &&
						(element.getAttribute('aria-label') ?? '') !== ''
				})),
			// Nothing sticks out of the page to the right, the chart included.
			outside: [...document.querySelectorAll('main > *, main svg, form *')]
				.filter((element) => element.checkVisibility())
				.filter((element) => element.getBoundingClientRect().right > 320.5)
				.map((element) => element.outerHTML.slice(0, 60))
		}));
		expect(found.width, path).toBeLessThanOrEqual(320);
		expect(found.controls, path).toBeGreaterThanOrEqual(5);
		expect(found.short, path).toEqual([]);
		expect(
			found.boxes.filter((box) => box.overflow !== 'auto' || !box.reachable),
			path
		).toEqual([]);
		expect(found.outside, path).toEqual([]);
		scrolling.push(found.boxes.length);
	}
	// Ten columns of runs do not fit 320 pixels: at least that table scrolls in its own box.
	expect(scrolling[0]).toBeGreaterThanOrEqual(1);
	await expect(page.locator('svg')).toHaveCount(0);
	await everything(page, './compare');
	const chart = await page.locator('svg').boundingBox();
	expect(chart!.x).toBeGreaterThanOrEqual(0);
	expect(chart!.x + chart!.width).toBeLessThanOrEqual(320);
	expect(chart!.width).toBeGreaterThan(200);
});

test('one status region on every page, and it speaks', async ({ page }) => {
	test.slow();
	const spoken: Record<Path, RegExp> = {
		'./': /^r\d{3} cannot move to staging: \d+ of 10 checks did not pass against the production run r000\.$/,
		'./compare': /^Comparing r001 with r000: \d of 6 slices moved beyond the noise band\.$/,
		'./policy': /^\d+ of 60 decisions change\. /,
		// Nothing on the report page changes, so nothing is announced.
		'./report': /^$/
	};
	for (const path of PAGES) {
		await everything(page, path);
		// The framework's own route announcer, which reads the page title after a navigation, is
		// the one other live region and is not written by this project.
		await expect(
			page.locator(
				'[role="status"], [role="alert"], [aria-live]:not(#svelte-announcer), output'
			)
		).toHaveCount(1);
		await expect(page.locator('[aria-live]')).toHaveCount(1);
		await expect(page.locator('main [role="status"]')).toHaveCount(0);
		await expect(page.getByRole('status')).toHaveText(spoken[path]);
	}
});
