import { describe, expect, it } from 'vitest';
import { polylinePoints } from './chart.ts';

describe('polyline points', () => {
	it('spreads values across the width, highest at the top', () => {
		expect(polylinePoints([0, 5, 10], 0, 10, 100, 50)).toBe('0,50 50,25 100,0');
		expect(polylinePoints([1, 2, 3, 4], 1, 4, 90, 30)).toBe('0,30 30,20 60,10 90,0');
	});

	it('puts a flat series on the middle line', () => {
		expect(polylinePoints([7, 7], 7, 7, 100, 50)).toBe('0,25 100,25');
	});

	it('rounds each coordinate to one decimal', () => {
		expect(polylinePoints([0, 1, 3], 0, 3, 100, 100)).toBe('0,100 50,66.7 100,0');
	});

	it('gives one point at x 0 for a single value, and never NaN', () => {
		expect(polylinePoints([5], 0, 10, 100, 50)).toBe('0,25');
		expect(polylinePoints([5], 5, 5, 100, 50)).toBe('0,25');
		expect(polylinePoints([], 0, 10, 100, 50)).toBe('');
		for (const points of [polylinePoints([5], 5, 5, 0, 0), polylinePoints([1, 2], 1, 1, 10, 10)]) {
			expect(points).not.toContain('NaN');
		}
	});
});
