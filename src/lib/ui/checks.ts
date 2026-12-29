import type { Check } from '#lib/core/schemas.ts';
import { percent } from './format.ts';

const signed = (value: number) => (value > 0 ? `+${value}` : `${value}`);

const OUTCOMES = { pass: 'Pass', fail: 'Fail', not_computable: 'Cannot be computed' };

// The four cells of a check row: name, measured, threshold, outcome.
export function checkCells(check: Check): [string, string, string, string] {
	const outcome = OUTCOMES[check.outcome] + (check.reason ? `: ${check.reason}` : '');
	const { kind, slice, measured, threshold, band } = check;
	const name = {
		overall: 'Overall accuracy',
		slice: `Slice ${slice}`,
		latency: 'Latency (p95)',
		samples: 'Smallest slice sample count',
		evalSet: 'Evaluation set'
	}[kind];
	if (measured === null || threshold === null || (kind === 'slice' && band === null)) {
		return [name, 'not available', 'not available', outcome];
	}
	switch (kind) {
		case 'overall':
			return [name, percent(measured), `at least ${percent(threshold)}`, outcome];
		case 'slice':
			// The gate measures the drop; the page shows the change, candidate minus production.
			return [
				name,
				`change ${signed(0 - measured)} bp, noise band ${band?.toFixed(1)} bp`,
				`drop of at most ${threshold.toFixed(1)} bp`,
				outcome
			];
		case 'latency':
			return [name, `${measured} ms`, `at most ${threshold} ms`, outcome];
		case 'samples':
			return [name, `${measured} (slice ${slice})`, `at least ${threshold}`, outcome];
		case 'evalSet':
			return [name, `v${measured}`, `v${threshold}`, outcome];
	}
}
