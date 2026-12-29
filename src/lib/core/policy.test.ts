import { describe, expect, it } from 'vitest';
import { DEFAULT_POLICY_DATA } from '../data/policy.ts';
import { parsePolicy } from './policy.ts';

const KEYS = Object.keys(DEFAULT_POLICY_DATA) as (keyof typeof DEFAULT_POLICY_DATA)[];

function rejectedNaming(input: unknown, key: string) {
	const result = parsePolicy(input);
	expect(result.ok).toBe(false);
	if (!result.ok) expect(result.message).toContain(key);
}

describe('parsePolicy', () => {
	it('accepts the default policy', () => {
		expect(parsePolicy(DEFAULT_POLICY_DATA)).toEqual({
			ok: true,
			policy: {
				minOverallBp: 9040,
				sliceBandMultipleTenths: 20,
				p95BudgetMs: 150,
				minSamplesPerSlice: 400,
				requiredEvalSetVersion: 3
			}
		});
	});

	it('has five fields', () => {
		expect(KEYS).toHaveLength(5);
	});

	for (const key of KEYS) {
		it(`rejects a string in ${key}, naming it`, () => {
			rejectedNaming({ ...DEFAULT_POLICY_DATA, [key]: 'x' }, key);
		});

		it(`rejects a missing ${key}, naming it`, () => {
			const copy: Record<string, unknown> = { ...DEFAULT_POLICY_DATA };
			delete copy[key];
			rejectedNaming(copy, key);
		});
	}

	for (const [key, value] of [
		['minOverallBp', 10001],
		['sliceBandMultipleTenths', 0],
		['p95BudgetMs', 0],
		['minSamplesPerSlice', 1.5],
		['requiredEvalSetVersion', -1]
	] as const) {
		it(`rejects ${key} ${value}, naming it`, () => {
			rejectedNaming({ ...DEFAULT_POLICY_DATA, [key]: value }, key);
		});
	}

	it('rejects an extra key', () => {
		expect(parsePolicy({ ...DEFAULT_POLICY_DATA, extra: 1 }).ok).toBe(false);
	});

	for (const input of [null, 'x', []]) {
		it(`rejects ${JSON.stringify(input)} with a message and does not throw`, () => {
			const result = parsePolicy(input);
			expect(result.ok).toBe(false);
			if (!result.ok) expect(result.message.length).toBeGreaterThan(0);
		});
	}
});
