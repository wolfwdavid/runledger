import { describe, expect, it } from 'vitest';
import { CHECK_KINDS } from '#lib/core/schemas.ts';
import { CHECK_NAMES, KIND_NAMES, ratioText } from './report-text.ts';

describe('report text', () => {
	it('writes a count over its denominator with a rounded percentage', () => {
		expect(ratioText({ count: 3, of: 4 })).toBe('3 of 4 (75%)');
		expect(ratioText({ count: 0, of: 6 })).toBe('0 of 6 (0%)');
	});

	it('writes a zero denominator as not defined', () => {
		expect(ratioText({ count: 0, of: 0 })).toBe('not defined (0 of 0)');
	});

	it('never writes NaN', () => {
		for (const ratio of [
			{ count: 3, of: 4 },
			{ count: 0, of: 6 },
			{ count: 0, of: 0 }
		]) {
			expect(ratioText(ratio)).not.toContain('NaN');
		}
	});

	it('names the four fault kinds', () => {
		expect(Object.keys(KIND_NAMES)).toEqual([
			'slice-regression',
			'latency-blowup',
			'too-few-samples',
			'stale-eval-set'
		]);
	});

	it('names the five check kinds', () => {
		expect(Object.keys(CHECK_NAMES)).toEqual([...CHECK_KINDS]);
	});
});
