import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Results } from './core/report.ts';
import { percent } from './ui/format.ts';
import { CHECK_NAMES, KIND_NAMES, ratioText } from './ui/report-text.ts';

const read = (path: string) =>
	readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

const readme = read('../../README.md');
const results = JSON.parse(read('./data/results.json')) as Results;

const HEADINGS = [
	'## What it is',
	'## Run it',
	'## Results',
	'## What the gate gets wrong',
	'## What these numbers do not show',
	'## Accessibility',
	'## How it is built',
	'## Not checked',
	'## Build',
	'## License'
];

const KIND_HEADER = '| Fault kind | Caught | Blocked for another reason | Passed the gate |';
const CHECK_HEADER = '| Check | Clean candidates it blocked |';

type Entry = Results['missed'][number];
const listed = (entries: Entry[], withKind: boolean) =>
	entries
		.map((entry) => (withKind ? `${entry.runId} (${KIND_NAMES[entry.kind]})` : entry.runId))
		.join(', ') || 'none';

// Every line of the README that carries a measured number, built from the results file, in the
// order the README gives them: the first group under Results, the second under What the gate
// gets wrong.
function generated(R: Results): { results: string[]; wrong: string[] } {
	const { policy, faults, clean, production } = R;
	const of = (count: number, total: number) => ratioText({ count, of: total });
	const tenths = `${Math.floor(policy.sliceBandMultipleTenths / 10)}.${policy.sliceBandMultipleTenths % 10}`;
	return {
		results: [
			`- Candidates: ${R.totals.candidates} invented candidates, ${R.totals.faulty} with a planted fault and ${R.totals.clean} clean`,
			`- Default policy: overall accuracy at least ${percent(policy.minOverallBp)}, slice drop at most ${tenths} noise bands, p95 latency at most ${policy.p95BudgetMs} ms, at least ${policy.minSamplesPerSlice} samples per slice, evaluation set v${policy.requiredEvalSetVersion}`,
			`- Planted faults caught: ${of(faults.caught, faults.planted)}`,
			`- Planted faults blocked for another reason (not counted as caught): ${of(faults.blockedOtherReason, faults.planted)}`,
			`- Planted faults that passed the gate: ${of(faults.passed, faults.planted)}`,
			`- Clean candidates wrongly blocked: ${of(clean.blocked, clean.candidates)}`,
			...R.kinds.map(
				(kind) =>
					`| ${KIND_NAMES[kind.kind]} | ${of(kind.caught, kind.planted)} | ${of(kind.blockedOtherReason, kind.planted)} | ${of(kind.passed, kind.planted)} |`
			)
		],
		wrong: [
			`- Passed with a planted fault: ${listed(R.missed, true)}`,
			`- Blocked for another reason: ${listed(R.otherReason, true)}`,
			`- Wrongly blocked: ${listed(R.falseBlocks, false)}`,
			...R.cleanBlockedByCheck.map(
				(row) => `| ${CHECK_NAMES[row.check]} | ${of(row.count, clean.candidates)} |`
			),
			`- Production: ${production.id} scores ${percent(production.overallBp)} overall, ${production.overallBp - policy.minOverallBp} bp above the floor of ${percent(policy.minOverallBp)}`
		]
	};
}

describe('README', () => {
	const lines = readme.split('\n');
	const section = (heading: string) => {
		const start = lines.indexOf(heading);
		return lines.slice(start + 1, lines.indexOf(HEADINGS[HEADINGS.indexOf(heading) + 1]));
	};
	const flat = readme.replace(/\s+/g, ' ');
	const expected = generated(results);

	it('has its ten sections once each, in order', () => {
		expect(lines.filter((line) => line.startsWith('## '))).toEqual(HEADINGS);
	});

	it('gives the measured results word for word, in order, in the Results section', () => {
		const found = section('## Results');
		expect(expected.results).toHaveLength(6 + results.kinds.length);
		expect(found.filter((line) => expected.results.includes(line))).toEqual(expected.results);
		// The table: header, separator, then one row for each fault kind and nothing else.
		const header = found.indexOf(KIND_HEADER);
		expect(header).toBeGreaterThanOrEqual(0);
		const end = header + 2 + results.kinds.length;
		expect(found.slice(header + 2, end)).toEqual(expected.results.slice(6));
		expect(found[end]).toBe('');
	});

	it('gives the misses, the false blocks and the floor word for word, in order', () => {
		const found = section('## What the gate gets wrong');
		expect(expected.wrong).toHaveLength(4 + results.cleanBlockedByCheck.length);
		expect(found.filter((line) => expected.wrong.includes(line))).toEqual(expected.wrong);
		const header = found.indexOf(CHECK_HEADER);
		expect(header).toBeGreaterThanOrEqual(0);
		const end = header + 2 + results.cleanBlockedByCheck.length;
		expect(found.slice(header + 2, end)).toEqual(expected.wrong.slice(3, -1));
		expect(found[end]).toBe('');
	});

	it('writes no count, percentage or basis-point figure anywhere else', () => {
		const all = [...expected.results, ...expected.wrong];
		const numbered = lines.filter((line) => /\d of \d|\d\s?%|\d bp/.test(line));
		// The lines that name runs or give the policy carry no such figure; the rest all do.
		expect(numbered.length).toBeGreaterThan(10);
		expect(numbered.filter((line) => !all.includes(line))).toEqual([]);
	});

	it('would fail on a changed count', () => {
		const changed = structuredClone(results);
		changed.faults.caught += 1;
		const line = generated(changed).results[2];
		expect(line).not.toBe(expected.results[2]);
		expect(readme).not.toContain(line);
		expect(readme).toContain(expected.results[2]);

		const moved = structuredClone(results);
		moved.falseBlocks = [];
		expect(readme).not.toContain(generated(moved).wrong[2]);
	});

	// Each plain statement the README makes about the numbers, held to the file as well.
	const checkOf = (entry: Entry, kind: string) => entry.checks.filter((check) => check.kind === kind);

	it('is right about why the sample faults that passed were missed', () => {
		expect(flat).toContain(
			'Every sample fault that passed still had more samples in its smallest slice than the minimum'
		);
		const passed = results.missed.filter((entry) => entry.kind === 'too-few-samples');
		expect(passed.length).toBeGreaterThan(0);
		for (const entry of passed) {
			const [samples] = checkOf(entry, 'samples');
			expect(samples.outcome, entry.runId).toBe('pass');
			expect(samples.measured, entry.runId).toBeGreaterThan(samples.threshold ?? Infinity);
		}
	});

	it('is right about why the slice regression that passed was missed', () => {
		expect(flat).toContain(
			'Every slice regression that passed had a slice that dropped, by less than the limit for that slice but by more than nine tenths of it'
		);
		const passed = results.missed.filter((entry) => entry.kind === 'slice-regression');
		expect(passed.length).toBeGreaterThan(0);
		for (const entry of passed) {
			const slices = checkOf(entry, 'slice');
			expect(slices.every((check) => check.outcome === 'pass'), entry.runId).toBe(true);
			const closest = Math.max(
				...slices.map((check) => (check.measured ?? 0) / (check.threshold ?? Infinity))
			);
			expect(closest, entry.runId).toBeGreaterThan(0.9);
			expect(closest, entry.runId).toBeLessThanOrEqual(1);
		}
	});

	it('is right about the fault blocked for another reason', () => {
		expect(flat).toContain(
			'Every fault blocked for another reason is a sample fault that the overall accuracy check blocked while the sample count check passed'
		);
		expect(results.otherReason.length).toBeGreaterThan(0);
		for (const entry of results.otherReason) {
			expect(entry.kind).toBe('too-few-samples');
			expect(checkOf(entry, 'overall').map((check) => check.outcome)).toEqual(['fail']);
			expect(checkOf(entry, 'samples').map((check) => check.outcome)).toEqual(['pass']);
			expect(entry.checks.filter((check) => check.outcome !== 'pass')).toHaveLength(1);
		}
	});

	it('is right about the clean candidate that was blocked', () => {
		expect(flat).toContain(
			'Every clean candidate that was blocked failed the latency check alone, by 1 ms'
		);
		expect(results.falseBlocks.length).toBeGreaterThan(0);
		for (const entry of results.falseBlocks) {
			const failed = entry.checks.filter((check) => check.outcome !== 'pass');
			expect(failed.map((check) => check.kind)).toEqual(['latency']);
			expect((failed[0].measured ?? 0) - (failed[0].threshold ?? 0)).toBe(1);
		}
		expect(
			results.cleanBlockedByCheck.filter((row) => row.count > 0).map((row) => row.check)
		).toEqual(['latency']);
	});

	it('is right about what was caught every time and about the floor', () => {
		expect(flat).toContain('Every latency blow-up and every stale evaluation set was caught');
		for (const kind of ['latency-blowup', 'stale-eval-set']) {
			const row = results.kinds.find((entry) => entry.kind === kind);
			expect(row?.caught, kind).toBe(row?.planted);
			expect(row?.planted, kind).toBeGreaterThan(0);
		}
		expect(flat).toContain('In this run the overall accuracy check blocked no clean candidate');
		expect(results.cleanBlockedByCheck.find((row) => row.check === 'overall')?.count).toBe(0);
		expect(flat).toContain('the floor sits just under the production score');
		const room = results.production.overallBp - results.policy.minOverallBp;
		expect(room).toBeGreaterThanOrEqual(0);
		expect(room).toBeLessThan(5);
	});

	it('is right that the counts add up', () => {
		const { faults, clean, totals } = results;
		expect(faults.caught + faults.blockedOtherReason + faults.passed).toBe(faults.planted);
		expect(results.missed).toHaveLength(faults.passed);
		expect(results.otherReason).toHaveLength(faults.blockedOtherReason);
		expect(results.falseBlocks).toHaveLength(clean.blocked);
		expect(faults.planted).toBe(totals.faulty);
		expect(clean.candidates).toBe(totals.clean);
	});

	it('says where it is, what the numbers do not show and what was not checked', () => {
		for (const phrase of [
			'https://wolfwdavid.github.io/runledger/',
			'synthetic',
			'No model was trained or served',
			'never used in production',
			'held in memory',
			'caught by construction',
			'No screen reader',
			'Chromium',
			'No automated accessibility scanner',
			'E2E_PORT'
		]) {
			expect(flat, phrase).toContain(phrase);
		}
	});

	it('comes with the MIT licence', () => {
		const licence = read('../../LICENSE');
		expect(licence.startsWith('MIT License')).toBe(true);
		expect(licence).toContain('Copyright (c) 2026 David White Wolf');
	});
});
