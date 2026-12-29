import { describe, expect, it } from 'vitest';
import { compare } from './compare.ts';
import type { Run, SliceResult } from './schemas.ts';

// Hand arithmetic, as in gate.test.ts. A list [m - 10, m, m, m, m + 10] has sample variance
// (100 + 100) / 4 = 50, so two such lists give a noise band of sqrt(50 + 50) = 10.
const slice = (name: string, mean: number, samples = 1000): SliceResult => ({
	slice: name,
	samples,
	repeatsBp: [mean - 10, mean, mean, mean, mean + 10],
	accuracyBp: mean
});

const B: Run = {
	id: 'b',
	stage: 'production',
	parentId: null,
	config: { learningRateE6: 300, batchSize: 64, layers: 6, trainSeed: 1 },
	evalSetVersion: 3,
	slices: [slice('s1', 9000), slice('s2', 8000), slice('s3', 7000), slice('s4', 6000)],
	overallBp: 7500,
	latency: { p50Ms: 40, p95Ms: 120 },
	curve: [
		{ step: 100, accuracyBp: 5000, lossMilli: 1500 },
		{ step: 200, accuracyBp: 7500, lossMilli: 700 }
	]
};

// Slice changes against b: +10, +11, -11 and 0.
const A: Run = {
	...B,
	id: 'a',
	stage: 'candidate',
	parentId: 'b',
	config: { learningRateE6: 300, batchSize: 128, layers: 6, trainSeed: 2 },
	slices: [slice('s1', 9010), slice('s2', 8011), slice('s3', 6989), slice('s4', 6000)],
	curve: [
		{ step: 100, accuracyBp: 5100, lossMilli: 1400 },
		{ step: 200, accuracyBp: 7600, lossMilli: 650 },
		{ step: 300, accuracyBp: 7700, lossMilli: 600 }
	]
};

describe('slices against one noise band', () => {
	it('marks a change beyond the band only when it is strictly larger', () => {
		expect(compare(A, B).slices).toEqual([
			{ slice: 's1', aBp: 9010, bBp: 9000, changeBp: 10, band: 10, beyond: false },
			{ slice: 's2', aBp: 8011, bBp: 8000, changeBp: 11, band: 10, beyond: true },
			{ slice: 's3', aBp: 6989, bBp: 7000, changeBp: -11, band: 10, beyond: true },
			{ slice: 's4', aBp: 6000, bBp: 6000, changeBp: 0, band: 10, beyond: false }
		]);
	});

	it('the change is a minus b', () => {
		expect(compare(B, A).slices.map((row) => row.changeBp)).toEqual([-10, -11, 11, 0]);
	});

	it('has no band from a single evaluation', () => {
		const once: Run = {
			...A,
			slices: [{ slice: 's1', samples: 1000, repeatsBp: [9050], accuracyBp: 9050 }]
		};
		expect(compare(once, B).slices).toEqual([
			{ slice: 's1', aBp: 9050, bBp: 9000, changeBp: 50, band: null, beyond: null }
		]);
	});

	it('has nothing to say about a slice the other run lacks', () => {
		const extra: Run = { ...A, slices: [slice('s9', 9050)] };
		expect(compare(extra, B).slices).toEqual([
			{ slice: 's9', aBp: 9050, bBp: null, changeBp: null, band: null, beyond: null }
		]);
	});
});

describe('configuration', () => {
	it('lists the six settings in order and marks exactly the ones that differ', () => {
		expect(compare(A, B).config).toEqual([
			{ field: 'learningRateE6', a: 300, b: 300, differs: false },
			{ field: 'batchSize', a: 128, b: 64, differs: true },
			{ field: 'layers', a: 6, b: 6, differs: false },
			{ field: 'trainSeed', a: 2, b: 1, differs: true },
			{ field: 'evalSetVersion', a: 3, b: 3, differs: false },
			{ field: 'parentId', a: 'b', b: null, differs: true }
		]);
	});

	it('finds no difference between a run and itself', () => {
		const same = compare(A, A);
		expect(same.config.filter((row) => row.differs)).toEqual([]);
		expect(same.slices.map((row) => row.changeBp)).toEqual([0, 0, 0, 0]);
		expect(same.slices.filter((row) => row.beyond !== false)).toEqual([]);
	});
});

describe('curves', () => {
	it('pairs points by step, with nulls where the other run has none', () => {
		expect(compare(A, B).curve).toEqual([
			{ step: 100, aAccuracyBp: 5100, aLossMilli: 1400, bAccuracyBp: 5000, bLossMilli: 1500 },
			{ step: 200, aAccuracyBp: 7600, aLossMilli: 650, bAccuracyBp: 7500, bLossMilli: 700 },
			{ step: 300, aAccuracyBp: 7700, aLossMilli: 600, bAccuracyBp: null, bLossMilli: null }
		]);
	});
});

it('does not change the runs it is given', () => {
	const before = structuredClone([A, B]);
	compare(A, B);
	expect([A, B]).toEqual(before);
});
