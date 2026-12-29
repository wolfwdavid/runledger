import { readFileSync, writeFileSync } from 'node:fs';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { DEFAULT_POLICY_DATA } from '../data/policy.ts';
import { FAULT_KINDS } from './generator.ts';
import { reportFixed, ResultsSchema, type Results } from './report.ts';
import { RUNS } from './runs.ts';

const file = fileURLToPath(new URL('../data/results.json', import.meta.url));
const committed = () => JSON.parse(readFileSync(file, 'utf8')) as Results;

describe('committed results file', () => {
	it('equals a fresh run of the generator, the gate and the report', () => {
		const fresh = reportFixed();
		// Regenerate with UPDATE_RESULTS=1 pnpm test. The file is never edited by hand.
		if (process.env.UPDATE_RESULTS) {
			writeFileSync(file, JSON.stringify(fresh, null, '\t') + '\n');
		}
		expect(fresh).toEqual(committed());
	});

	it('has the shape of a result and records the default policy and the production run', () => {
		const results = committed();
		expect(() => ResultsSchema.parse(results)).not.toThrow();
		expect(results.policy).toEqual(DEFAULT_POLICY_DATA);
		expect(results.production).toEqual({ id: 'r000', overallBp: RUNS[0].overallBp });
		expect(RUNS[0].id).toBe('r000');
	});

	// Facts of the generator, not of the gate.
	it('covers all 60 candidates: 6 of each fault kind and 36 clean', () => {
		const { totals, clean, kinds } = committed();
		expect(totals.candidates).toBe(60);
		expect(totals.faulty).toBe(24);
		expect(totals.clean).toBe(36);
		expect(clean.candidates).toBe(36);
		expect(kinds.map((entry) => [entry.kind, entry.planted])).toEqual(
			FAULT_KINDS.map((kind) => [kind, 6])
		);
	});

	// No measured value is written here: only that the numbers agree with each other.
	it('is consistent with itself', () => {
		const { totals, kinds, faults, clean, cleanBlockedByCheck, missed, otherReason, falseBlocks } =
			committed();
		const sum = { planted: 0, caught: 0, blockedOtherReason: 0, passed: 0 };
		for (const entry of kinds) {
			expect(entry.caught + entry.blockedOtherReason + entry.passed, entry.kind).toBe(
				entry.planted
			);
			sum.planted += entry.planted;
			sum.caught += entry.caught;
			sum.blockedOtherReason += entry.blockedOtherReason;
			sum.passed += entry.passed;
		}
		expect(faults).toEqual(sum);
		expect(clean.blocked + clean.passed).toBe(clean.candidates);
		expect(totals.blocked).toBe(faults.caught + faults.blockedOtherReason + clean.blocked);
		expect(totals.passed).toBe(faults.passed + clean.passed);

		expect(missed).toHaveLength(faults.passed);
		expect(otherReason).toHaveLength(faults.blockedOtherReason);
		expect(falseBlocks).toHaveLength(clean.blocked);
		for (const entry of missed) {
			expect(entry.checks.every((check) => check.outcome === 'pass'), entry.runId).toBe(true);
		}
		for (const entry of falseBlocks) {
			expect(entry.checks.length, entry.runId).toBeGreaterThan(0);
			expect(entry.checks.every((check) => check.outcome !== 'pass'), entry.runId).toBe(true);
		}
		for (const entry of otherReason) {
			expect(entry.checks.some((check) => check.outcome !== 'pass'), entry.runId).toBe(true);
		}
		for (const entry of cleanBlockedByCheck) {
			expect(entry.count, entry.check).toBeLessThanOrEqual(clean.blocked);
		}

		const seen: string[] = [];
		for (const list of [missed, otherReason, falseBlocks]) {
			const ids = list.map((entry) => entry.runId);
			expect(ids).toEqual([...ids].sort());
			seen.push(...ids);
		}
		expect(new Set(seen).size).toBe(seen.length);
	});

	// The report page says this in words, so the file is held to it.
	it('has every stale evaluation set caught: the check is the fault', () => {
		const stale = committed().kinds.find((entry) => entry.kind === 'stale-eval-set');
		expect(stale?.caught).toBe(stale?.planted);
	});
});
