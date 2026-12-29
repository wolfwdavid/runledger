import { z } from 'zod';
import { DEFAULT_POLICY_DATA } from '../data/policy.ts';
import { evaluate } from './gate.ts';
import { FAULT_KINDS, type FaultKind, type Truth } from './generator.ts';
import { parsePolicy } from './policy.ts';
import { RUNS } from './runs.ts';
import { CHECK_KINDS, PolicySchema, type Check, type Policy, type Run } from './schemas.ts';
import { TRUTH } from './truth.ts';

// The gate's decisions compared with the truth record. This is the only code, besides the
// generator and tests, that reads which candidates carry a planted fault. Every number is a count
// beside its denominator; nothing is divided here.

const count = z.int().nonnegative();

const CheckSchema: z.ZodType<Check> = z.strictObject({
	kind: z.enum(CHECK_KINDS),
	slice: z.string().nullable(),
	measured: z.number().nullable(),
	threshold: z.number().nullable(),
	band: z.number().nullable(),
	outcome: z.enum(['pass', 'fail', 'not_computable']),
	reason: z.string().nullable()
});

const EntrySchema = z.strictObject({
	runId: z.string(),
	kind: z.enum([...FAULT_KINDS, 'none']),
	checks: z.array(CheckSchema)
});

export const ResultsSchema = z.strictObject({
	policy: PolicySchema,
	production: z.strictObject({ id: z.string(), overallBp: z.int() }),
	totals: z.strictObject({
		candidates: count,
		faulty: count,
		clean: count,
		blocked: count,
		passed: count
	}),
	kinds: z.array(
		z.strictObject({
			kind: z.enum(FAULT_KINDS),
			planted: count,
			caught: count,
			blockedOtherReason: count,
			passed: count
		})
	),
	faults: z.strictObject({
		planted: count,
		caught: count,
		blockedOtherReason: count,
		passed: count
	}),
	clean: z.strictObject({ candidates: count, blocked: count, passed: count }),
	cleanBlockedByCheck: z.array(z.strictObject({ check: z.enum(CHECK_KINDS), count })),
	missed: z.array(EntrySchema),
	otherReason: z.array(EntrySchema),
	falseBlocks: z.array(EntrySchema)
});
export type Results = z.infer<typeof ResultsSchema>;
type Entry = z.infer<typeof EntrySchema>;

// The check that should catch each fault kind. A slice regression matches every slice check: the
// truth record names the kind, not the slice.
const MATCHING: Record<FaultKind, Check['kind']> = {
	'slice-regression': 'slice',
	'latency-blowup': 'latency',
	'too-few-samples': 'samples',
	'stale-eval-set': 'evalSet'
};

export function report(candidates: Run[], production: Run, truth: Truth, policy: Policy): Results {
	const kinds = FAULT_KINDS.map((kind) => ({
		kind,
		planted: 0,
		caught: 0,
		blockedOtherReason: 0,
		passed: 0
	}));
	const clean = { candidates: 0, blocked: 0, passed: 0 };
	const cleanBlockedByCheck = CHECK_KINDS.map((check) => ({ check, count: 0 }));
	const missed: Entry[] = [];
	const otherReason: Entry[] = [];
	const falseBlocks: Entry[] = [];
	let blocked = 0;

	const ordered = [...candidates].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
	for (const run of ordered) {
		const kind = truth[run.id];
		if (kind === undefined) throw new Error(`No truth entry for run ${run.id}.`);
		const decision = evaluate(run, production, policy);
		if (decision.outcome === 'block') blocked += 1;
		const matching = kind === 'none' ? null : MATCHING[kind];
		const notPassed = decision.checks.filter((check) => check.outcome !== 'pass');
		const entry: Entry = {
			runId: run.id,
			kind,
			checks: decision.checks.filter(
				(check) => check.outcome !== 'pass' || check.kind === matching
			)
		};

		if (kind === 'none') {
			clean.candidates += 1;
			if (decision.outcome === 'pass') {
				clean.passed += 1;
			} else {
				clean.blocked += 1;
				falseBlocks.push(entry);
				for (const row of cleanBlockedByCheck) {
					if (notPassed.some((check) => check.kind === row.check)) row.count += 1;
				}
			}
			continue;
		}

		const row = kinds[FAULT_KINDS.indexOf(kind)];
		row.planted += 1;
		if (decision.outcome === 'pass') {
			row.passed += 1;
			missed.push(entry);
		} else if (notPassed.some((check) => check.kind === matching)) {
			row.caught += 1;
		} else {
			row.blockedOtherReason += 1;
			otherReason.push(entry);
		}
	}

	const faults = { planted: 0, caught: 0, blockedOtherReason: 0, passed: 0 };
	for (const row of kinds) {
		faults.planted += row.planted;
		faults.caught += row.caught;
		faults.blockedOtherReason += row.blockedOtherReason;
		faults.passed += row.passed;
	}

	return {
		policy,
		production: { id: production.id, overallBp: production.overallBp },
		totals: {
			candidates: ordered.length,
			faulty: faults.planted,
			clean: clean.candidates,
			blocked,
			passed: ordered.length - blocked
		},
		kinds,
		faults,
		clean,
		cleanBlockedByCheck,
		missed,
		otherReason,
		falseBlocks
	};
}

// The frozen experiment: the generated candidates against the production run, under the default
// policy.
export function reportFixed(): Results {
	const parsed = parsePolicy(DEFAULT_POLICY_DATA);
	if (!parsed.ok) throw new Error(parsed.message);
	const production = RUNS.find((run) => run.stage === 'production');
	if (!production) throw new Error('The run list has no production run.');
	return report(
		RUNS.filter((run) => Object.hasOwn(TRUTH, run.id)),
		production,
		TRUTH,
		parsed.policy
	);
}
