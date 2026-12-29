import { describe, expect, it } from 'vitest';
import type { Check, Policy, Run, SliceResult } from './schemas.ts';
import { decisionChanges } from './whatif.ts';

// The hand world of gate.test.ts: two slices whose repeats give a noise band of 10.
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

// Under H: same passes, slow140 passes (140 is within 150), slow200 is blocked by latency,
// old is blocked by the evaluation set.
const CANDIDATES = [
	candidate('same', {}),
	candidate('slow140', { latency: { p50Ms: 40, p95Ms: 140 } }),
	candidate('slow200', { latency: { p50Ms: 40, p95Ms: 200 } }),
	candidate('old', { evalSetVersion: 2 })
];

const row = (
	kind: Check['kind'],
	measured: number,
	threshold: number,
	outcome: 'pass' | 'fail'
): Check => ({ kind, slice: null, measured, threshold, band: null, outcome, reason: null });

describe('decisions that change under an edited policy', () => {
	it('nothing changes when the policy is the same', () => {
		expect(decisionChanges(CANDIDATES, P, H, H)).toEqual({ passBase: 2, passEdited: 2, changed: [] });
	});

	it('a tighter latency budget blocks the candidate between the two budgets', () => {
		expect(decisionChanges(CANDIDATES, P, H, { ...H, p95BudgetMs: 130 })).toEqual({
			passBase: 2,
			passEdited: 1,
			changed: [
				{ runId: 'slow140', base: 'pass', edited: 'block', checks: [row('latency', 140, 130, 'fail')] }
			]
		});
	});

	it('a looser latency budget lets the slow candidate pass', () => {
		expect(decisionChanges(CANDIDATES, P, H, { ...H, p95BudgetMs: 250 })).toEqual({
			passBase: 2,
			passEdited: 3,
			changed: [
				{ runId: 'slow200', base: 'block', edited: 'pass', checks: [row('latency', 200, 250, 'pass')] }
			]
		});
	});

	it('another required evaluation set swaps who passes; a run blocked under both is not listed', () => {
		expect(decisionChanges(CANDIDATES, P, H, { ...H, requiredEvalSetVersion: 2 })).toEqual({
			passBase: 2,
			passEdited: 1,
			changed: [
				{ runId: 'same', base: 'pass', edited: 'block', checks: [row('evalSet', 3, 2, 'fail')] },
				{ runId: 'slow140', base: 'pass', edited: 'block', checks: [row('evalSet', 3, 2, 'fail')] },
				{ runId: 'old', base: 'block', edited: 'pass', checks: [row('evalSet', 2, 2, 'pass')] }
			]
		});
	});

	it('does not change the runs or the policies it is given', () => {
		const before = structuredClone([CANDIDATES, P, H]);
		decisionChanges(CANDIDATES, P, H, { ...H, p95BudgetMs: 130 });
		expect([CANDIDATES, P, H]).toEqual(before);
	});
});
