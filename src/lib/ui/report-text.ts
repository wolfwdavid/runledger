// The one way a count over its denominator is written, on the report page and in its tests.
export function ratioText(ratio: { count: number; of: number }): string {
	if (ratio.of === 0) return 'not defined (0 of 0)';
	return `${ratio.count} of ${ratio.of} (${Math.round((ratio.count * 100) / ratio.of)}%)`;
}

export const KIND_NAMES: Record<string, string> = {
	'slice-regression': 'Slice regression hidden by a better overall score',
	'latency-blowup': 'Latency blow-up',
	'too-few-samples': 'Metric from too few samples',
	'stale-eval-set': 'Stale evaluation set'
};

// A check kind as a row name. The slice row stands for every slice check together.
export const CHECK_NAMES: Record<string, string> = {
	overall: 'Overall accuracy',
	slice: 'Any slice',
	latency: 'Latency (p95)',
	samples: 'Smallest slice sample count',
	evalSet: 'Evaluation set'
};
