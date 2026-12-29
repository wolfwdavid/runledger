import type { Check, Decision, Policy, Run } from './schemas.ts';

// For two or more values.
function sampleVariance(xs: number[]): number {
	let sum = 0;
	let squares = 0;
	for (const x of xs) {
		sum += x;
		squares += x * x;
	}
	const n = xs.length;
	return (n * squares - sum * sum) / (n * (n - 1));
}

// The spread to expect in the difference of two slice results from repeated evaluation alone.
// Null when either run was evaluated fewer than twice.
export function noiseBandBp(candidateRepeats: number[], productionRepeats: number[]): number | null {
	if (candidateRepeats.length < 2 || productionRepeats.length < 2) return null;
	return Math.sqrt(sampleVariance(candidateRepeats) + sampleVariance(productionRepeats));
}

const check = (
	kind: Check['kind'],
	slice: string | null,
	measured: number,
	threshold: number,
	band: number | null,
	fails: boolean
): Check => ({
	kind,
	slice,
	measured,
	threshold,
	band,
	outcome: fails ? 'fail' : 'pass',
	reason: null
});

// A check that cannot be computed blocks, with a reason and no numbers.
const notComputable = (kind: Check['kind'], slice: string | null, reason: string): Check => ({
	kind,
	slice,
	measured: null,
	threshold: null,
	band: null,
	outcome: 'not_computable',
	reason
});

// Would the policy let the candidate replace production? Every check is evaluated and returned,
// in a fixed order; nothing stops at the first failure.
export function evaluate(candidate: Run, production: Run, policy: Policy): Decision {
	const checks: Check[] = [
		check(
			'overall',
			null,
			candidate.overallBp,
			policy.minOverallBp,
			null,
			candidate.overallBp < policy.minOverallBp
		)
	];

	for (const reference of production.slices) {
		const own = candidate.slices.find((result) => result.slice === reference.slice);
		const band = own ? noiseBandBp(own.repeatsBp, reference.repeatsBp) : null;
		if (!own) {
			checks.push(
				notComputable('slice', reference.slice, 'The candidate has no result for this slice.')
			);
		} else if (band === null) {
			checks.push(
				notComputable(
					'slice',
					reference.slice,
					'The noise band needs at least 2 repeated evaluations of both runs.'
				)
			);
		} else {
			// Positive when the candidate is worse than production on this slice.
			const drop = reference.accuracyBp - own.accuracyBp;
			const threshold = (policy.sliceBandMultipleTenths * band) / 10;
			checks.push(check('slice', reference.slice, drop, threshold, band, drop > threshold));
		}
	}

	checks.push(
		check(
			'latency',
			null,
			candidate.latency.p95Ms,
			policy.p95BudgetMs,
			null,
			candidate.latency.p95Ms > policy.p95BudgetMs
		)
	);

	let smallest = candidate.slices.at(0);
	for (const result of candidate.slices) {
		if (smallest && result.samples < smallest.samples) smallest = result;
	}
	checks.push(
		smallest
			? check(
					'samples',
					smallest.slice,
					smallest.samples,
					policy.minSamplesPerSlice,
					null,
					smallest.samples < policy.minSamplesPerSlice
				)
			: notComputable('samples', null, 'The candidate has no slice results.')
	);

	checks.push(
		check(
			'evalSet',
			null,
			candidate.evalSetVersion,
			policy.requiredEvalSetVersion,
			null,
			candidate.evalSetVersion !== policy.requiredEvalSetVersion
		)
	);

	return {
		outcome: checks.every((result) => result.outcome === 'pass') ? 'pass' : 'block',
		checks
	};
}
