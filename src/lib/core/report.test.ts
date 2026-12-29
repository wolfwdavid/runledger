import { describe, expect, it } from 'vitest';
import type { Truth } from './generator.ts';
import { report, ResultsSchema } from './report.ts';
import type { Check, Policy, Run, SliceResult } from './schemas.ts';

// A small world worked out by hand, the same one the gate's own tests use.
// Each list [m - 10, m, m, m, m + 10] has squared deviations 100 + 0 + 0 + 0 + 100 = 200, so its
// sample variance is 200 / 4 = 50. Two such lists give a noise band of sqrt(50 + 50) = 10, and
// under a multiple of 2.0 a slice threshold of 20 * 10 / 10 = 20.
const H: Policy = {
	minOverallBp: 8600,
	sliceBandMultipleTenths: 20,
	p95BudgetMs: 150,
	minSamplesPerSlice: 400,
	requiredEvalSetVersion: 3
};

const A: SliceResult = {
	slice: 'a',
	samples: 1000,
	repeatsBp: [8990, 9000, 9000, 9000, 9010],
	accuracyBp: 9000
};
const B: SliceResult = {
	slice: 'b',
	samples: 500,
	repeatsBp: [7990, 8000, 8000, 8000, 8010],
	accuracyBp: 8000
};

// Overall: floor((9000 * 1000 + 8000 * 500) / 1500) = floor(13000000 / 1500) = 8666.
const P: Run = {
	id: 'p',
	stage: 'production',
	parentId: null,
	config: { learningRateE6: 300, batchSize: 64, layers: 6, trainSeed: 1 },
	evalSetVersion: 3,
	slices: [A, B],
	overallBp: 8666,
	latency: { p50Ms: 40, p95Ms: 120 },
	curve: []
};

const candidate = (id: string, changes: Partial<Run>): Run => ({
	...P,
	id,
	stage: 'candidate',
	parentId: 'p',
	...changes
});

const B_DOWN_21: SliceResult = {
	...B,
	repeatsBp: [7969, 7979, 7979, 7979, 7989],
	accuracyBp: 7979
};
const B_DOWN_20: SliceResult = {
	...B,
	repeatsBp: [7970, 7980, 7980, 7980, 7990],
	accuracyBp: 7980
};

const CANDIDATES: Run[] = [
	// h1: p95 200 is over the budget of 150. Latency fails: blocked, and latency is its fault.
	candidate('h1', { latency: { p50Ms: 40, p95Ms: 200 } }),
	// h2: p95 150 is not over 150. Every check passes: the fault gets through.
	candidate('h2', { latency: { p50Ms: 40, p95Ms: 150 } }),
	// h3: slice b down 21, which is over 20. Overall floor((9000 * 1000 + 7979 * 500) / 1500)
	// = floor(12989500 / 1500) = 8659, not under 8600. Slice b fails: caught.
	candidate('h3', { slices: [A, B_DOWN_21], overallBp: 8659 }),
	// h4: slice b down 20, which is not over 20. Overall floor((9000 * 1000 + 7980 * 500) / 1500)
	// = floor(12990000 / 1500) = 8660. Every check passes: the fault gets through.
	candidate('h4', { slices: [A, B_DOWN_20], overallBp: 8660 }),
	// h5: said to have too few samples, but its smallest slice has 500, not under 400. It is on
	// evaluation set 2, not 3: blocked, but not by the samples check.
	candidate('h5', { evalSetVersion: 2 }),
	// h6: the same as production. Every check passes.
	candidate('h6', {}),
	// h7: clean, p95 151 is over 150. Blocked by latency.
	candidate('h7', { latency: { p50Ms: 40, p95Ms: 151 } }),
	// h8: clean, overall 8599 is under 8600. Blocked by overall accuracy.
	candidate('h8', { overallBp: 8599 })
];

const TRUTH_H: Truth = {
	h1: 'latency-blowup',
	h2: 'latency-blowup',
	h3: 'slice-regression',
	h4: 'slice-regression',
	h5: 'too-few-samples',
	h6: 'none',
	h7: 'none',
	h8: 'none'
};

const row = (
	kind: Check['kind'],
	slice: string | null,
	measured: number,
	threshold: number,
	band: number | null,
	outcome: 'pass' | 'fail'
): Check => ({ kind, slice, measured, threshold, band, outcome, reason: null });

describe('the gate report on a hand-computed case', () => {
	const results = report(CANDIDATES, P, TRUTH_H, H);

	it('records the policy and the production run it was computed with', () => {
		expect(results.policy).toEqual(H);
		expect(results.production).toEqual({ id: 'p', overallBp: 8666 });
	});

	it('counts candidates, faulty and clean, blocked and passed', () => {
		// Blocked: h1, h3, h5, h7, h8. Passed: h2, h4, h6.
		expect(results.totals).toEqual({ candidates: 8, faulty: 5, clean: 3, blocked: 5, passed: 3 });
	});

	it('counts each fault kind as caught, blocked for another reason or passed', () => {
		expect(results.kinds).toEqual([
			{ kind: 'slice-regression', planted: 2, caught: 1, blockedOtherReason: 0, passed: 1 },
			{ kind: 'latency-blowup', planted: 2, caught: 1, blockedOtherReason: 0, passed: 1 },
			{ kind: 'too-few-samples', planted: 1, caught: 0, blockedOtherReason: 1, passed: 0 },
			{ kind: 'stale-eval-set', planted: 0, caught: 0, blockedOtherReason: 0, passed: 0 }
		]);
		expect(results.faults).toEqual({ planted: 5, caught: 2, blockedOtherReason: 1, passed: 2 });
	});

	it('counts clean candidates blocked, and by which check', () => {
		expect(results.clean).toEqual({ candidates: 3, blocked: 2, passed: 1 });
		expect(results.cleanBlockedByCheck).toEqual([
			{ check: 'overall', count: 1 },
			{ check: 'slice', count: 0 },
			{ check: 'latency', count: 1 },
			{ check: 'samples', count: 0 },
			{ check: 'evalSet', count: 0 }
		]);
	});

	it('lists the misses with the checks that should have caught them', () => {
		expect(results.missed).toEqual([
			{ runId: 'h2', kind: 'latency-blowup', checks: [row('latency', null, 150, 150, null, 'pass')] },
			{
				runId: 'h4',
				kind: 'slice-regression',
				checks: [row('slice', 'a', 0, 20, 10, 'pass'), row('slice', 'b', 20, 20, 10, 'pass')]
			}
		]);
	});

	it('lists the faults blocked for another reason with both checks', () => {
		expect(results.otherReason).toEqual([
			{
				runId: 'h5',
				kind: 'too-few-samples',
				checks: [row('samples', 'b', 500, 400, null, 'pass'), row('evalSet', null, 2, 3, null, 'fail')]
			}
		]);
	});

	it('lists the false blocks with the checks that blocked them', () => {
		expect(results.falseBlocks).toEqual([
			{ runId: 'h7', kind: 'none', checks: [row('latency', null, 151, 150, null, 'fail')] },
			{ runId: 'h8', kind: 'none', checks: [row('overall', null, 8599, 8600, null, 'fail')] }
		]);
	});

	it('has the shape of a result and survives JSON', () => {
		expect(() => ResultsSchema.parse(results)).not.toThrow();
		const text = JSON.stringify(results);
		expect(text).not.toContain('NaN');
		expect(JSON.parse(text)).toEqual(results);
	});

	it('gives the same result for candidates in reverse order', () => {
		expect(report([...CANDIDATES].reverse(), P, TRUTH_H, H)).toEqual(results);
	});
});

describe('the gate report, variants', () => {
	it('counts a clean candidate blocked by two checks once, and under both checks', () => {
		const both = candidate('h9', { latency: { p50Ms: 40, p95Ms: 151 }, overallBp: 8599 });
		const results = report([both], P, { h9: 'none' }, H);
		expect(results.clean).toEqual({ candidates: 1, blocked: 1, passed: 0 });
		expect(results.cleanBlockedByCheck).toEqual([
			{ check: 'overall', count: 1 },
			{ check: 'slice', count: 0 },
			{ check: 'latency', count: 1 },
			{ check: 'samples', count: 0 },
			{ check: 'evalSet', count: 0 }
		]);
		expect(results.falseBlocks.map((entry) => entry.runId)).toEqual(['h9']);
		expect(results.falseBlocks[0].checks).toEqual([
			row('overall', null, 8599, 8600, null, 'fail'),
			row('latency', null, 151, 150, null, 'fail')
		]);
	});

	it('counts a slice check that cannot be computed as a catch of a slice regression', () => {
		const missing = candidate('h9', { slices: [A] });
		const results = report([missing], P, { h9: 'slice-regression' }, H);
		expect(results.kinds[0]).toEqual({
			kind: 'slice-regression',
			planted: 1,
			caught: 1,
			blockedOtherReason: 0,
			passed: 0
		});
		expect(results.missed).toEqual([]);
		expect(results.otherReason).toEqual([]);
	});

	it('throws, naming the run, when a candidate has no entry in the record', () => {
		expect(() => report([candidate('h9', {})], P, {}, H)).toThrow(/h9/);
	});
});
