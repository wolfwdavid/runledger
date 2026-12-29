import type { Run } from './schemas.ts';

// Everything below is fixed: the measured results depend on it, so it is not changed once they
// are known. Arithmetic is + - * / %, Math.floor and Math.sqrt only, all exact or correctly
// rounded, so every machine produces the same runs.

export const SEED = 20261228;
export const CANDIDATE_COUNT = 60;

// Evaluation set version 3 is current; version 2 is the stale one.
export const SLICES = [
	{ id: 'billing', v3: 3200, v2: 3000, productionBp: 9300 },
	{ id: 'shipping', v3: 2400, v2: 2200, productionBp: 9150 },
	{ id: 'returns', v3: 1800, v2: 1600, productionBp: 9000 },
	{ id: 'account', v3: 1200, v2: 1000, productionBp: 8900 },
	{ id: 'technical', v3: 900, v2: 700, productionBp: 8700 },
	{ id: 'other', v3: 500, v2: 450, productionBp: 8400 }
] as const;

export const FAULT_KINDS = [
	'slice-regression',
	'latency-blowup',
	'too-few-samples',
	'stale-eval-set'
] as const;
export type FaultKind = (typeof FAULT_KINDS)[number];
export type Truth = Record<string, FaultKind | 'none'>;

const FAULTS_PER_KIND = 6;

// Park-Miller. The product stays below 2 to the 53rd, so it is exact in a double.
export function lehmer(seed: number): () => number {
	let state = seed;
	return () => (state = (state * 48271) % 2147483647);
}

// Half-width, in basis points, of the spread of repeated evaluations on n samples.
export const halfWidth = (n: number): number => Math.floor(4000 / Math.sqrt(n));

const runId = (index: number): string => 'r' + String(index).padStart(3, '0');

export function generate(): { runs: Run[]; truth: Truth } {
	const next = lehmer(SEED);
	const pick = (n: number): number => next() % n;

	// Step A: which candidate gets which fault (59 draws).
	const faults: (FaultKind | 'none')[] = Array.from({ length: CANDIDATE_COUNT }, (_, n) =>
		n < FAULTS_PER_KIND * FAULT_KINDS.length ? FAULT_KINDS[Math.floor(n / FAULTS_PER_KIND)] : 'none'
	);
	for (let i = CANDIDATE_COUNT - 1; i >= 1; i--) {
		const j = pick(i + 1);
		[faults[i], faults[j]] = [faults[j], faults[i]];
	}

	// Step B: the runs, 59 draws each, every draw made even when its value is not used.
	const runs: Run[] = [];
	const truth: Truth = {};
	for (let i = 0; i <= CANDIDATE_COUNT; i++) {
		const production = i === 0;
		const fault = production ? 'none' : faults[i - 1];

		const config = {
			learningRateE6: [100, 300, 1000, 3000][pick(4)],
			batchSize: [32, 64, 128, 256][pick(4)],
			layers: [4, 6, 8, 12][pick(4)],
			trainSeed: pick(1000)
		};

		const a = pick(4);
		const b = pick(i > 1 ? i - 1 : 1);
		const parentId = production ? null : i >= 2 && a === 0 ? runId(b + 1) : runId(0);

		const f1 = next();
		const f2 = next();
		next();
		const regressedSlice = 2 + (f1 % 4);
		const dropTenths = 8 + (f2 % 25);
		const blowupTenths = 12 + (f1 % 14);
		const truncatedSlice = f1 % 6;
		const keptPercent = 5 + (f2 % 26);

		const evalSetVersion = fault === 'stale-eval-set' ? 2 : 3;

		const slices = SLICES.map((slice, s) => {
			const size = evalSetVersion === 2 ? slice.v2 : slice.v3;
			const samples =
				fault === 'too-few-samples' && s === truncatedSlice
					? Math.floor((size * keptPercent) / 100)
					: size;
			const w = halfWidth(samples);
			const w0 = halfWidth(slice.v3);
			const v = next();
			let change: number;
			if (production) change = 0;
			else if (fault === 'slice-regression')
				change = s === regressedSlice ? -Math.floor((w0 * dropTenths) / 10) : 150 + (v % 51);
			// An old, easier set flatters every slice.
			else if (fault === 'stale-eval-set') change = 60 + (v % 121);
			else change = (v % (Math.floor((w0 * 8) / 10) + 1)) - Math.floor((w0 * 3) / 10);
			const trueBp = slice.productionBp + change;
			const repeatsBp: number[] = [];
			let sum = 0;
			for (let j = 0; j < 5; j++) {
				repeatsBp.push(trueBp - w + pick(2 * w + 1));
				sum += repeatsBp[j];
			}
			return { slice: slice.id, samples, repeatsBp, accuracyBp: Math.floor(sum / 5) };
		});

		let weighted = 0;
		let total = 0;
		for (const result of slices) {
			weighted += result.accuracyBp * result.samples;
			total += result.samples;
		}
		const overallBp = Math.floor(weighted / total);

		const p50 = 34 + pick(13);
		const q = 26 + pick(9);
		let p95 = Math.floor((p50 * q) / 10);
		if (fault === 'latency-blowup') p95 = Math.floor((p95 * blowupTenths) / 10);
		const latency = production ? { p50Ms: 40, p95Ms: 120 } : { p50Ms: p50, p95Ms: p95 };

		const g = 20 + pick(21);
		const h = 12 + pick(9);
		const curve = [];
		for (let k = 1; k <= 10; k++) {
			const j = pick(15);
			const r = (10 - k) * (10 - k);
			curve.push({
				step: k * 100,
				accuracyBp: overallBp - r * g - (k < 10 ? j : 0),
				lossMilli: 300 + r * h + j
			});
		}

		runs.push({
			id: runId(i),
			stage: production ? 'production' : 'candidate',
			parentId,
			config,
			evalSetVersion,
			slices,
			overallBp,
			latency,
			curve
		});
		// The fault is recorded beside the runs, never on a run.
		if (!production) truth[runId(i)] = fault;
	}
	return { runs, truth };
}
