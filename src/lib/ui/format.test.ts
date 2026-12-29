import { describe, expect, it } from 'vitest';
import { percent, rate } from './format.ts';

describe('format', () => {
	it('writes basis points as a percentage', () => {
		expect(percent(9063)).toBe('90.63%');
		expect(percent(9000)).toBe('90.00%');
		expect(percent(905)).toBe('9.05%');
	});

	it('writes millionths as a decimal', () => {
		expect(rate(300)).toBe('0.000300');
		expect(rate(3000)).toBe('0.003000');
	});
});
