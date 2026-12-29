import { describe, expect, it } from 'vitest';
import { DEFAULT_POLICY_DATA } from '../data/policy.ts';
import {
	CANDIDATE_COUNT,
	FAULT_KINDS,
	SEED,
	SLICES,
	generate,
	halfWidth,
	lehmer
} from './generator.ts';
import { PolicySchema, RunSchema, type Run } from './schemas.ts';
import { TRUTH } from './truth.ts';

const { runs, truth } = generate();
const production = runs[0];
const candidates = runs.slice(1);
const ids = Array.from({ length: 61 }, (_, index) => 'r' + String(index).padStart(3, '0'));
const withFault = (kind: string): string[] => ids.filter((id) => truth[id] === kind);

describe('random numbers', () => {
	it('matches the published Park-Miller value after 10000 steps from 1', () => {
		const next = lehmer(1);
		let value = 0;
		for (let step = 0; step < 10000; step++) value = next();
		expect(value).toBe(399268537);
	});

	it('uses the fixed seed', () => {
		expect(SEED).toBe(20261228);
	});
});

describe('half-width of the repeat spread', () => {
	it('gives the designed values for the six current slice sizes', () => {
		expect(SLICES.map((slice) => halfWidth(slice.v3))).toEqual([70, 81, 94, 115, 133, 178]);
	});
});

describe('generated runs', () => {
	it('are 61 runs, r000 to r060, one production and 60 candidates', () => {
		expect(CANDIDATE_COUNT).toBe(60);
		expect(runs.map((run) => run.id)).toEqual(ids);
		expect(runs.map((run) => run.stage)).toEqual(
			ids.map((_, index) => (index === 0 ? 'production' : 'candidate'))
		);
	});

	it('are the same on every call', () => {
		expect(generate()).toEqual({ runs, truth });
	});

	it('pass the strict schema and carry no fault', () => {
		for (const run of runs) {
			expect(RunSchema.parse(run)).toEqual(run);
			expect(Object.keys(run)).not.toContain('fault');
			expect(Object.keys(run)).not.toContain('truth');
		}
		const text = JSON.stringify(runs);
		for (const kind of FAULT_KINDS) expect(text).not.toContain(kind);
	});

	it('have six slices, five repeats, ten curve points and sane numbers', () => {
		for (const run of runs) {
			expect(run.slices.map((result) => result.slice)).toEqual(SLICES.map((slice) => slice.id));
			for (const result of run.slices) {
				expect(result.repeatsBp).toHaveLength(5);
				for (const value of [...result.repeatsBp, result.accuracyBp]) {
					expect(value).toBeGreaterThanOrEqual(0);
					expect(value).toBeLessThanOrEqual(10000);
				}
			}
			expect(run.curve.map((point) => point.step)).toEqual([
				100, 200, 300, 400, 500, 600, 700, 800, 900, 1000
			]);
			expect(run.curve[9].accuracyBp).toBe(run.overallBp);
			for (const value of [run.overallBp, ...run.curve.map((point) => point.accuracyBp)]) {
				expect(value).toBeGreaterThanOrEqual(0);
				expect(value).toBeLessThanOrEqual(10000);
			}
			expect(run.latency.p50Ms).toBeLessThanOrEqual(run.latency.p95Ms);
		}
	});

	it('derive slice accuracy from the repeats and overall accuracy from the slices', () => {
		for (const run of runs) {
			let weighted = 0;
			let total = 0;
			for (const result of run.slices) {
				const sum = result.repeatsBp.reduce((left, right) => left + right, 0);
				expect(result.accuracyBp).toBe(Math.floor(sum / 5));
				weighted += result.accuracyBp * result.samples;
				total += result.samples;
			}
			expect(run.overallBp).toBe(Math.floor(weighted / total));
		}
	});

	it('have the designed production run and a parent for every candidate', () => {
		expect(production.parentId).toBeNull();
		expect(production.evalSetVersion).toBe(3);
		expect(production.slices.map((result) => result.samples)).toEqual(
			SLICES.map((slice) => slice.v3)
		);
		expect(production.latency).toEqual({ p50Ms: 40, p95Ms: 120 });
		candidates.forEach((run, index) => {
			// index + 1 is the run's own number: its parent is production or an earlier candidate.
			expect(ids.slice(0, index + 1)).toContain(run.parentId);
		});
	});
});

describe('planted faults', () => {
	it('are recorded for r001 to r060: six of each kind and 36 clean', () => {
		expect(Object.keys(truth).sort()).toEqual(ids.slice(1));
		for (const kind of FAULT_KINDS) expect(withFault(kind)).toHaveLength(6);
		expect(withFault('none')).toHaveLength(36);
	});

	it('stale runs, and only they, are on evaluation set version 2 with its sizes', () => {
		const stale = runs.filter((run) => run.evalSetVersion === 2);
		expect(stale.map((run) => run.id)).toEqual(withFault('stale-eval-set'));
		for (const run of stale) {
			expect(run.slices.map((result) => result.samples)).toEqual(SLICES.map((slice) => slice.v2));
		}
	});

	it('truncated runs, and only they, have exactly one short slice on version 3', () => {
		const short = (run: Run): number =>
			run.slices.filter((result, index) => result.samples < SLICES[index].v3).length;
		const truncated = runs.filter((run) => run.evalSetVersion === 3 && short(run) > 0);
		expect(truncated.map((run) => run.id)).toEqual(withFault('too-few-samples'));
		for (const run of truncated) expect(short(run)).toBe(1);
	});

	it('a slice regression hides behind a better overall score', () => {
		for (const id of withFault('slice-regression')) {
			const run = runs.find((candidate) => candidate.id === id);
			expect(run?.overallBp, id).toBeGreaterThan(production.overallBp);
		}
	});

	it('truth.ts holds the same record', () => {
		expect(TRUTH).toEqual(truth);
	});
});

describe('pins', () => {
	// These two runs pin the generator. They were recorded once, from the first run that passed
	// the tests above, and are never edited to make a later change pass.
	it('production run', () => {
		expect(production).toEqual(PINNED_R000);
	});

	it('last candidate', () => {
		expect(runs[60]).toEqual(PINNED_R060);
	});

	it('default policy', () => {
		expect(PolicySchema.parse(DEFAULT_POLICY_DATA)).toEqual({
			minOverallBp: 9040,
			sliceBandMultipleTenths: 20,
			p95BudgetMs: 150,
			minSamplesPerSlice: 400,
			requiredEvalSetVersion: 3
		});
	});
});

const PINNED_R000: Run = {"id":"r000","stage":"production","parentId":null,"config":{"learningRateE6":3000,"batchSize":128,"layers":6,"trainSeed":452},"evalSetVersion":3,"slices":[{"slice":"billing","samples":3200,"repeatsBp":[9246,9315,9318,9347,9236],"accuracyBp":9292},{"slice":"shipping","samples":2400,"repeatsBp":[9073,9125,9121,9151,9075],"accuracyBp":9109},{"slice":"returns","samples":1800,"repeatsBp":[8939,9015,8986,8995,8974],"accuracyBp":8981},{"slice":"account","samples":1200,"repeatsBp":[8854,8876,8845,8908,8981],"accuracyBp":8892},{"slice":"technical","samples":900,"repeatsBp":[8584,8776,8599,8777,8643],"accuracyBp":8675},{"slice":"other","samples":500,"repeatsBp":[8303,8424,8239,8427,8500],"accuracyBp":8378}],"overallBp":9042,"latency":{"p50Ms":40,"p95Ms":120},"curve":[{"step":100,"accuracyBp":6044,"lossMilli":1435},{"step":200,"accuracyBp":6671,"lossMilli":1199},{"step":300,"accuracyBp":7228,"lossMilli":987},{"step":400,"accuracyBp":7698,"lossMilli":816},{"step":500,"accuracyBp":8105,"lossMilli":662},{"step":600,"accuracyBp":8443,"lossMilli":531},{"step":700,"accuracyBp":8699,"lossMilli":436},{"step":800,"accuracyBp":8881,"lossMilli":369},{"step":900,"accuracyBp":8994,"lossMilli":325},{"step":1000,"accuracyBp":9042,"lossMilli":303}]};
const PINNED_R060: Run = {"id":"r060","stage":"candidate","parentId":"r000","config":{"learningRateE6":3000,"batchSize":64,"layers":12,"trainSeed":687},"evalSetVersion":3,"slices":[{"slice":"billing","samples":3200,"repeatsBp":[9509,9467,9516,9448,9500],"accuracyBp":9488},{"slice":"shipping","samples":2400,"repeatsBp":[9244,9347,9256,9245,9268],"accuracyBp":9272},{"slice":"returns","samples":1800,"repeatsBp":[9202,9175,9143,9198,9250],"accuracyBp":9193},{"slice":"account","samples":1200,"repeatsBp":[9164,9176,8966,8988,8959],"accuracyBp":9050},{"slice":"technical","samples":900,"repeatsBp":[8898,8924,8972,8939,8972],"accuracyBp":8941},{"slice":"other","samples":500,"repeatsBp":[7929,7789,7994,7814,7910],"accuracyBp":7887}],"overallBp":9201,"latency":{"p50Ms":37,"p95Ms":114},"curve":[{"step":100,"accuracyBp":6445,"lossMilli":1355},{"step":200,"accuracyBp":7020,"lossMilli":1137},{"step":300,"accuracyBp":7527,"lossMilli":945},{"step":400,"accuracyBp":7972,"lossMilli":773},{"step":500,"accuracyBp":8351,"lossMilli":625},{"step":600,"accuracyBp":8654,"lossMilli":511},{"step":700,"accuracyBp":8888,"lossMilli":424},{"step":800,"accuracyBp":9065,"lossMilli":352},{"step":900,"accuracyBp":9163,"lossMilli":317},{"step":1000,"accuracyBp":9201,"lossMilli":310}]};
