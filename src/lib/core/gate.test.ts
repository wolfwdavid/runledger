import { describe, expect, it } from 'vitest';
import { DEFAULT_POLICY_DATA } from '../data/policy.ts';
import { evaluate, noiseBandBp } from './gate.ts';
import { parsePolicy } from './policy.ts';
import { RUNS } from './runs.ts';
import { RunSchema, type Check, type Policy, type Run, type SliceResult } from './schemas.ts';

// Hand arithmetic. Each list [m - 10, m, m, m, m + 10] has squared deviations 100 + 0 + 0 + 0 + 100
// = 200, so its sample variance is 200 / 4 = 50. Two such lists give a noise band of
// sqrt(50 + 50) = 10, and under a multiple of 2.0 a threshold of 20 * 10 / 10 = 20.
// Shifting a list by a constant keeps its variance.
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

const candidate = (changes: Partial<Run>): Run => ({
	...P,
	id: 'c',
	stage: 'candidate',
	parentId: 'p',
	...changes
});

// Case 2: slice a up 100, slice b down 21;
// overall floor((9100 * 1000 + 7979 * 500) / 1500) = floor(13089500 / 1500) = 8726.
const A_UP: SliceResult = { ...A, repeatsBp: [9090, 9100, 9100, 9100, 9110], accuracyBp: 9100 };
const B_DOWN_21: SliceResult = {
	...B,
	repeatsBp: [7969, 7979, 7979, 7979, 7989],
	accuracyBp: 7979
};

const row = (
	kind: Check['kind'],
	slice: string | null,
	measured: number,
	threshold: number,
	band: number | null,
	outcome: 'pass' | 'fail'
): Check => ({ kind, slice, measured, threshold, band, outcome, reason: null });

const notComputable = (kind: Check['kind'], slice: string | null, reason: string): Check => ({
	kind,
	slice,
	measured: null,
	threshold: null,
	band: null,
	outcome: 'not_computable',
	reason
});

const failed = (checks: Check[]): string[] =>
	checks.filter((check) => check.outcome !== 'pass').map((check) => check.slice ?? check.kind);

describe('noise band', () => {
	it('is 10 for two lists of variance 50', () => {
		expect(noiseBandBp(A.repeatsBp, B.repeatsBp)).toBe(10);
	});

	it('is not computable from one value', () => {
		expect(noiseBandBp([7979], B.repeatsBp)).toBeNull();
		expect(noiseBandBp(A.repeatsBp, [8000])).toBeNull();
	});

	it('is 0 when nothing varies', () => {
		expect(noiseBandBp([8000, 8000, 8000], [9000, 9000])).toBe(0);
	});
});

describe('hand-computed gate cases', () => {
	it('the hand runs are valid runs', () => {
		for (const run of [P, candidate({}), candidate({ slices: [A_UP, B_DOWN_21] })]) {
			expect(RunSchema.parse(run)).toEqual(run);
		}
	});

	it('1: an identical candidate passes all six checks, in order', () => {
		expect(evaluate(candidate({}), P, H)).toEqual({
			outcome: 'pass',
			checks: [
				row('overall', null, 8666, 8600, null, 'pass'),
				row('slice', 'a', 0, 20, 10, 'pass'),
				row('slice', 'b', 0, 20, 10, 'pass'),
				row('latency', null, 120, 150, null, 'pass'),
				row('samples', 'b', 500, 400, null, 'pass'),
				row('evalSet', null, 3, 3, null, 'pass')
			]
		});
	});

	it('2: a better overall score does not hide one slice dropping beyond the band', () => {
		const decision = evaluate(candidate({ slices: [A_UP, B_DOWN_21], overallBp: 8726 }), P, H);
		expect(decision.outcome).toBe('block');
		expect(failed(decision.checks)).toEqual(['b']);
		expect(decision.checks[0]).toEqual(row('overall', null, 8726, 8600, null, 'pass'));
		expect(decision.checks[1]).toEqual(row('slice', 'a', -100, 20, 10, 'pass'));
		expect(decision.checks[2]).toEqual(row('slice', 'b', 21, 20, 10, 'fail'));
	});

	it('3: a drop equal to the threshold passes', () => {
		const b = { ...B, repeatsBp: [7970, 7980, 7980, 7980, 7990], accuracyBp: 7980 };
		const decision = evaluate(candidate({ slices: [A, b] }), P, H);
		expect(decision.checks[2]).toEqual(row('slice', 'b', 20, 20, 10, 'pass'));
		expect(decision.outcome).toBe('pass');
	});

	it('4: a drop inside the band passes', () => {
		const b = { ...B, repeatsBp: [7985, 7995, 7995, 7995, 8005], accuracyBp: 7995 };
		const decision = evaluate(candidate({ slices: [A, b] }), P, H);
		expect(decision.checks[2]).toEqual(row('slice', 'b', 5, 20, 10, 'pass'));
		expect(decision.outcome).toBe('pass');
	});

	it('5: overall accuracy below the minimum fails, at the minimum passes', () => {
		const below = evaluate(candidate({ overallBp: 8599 }), P, H);
		expect(below.checks[0]).toEqual(row('overall', null, 8599, 8600, null, 'fail'));
		expect(below.outcome).toBe('block');
		expect(failed(below.checks)).toEqual(['overall']);
		const at = evaluate(candidate({ overallBp: 8600 }), P, H);
		expect(at.checks[0]).toEqual(row('overall', null, 8600, 8600, null, 'pass'));
		expect(at.outcome).toBe('pass');
	});

	it('6: p95 latency over the budget fails, at the budget passes', () => {
		const over = evaluate(candidate({ latency: { p50Ms: 40, p95Ms: 151 } }), P, H);
		expect(over.checks[3]).toEqual(row('latency', null, 151, 150, null, 'fail'));
		expect(over.outcome).toBe('block');
		expect(failed(over.checks)).toEqual(['latency']);
		const at = evaluate(candidate({ latency: { p50Ms: 40, p95Ms: 150 } }), P, H);
		expect(at.checks[3]).toEqual(row('latency', null, 150, 150, null, 'pass'));
		expect(at.outcome).toBe('pass');
	});

	it('7: a slice with too few samples fails, at the minimum passes', () => {
		const short = evaluate(candidate({ slices: [A, { ...B, samples: 399 }] }), P, H);
		expect(short.checks[4]).toEqual(row('samples', 'b', 399, 400, null, 'fail'));
		expect(short.outcome).toBe('block');
		expect(failed(short.checks)).toEqual(['b']);
		const at = evaluate(candidate({ slices: [A, { ...B, samples: 400 }] }), P, H);
		expect(at.checks[4]).toEqual(row('samples', 'b', 400, 400, null, 'pass'));
		expect(at.outcome).toBe('pass');
	});

	it('8: another evaluation set version fails', () => {
		const decision = evaluate(candidate({ evalSetVersion: 2 }), P, H);
		expect(decision.checks[5]).toEqual(row('evalSet', null, 2, 3, null, 'fail'));
		expect(decision.outcome).toBe('block');
		expect(failed(decision.checks)).toEqual(['evalSet']);
	});

	it('9: every failure is reported, not only the first', () => {
		const decision = evaluate(
			candidate({
				slices: [A_UP, { ...B_DOWN_21, samples: 399 }],
				overallBp: 8599,
				latency: { p50Ms: 40, p95Ms: 151 },
				evalSetVersion: 2
			}),
			P,
			H
		);
		expect(decision.outcome).toBe('block');
		expect(
			decision.checks.filter((check) => check.outcome === 'fail').map((check) => check.kind)
		).toEqual(['overall', 'slice', 'latency', 'samples', 'evalSet']);
		expect(decision.checks[2]).toEqual(row('slice', 'b', 21, 20, 10, 'fail'));
		expect(decision.checks.filter((check) => check.outcome !== 'fail')).toEqual([
			row('slice', 'a', -100, 20, 10, 'pass')
		]);
	});

	it('10: too few repeats blocks with a reason and no NaN', () => {
		const decision = evaluate(
			candidate({ slices: [A, { ...B, repeatsBp: [7979], accuracyBp: 7979 }] }),
			P,
			H
		);
		expect(decision.checks[2]).toEqual(
			notComputable(
				'slice',
				'b',
				'The noise band needs at least 2 repeated evaluations of both runs.'
			)
		);
		expect(decision.outcome).toBe('block');
		expect(JSON.stringify(decision)).not.toMatch(/NaN|Infinity/);
	});

	it('11: a slice the candidate has no result for blocks with a reason', () => {
		const decision = evaluate(candidate({ slices: [A] }), P, H);
		expect(decision.checks[2]).toEqual(
			notComputable('slice', 'b', 'The candidate has no result for this slice.')
		);
		expect(decision.checks[4]).toEqual(row('samples', 'a', 1000, 400, null, 'pass'));
		expect(decision.outcome).toBe('block');
	});

	it('12: a candidate with no slices blocks on both slices and on the sample count', () => {
		const decision = evaluate(candidate({ slices: [] }), P, H);
		expect(decision.checks).toHaveLength(6);
		expect(decision.checks[1]).toEqual(
			notComputable('slice', 'a', 'The candidate has no result for this slice.')
		);
		expect(decision.checks[2]).toEqual(
			notComputable('slice', 'b', 'The candidate has no result for this slice.')
		);
		expect(decision.checks[4]).toEqual(
			notComputable('samples', null, 'The candidate has no slice results.')
		);
		expect(decision.outcome).toBe('block');
	});

	it('13: a band of zero is computable: no drop passes, any drop fails', () => {
		const flat = (value: number): SliceResult => ({
			...B,
			repeatsBp: [value, value, value, value, value],
			accuracyBp: value
		});
		const production = { ...P, slices: [A, flat(8000)] };
		const same = evaluate(candidate({ slices: [A, flat(8000)] }), production, H);
		expect(same.checks[2]).toEqual(row('slice', 'b', 0, 0, 0, 'pass'));
		expect(same.outcome).toBe('pass');
		const lower = evaluate(candidate({ slices: [A, flat(7999)] }), production, H);
		expect(lower.checks[2]).toEqual(row('slice', 'b', 1, 0, 0, 'fail'));
		expect(lower.outcome).toBe('block');
	});
});

describe('decisions over the generated runs', () => {
	// Shape only. Nothing here counts or records outcomes.
	it('have ten checks in the fixed order, finite numbers and a consistent outcome', () => {
		const parsed = parsePolicy(DEFAULT_POLICY_DATA);
		if (!parsed.ok) throw new Error(parsed.message);
		const production = RUNS[0];
		for (const run of RUNS.slice(1)) {
			const decision = evaluate(run, production, parsed.policy);
			expect(decision.checks.map((check) => check.kind)).toEqual([
				'overall',
				'slice',
				'slice',
				'slice',
				'slice',
				'slice',
				'slice',
				'latency',
				'samples',
				'evalSet'
			]);
			for (const check of decision.checks) {
				for (const value of [check.measured, check.threshold, check.band]) {
					if (value !== null) expect(Number.isFinite(value)).toBe(true);
				}
			}
			expect(decision.outcome === 'block').toBe(
				decision.checks.some((check) => check.outcome !== 'pass')
			);
		}
	});
});
