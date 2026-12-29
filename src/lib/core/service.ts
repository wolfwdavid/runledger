import { z } from 'zod';
import { evaluate } from './gate.ts';
import { RunSchema, STAGES, type Decision, type Policy, type Run } from './schemas.ts';

// Every operation there is. None edits or removes a log entry.
export const OPS = ['runs', 'transition', 'rollback', 'log'] as const;

const RequestSchema = z.discriminatedUnion('op', [
	z.strictObject({
		op: z.literal('runs'),
		stage: z.enum(STAGES).optional(),
		sort: z.enum(['id', 'overall', 'p95']).optional()
	}),
	z.strictObject({
		op: z.literal('transition'),
		runId: z.string(),
		to: z.enum(['staging', 'production'])
	}),
	z.strictObject({ op: z.literal('rollback') }),
	z.strictObject({ op: z.literal('log') })
]);

const LogEntrySchema = z.strictObject({
	seq: z.int().positive(),
	runId: z.string(),
	from: z.enum(STAGES),
	to: z.enum(STAGES),
	gate: z.enum(['pass', 'not_applicable']),
	cause: z.enum(['promotion', 'replaced', 'rollback'])
});

const RunsResponseSchema = z.strictObject({
	ok: z.literal(true),
	total: z.int().nonnegative(),
	runs: z.array(RunSchema)
});

const EntriesResponseSchema = z.strictObject({
	ok: z.literal(true),
	entries: z.array(LogEntrySchema)
});

type Request = z.infer<typeof RequestSchema>;
type Stage = (typeof STAGES)[number];
export type LogEntry = z.infer<typeof LogEntrySchema>;
export type RunsResponse = z.infer<typeof RunsResponseSchema>;
export type EntriesResponse = z.infer<typeof EntriesResponseSchema>;
export type Failure = {
	ok: false;
	error: {
		code:
			| 'invalid_request'
			| 'unknown_run'
			| 'not_allowed'
			| 'gate_blocked'
			| 'nothing_to_roll_back'
			| 'internal';
		message: string;
	};
	// Present only with gate_blocked.
	decision?: Decision;
};

function failure(code: Failure['error']['code'], message: string, decision?: Decision): Failure {
	return { ok: false, error: { code, message }, ...(decision ? { decision } : {}) };
}

const INTERNAL = failure('internal', 'Something went wrong inside the page. Reload to start again.');

// The one entry point for stages. Requests and responses are both checked; request never throws.
// Stages live here: the runs passed in are never written to.
export function createService(runs: Run[], policy: Policy) {
	const stages = new Map<string, Stage>(runs.map((run) => [run.id, run.stage]));
	// Append-only: append() pushes, nothing else writes. Responses carry copies.
	const log: LogEntry[] = [];
	// Ids of the production models that were replaced, latest last.
	const earlier: string[] = [];

	// No clock: the order of entries is the sequence number.
	function append(
		runId: string,
		from: Stage,
		to: Stage,
		gate: LogEntry['gate'],
		cause: LogEntry['cause']
	): LogEntry {
		const entry = Object.freeze({ seq: log.length + 1, runId, from, to, gate, cause });
		log.push(entry);
		stages.set(runId, to);
		return entry;
	}

	const inProduction = () => runs.find((run) => stages.get(run.id) === 'production');

	function transition(
		request: Extract<Request, { op: 'transition' }>
	): { ok: true; entries: LogEntry[] } | Failure {
		const { runId, to } = request;
		const run = runs.find((candidate) => candidate.id === runId);
		const stage = stages.get(runId);
		if (!run || !stage) return failure('unknown_run', `There is no run ${runId}.`);
		if (!(stage === 'candidate' && to === 'staging') && !(stage === 'staging' && to === 'production')) {
			return failure(
				'not_allowed',
				`${runId} is ${stage}: it cannot move to ${to}. A candidate moves to staging, and a run in staging moves to production.`
			);
		}
		const production = inProduction();
		if (!production) {
			return failure('not_allowed', 'There is no production run to compare with.');
		}
		// Gated against the run in production at this moment, under the service's own policy.
		const decision = evaluate(run, production, policy);
		if (decision.outcome !== 'pass') {
			const notPassed = decision.checks.filter((check) => check.outcome !== 'pass').length;
			return failure(
				'gate_blocked',
				`${runId} cannot move to ${to}: ${notPassed} of ${decision.checks.length} checks did not pass against the production run ${production.id}.`,
				decision
			);
		}
		if (to === 'staging') {
			return { ok: true, entries: [append(runId, 'candidate', 'staging', 'pass', 'promotion')] };
		}
		earlier.push(production.id);
		return {
			ok: true,
			entries: [
				append(runId, 'staging', 'production', 'pass', 'promotion'),
				append(production.id, 'production', 'archived', 'not_applicable', 'replaced')
			]
		};
	}

	// Not gated: it restores a model that was production before.
	function rollback(): { ok: true; entries: LogEntry[] } | Failure {
		const production = inProduction();
		const restored = earlier.at(-1);
		if (!production || !restored) {
			return failure(
				'nothing_to_roll_back',
				'There is no earlier production model to roll back to.'
			);
		}
		earlier.pop();
		return {
			ok: true,
			entries: [
				append(production.id, 'production', 'archived', 'not_applicable', 'rollback'),
				append(restored, 'archived', 'production', 'not_applicable', 'rollback')
			]
		};
	}

	function request(input: Extract<Request, { op: 'runs' }>): RunsResponse | Failure;
	function request(
		input: Extract<Request, { op: 'transition' | 'rollback' | 'log' }>
	): EntriesResponse | Failure;
	function request(input: unknown): RunsResponse | EntriesResponse | Failure;
	function request(input: unknown): RunsResponse | EntriesResponse | Failure {
		try {
			const parsed = RequestSchema.safeParse(input);
			if (!parsed.success) {
				const path = parsed.error.issues[0].path.join('.') || 'request';
				return failure('invalid_request', `The request was not valid: ${path}.`);
			}
			const data = parsed.data;
			// Parsing a response also copies it, so a caller cannot reach the service's own state.
			let response;
			if (data.op === 'runs') {
				const staged = runs
					.map((run) => ({ ...run, stage: stages.get(run.id) ?? run.stage }))
					.filter((run) => !data.stage || run.stage === data.stage);
				const byId = (a: Run, b: Run) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
				// The given order is kept unless a metric is asked for; ties go by run id.
				if (data.sort === 'overall') {
					staged.sort((a, b) => b.overallBp - a.overallBp || byId(a, b));
				} else if (data.sort === 'p95') {
					staged.sort((a, b) => a.latency.p95Ms - b.latency.p95Ms || byId(a, b));
				}
				response = RunsResponseSchema.safeParse({ ok: true, total: runs.length, runs: staged });
			} else {
				const result =
					data.op === 'transition'
						? transition(data)
						: data.op === 'rollback'
							? rollback()
							: { ok: true as const, entries: log };
				if (!result.ok) return result;
				response = EntriesResponseSchema.safeParse(result);
			}
			return response.success ? response.data : INTERNAL;
		} catch {
			return INTERNAL;
		}
	}

	return { request };
}
