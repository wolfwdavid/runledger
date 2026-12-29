import { describe, expect, it } from 'vitest';
import type { Check } from '#lib/core/schemas.ts';
import { checkCells } from './checks.ts';

const row = (changes: Partial<Check> & Pick<Check, 'kind' | 'outcome'>): Check => ({
	slice: null,
	measured: null,
	threshold: null,
	band: null,
	reason: null,
	...changes
});

const ROWS: [Check, [string, string, string, string]][] = [
	[
		row({ kind: 'overall', measured: 9050, threshold: 9040, outcome: 'pass' }),
		['Overall accuracy', '90.50%', 'at least 90.40%', 'Pass']
	],
	[
		row({ kind: 'slice', slice: 'billing', measured: 21, threshold: 20, band: 10, outcome: 'fail' }),
		['Slice billing', 'change -21 bp, noise band 10.0 bp', 'drop of at most 20.0 bp', 'Fail']
	],
	[
		row({ kind: 'slice', slice: 'other', measured: -5, threshold: 20, band: 10, outcome: 'pass' }),
		['Slice other', 'change +5 bp, noise band 10.0 bp', 'drop of at most 20.0 bp', 'Pass']
	],
	[
		row({ kind: 'latency', measured: 151, threshold: 150, outcome: 'fail' }),
		['Latency (p95)', '151 ms', 'at most 150 ms', 'Fail']
	],
	[
		row({ kind: 'samples', slice: 'other', measured: 500, threshold: 400, outcome: 'pass' }),
		['Smallest slice sample count', '500 (slice other)', 'at least 400', 'Pass']
	],
	[
		row({ kind: 'evalSet', measured: 2, threshold: 3, outcome: 'fail' }),
		['Evaluation set', 'v2', 'v3', 'Fail']
	],
	[
		row({
			kind: 'slice',
			slice: 'returns',
			outcome: 'not_computable',
			reason: 'The candidate has no result for this slice.'
		}),
		[
			'Slice returns',
			'not available',
			'not available',
			'Cannot be computed: The candidate has no result for this slice.'
		]
	]
];

describe('check row cells', () => {
	for (const [check, cells] of ROWS) {
		it(`${cells[0]}: ${cells[3]}`, () => {
			expect(checkCells(check)).toEqual(cells);
		});
	}

	it('never writes NaN, undefined or null', () => {
		for (const [check] of ROWS) {
			for (const cell of checkCells(check)) expect(cell).not.toMatch(/NaN|undefined|null/);
		}
	});
});
