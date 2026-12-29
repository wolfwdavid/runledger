import { describe, expect, it } from 'vitest';
import type { Policy, Run, SliceResult } from './schemas.ts';
import { OPS, createService } from './service.ts';

// The small world of gate.test.ts. Each list [m - 10, m, m, m, m + 10] has sample variance 50, so
// two of them give a noise band of sqrt(50 + 50) = 10 and, under a multiple of 2.0, a slice
// threshold of 20.
const H: Policy = {
	minOverallBp: 8600,
	sliceBandMultipleTenths: 20,
	p95BudgetMs: 150,
	minSamplesPerSlice: 400,
	requiredEvalSetVersion: 3
};

const A: SliceResult = {
	slice: 'a',
	samples: 1000,
	repeatsBp: [8990, 9000, 9000, 9000, 9010],
	accuracyBp: 9000
};
const B: SliceResult = {
	slice: 'b',
	samples: 500,
	repeatsBp: [7990, 8000, 8000, 8000, 8010],
	accuracyBp: 8000
};

// Overall: floor((9000 * 1000 + 8000 * 500) / 1500) = 8666.
const P: Run = {
	id: 'p',
	stage: 'production',
	parentId: null,
	config: { learningRateE6: 300, batchSize: 64, layers: 6, trainSeed: 1 },
	evalSetVersion: 3,
	slices: [A, B],
	overallBp: 8666,
	latency: { p50Ms: 40, p95Ms: 120 },
	curve: []
};

const candidate = (id: string, changes: Partial<Run> = {}): Run => ({
	...P,
	id,
	stage: 'candidate',
	parentId: 'p',
	...changes
});

// g and y are identical to p and pass. x is over the latency budget of 150.
// u: slice b up 100; overall floor((9000 * 1000 + 8100 * 500) / 1500) = floor(13050000 / 1500)
// = 8700. It passes against p.
const world = (): Run[] => [
	P,
	candidate('g'),
	candidate('x', { latency: { p50Ms: 40, p95Ms: 200 } }),
	candidate('u', {
		slices: [A, { ...B, repeatsBp: [8090, 8100, 8100, 8100, 8110], accuracyBp: 8100 }],
		overallBp: 8700
	}),
	candidate('y')
];

function fresh() {
	const runs = world();
	const before = structuredClone(runs);
	const service = createService(runs, H);
	const stagesNow = () => {
		const response = service.request({ op: 'runs' });
		if (!response.ok) throw new Error(response.error.message);
		return Object.fromEntries(response.runs.map((run) => [run.id, run.stage]));
	};
	const logNow = () => {
		const response = service.request({ op: 'log' });
		if (!response.ok) throw new Error(response.error.message);
		return response.entries;
	};
	const move = (runId: string, to: 'staging' | 'production') =>
		service.request({ op: 'transition', runId, to });
	return { runs, before, service, stagesNow, logNow, move };
}

const START = { p: 'production', g: 'candidate', x: 'candidate', u: 'candidate', y: 'candidate' };
const NOT_ALLOWED = 'A candidate moves to staging, and a run in staging moves to production.';

const E1 = { seq: 1, runId: 'g', from: 'candidate', to: 'staging', gate: 'pass', cause: 'promotion' };
const E2 = { seq: 2, runId: 'g', from: 'staging', to: 'production', gate: 'pass', cause: 'promotion' };
const E3 = {
	seq: 3,
	runId: 'p',
	from: 'production',
	to: 'archived',
	gate: 'not_applicable',
	cause: 'replaced'
};
const E4 = {
	seq: 4,
	runId: 'g',
	from: 'production',
	to: 'archived',
	gate: 'not_applicable',
	cause: 'rollback'
};
const E5 = {
	seq: 5,
	runId: 'p',
	from: 'archived',
	to: 'production',
	gate: 'not_applicable',
	cause: 'rollback'
};

describe('runs', () => {
	const { service } = fresh();
	const ids = (input: unknown) => {
		const response = service.request(input);
		if (!response.ok || !('runs' in response)) throw new Error('not a runs response');
		return { total: response.total, ids: response.runs.map((run) => run.id) };
	};

	it('lists every run with its stage, in the given order', () => {
		expect(fresh().stagesNow()).toEqual(START);
		expect(ids({ op: 'runs' })).toEqual({ total: 5, ids: ['p', 'g', 'x', 'u', 'y'] });
		expect(ids({ op: 'runs', sort: 'id' })).toEqual({ total: 5, ids: ['p', 'g', 'x', 'u', 'y'] });
	});

	it('filters by stage and keeps the unfiltered total', () => {
		expect(ids({ op: 'runs', stage: 'candidate' })).toEqual({ total: 5, ids: ['g', 'x', 'u', 'y'] });
		expect(ids({ op: 'runs', stage: 'production' })).toEqual({ total: 5, ids: ['p'] });
		expect(ids({ op: 'runs', stage: 'staging' })).toEqual({ total: 5, ids: [] });
	});

	it('sorts by overall accuracy, highest first, ties by id', () => {
		expect(ids({ op: 'runs', sort: 'overall' }).ids).toEqual(['u', 'g', 'p', 'x', 'y']);
	});

	it('sorts by p95 latency, lowest first, ties by id', () => {
		expect(ids({ op: 'runs', sort: 'p95' }).ids).toEqual(['g', 'p', 'u', 'y', 'x']);
	});

	it('filters and sorts together', () => {
		expect(ids({ op: 'runs', stage: 'candidate', sort: 'p95' })).toEqual({
			total: 5,
			ids: ['g', 'u', 'y', 'x']
		});
	});
});

describe('transition', () => {
	it('moves a passing candidate to staging with one entry', () => {
		const { move, stagesNow, logNow } = fresh();
		expect(move('g', 'staging')).toEqual({ ok: true, entries: [E1] });
		expect(stagesNow()).toEqual({ ...START, g: 'staging' });
		expect(logNow()).toEqual([E1]);
	});

	it('moves a staged run to production and archives the run it replaces', () => {
		const { move, stagesNow, logNow } = fresh();
		move('g', 'staging');
		expect(move('g', 'production')).toEqual({ ok: true, entries: [E2, E3] });
		expect(stagesNow()).toEqual({ ...START, g: 'production', p: 'archived' });
		expect(logNow()).toEqual([E1, E2, E3]);
	});

	it('refuses a candidate the gate blocks, with the decision, and changes nothing', () => {
		const { move, stagesNow, logNow } = fresh();
		const response = move('x', 'staging');
		expect(response.ok).toBe(false);
		if (response.ok) return;
		expect(response.error).toEqual({
			code: 'gate_blocked',
			message: 'x cannot move to staging: 1 of 6 checks did not pass against the production run p.'
		});
		expect(response.decision?.outcome).toBe('block');
		expect(
			response.decision?.checks.filter((check) => check.outcome !== 'pass').map((check) => check.kind)
		).toEqual(['latency']);
		expect(stagesNow()).toEqual(START);
		expect(logNow()).toEqual([]);
	});

	it('gates against the run in production now', () => {
		const { move, stagesNow, logNow } = fresh();
		// y is identical to p, so it passes while p is production.
		const other = fresh();
		expect(other.move('y', 'staging').ok).toBe(true);

		move('u', 'staging');
		move('u', 'production');
		expect(stagesNow()).toEqual({ ...START, u: 'production', p: 'archived' });
		// Against u, slice b of y is 8100 - 8000 = 100 lower, over the threshold of 20.
		const response = move('y', 'staging');
		expect(response.ok).toBe(false);
		if (response.ok) return;
		expect(response.error).toEqual({
			code: 'gate_blocked',
			message: 'y cannot move to staging: 1 of 6 checks did not pass against the production run u.'
		});
		expect(response.decision?.checks.filter((check) => check.outcome !== 'pass')).toEqual([
			{
				kind: 'slice',
				slice: 'b',
				measured: 100,
				threshold: 20,
				band: 10,
				outcome: 'fail',
				reason: null
			}
		]);
		expect(logNow()).toHaveLength(3);
	});

	it('refuses every move that is not allowed, and changes nothing', () => {
		const { move, stagesNow, logNow } = fresh();
		expect(move('g', 'production')).toEqual({
			ok: false,
			error: {
				code: 'not_allowed',
				message: `g is candidate: it cannot move to production. ${NOT_ALLOWED}`
			}
		});
		expect(move('p', 'staging')).toEqual({
			ok: false,
			error: {
				code: 'not_allowed',
				message: `p is production: it cannot move to staging. ${NOT_ALLOWED}`
			}
		});
		expect(stagesNow()).toEqual(START);
		expect(logNow()).toEqual([]);

		move('g', 'staging');
		expect(move('g', 'staging')).toEqual({
			ok: false,
			error: {
				code: 'not_allowed',
				message: `g is staging: it cannot move to staging. ${NOT_ALLOWED}`
			}
		});
		move('g', 'production');
		expect(move('p', 'staging')).toEqual({
			ok: false,
			error: {
				code: 'not_allowed',
				message: `p is archived: it cannot move to staging. ${NOT_ALLOWED}`
			}
		});
		expect(stagesNow()).toEqual({ ...START, g: 'production', p: 'archived' });
		expect(logNow()).toEqual([E1, E2, E3]);
	});

	it('refuses an unknown run', () => {
		const { move, logNow } = fresh();
		expect(move('nope', 'staging')).toEqual({
			ok: false,
			error: { code: 'unknown_run', message: 'There is no run nope.' }
		});
		expect(logNow()).toEqual([]);
	});
});

describe('requests that are not valid', () => {
	const INVALID: [string, unknown, string][] = [
		['a stage that cannot be asked for', { op: 'transition', runId: 'g', to: 'archived' }, 'to'],
		['an extra key', { op: 'rollback', force: true }, 'request'],
		['an extra key on a move', { op: 'transition', runId: 'g', to: 'staging', gate: 'pass' }, 'request'],
		['an unknown operation', { op: 'delete' }, 'op'],
		['an unknown sort', { op: 'runs', sort: 'name' }, 'sort'],
		['null', null, 'request'],
		['a number', 5, 'request'],
		['a string', 'x', 'request'],
		['an empty object', {}, 'op']
	];
	for (const [name, input, path] of INVALID) {
		it(`${name} is answered, not thrown`, () => {
			const { service, stagesNow, logNow } = fresh();
			expect(service.request(input)).toEqual({
				ok: false,
				error: { code: 'invalid_request', message: `The request was not valid: ${path}.` }
			});
			expect(stagesNow()).toEqual(START);
			expect(logNow()).toEqual([]);
		});
	}
});

describe('rollback', () => {
	const NOTHING = {
		ok: false,
		error: {
			code: 'nothing_to_roll_back',
			message: 'There is no earlier production model to roll back to.'
		}
	};

	it('restores the previous production model as new entries', () => {
		const { service, move, stagesNow, logNow } = fresh();
		move('g', 'staging');
		move('g', 'production');
		const earlier = structuredClone(logNow());
		expect(service.request({ op: 'rollback' })).toEqual({ ok: true, entries: [E4, E5] });
		expect(stagesNow()).toEqual({ ...START, g: 'archived', p: 'production' });
		expect(logNow().slice(0, 3)).toEqual(earlier);
		expect(logNow()).toEqual([E1, E2, E3, E4, E5]);

		expect(service.request({ op: 'rollback' })).toEqual(NOTHING);
		expect(logNow()).toEqual([E1, E2, E3, E4, E5]);
		expect(stagesNow()).toEqual({ ...START, g: 'archived', p: 'production' });
	});

	it('has nothing to restore on a fresh service', () => {
		const { service, stagesNow, logNow } = fresh();
		expect(service.request({ op: 'rollback' })).toEqual(NOTHING);
		expect(stagesNow()).toEqual(START);
		expect(logNow()).toEqual([]);
	});
});

describe('the log is append-only', () => {
	it('has four operations and one entry point', () => {
		expect(OPS).toEqual(['runs', 'transition', 'rollback', 'log']);
		expect(Object.keys(fresh().service)).toEqual(['request']);
	});

	it('does not change when a returned entry or array is changed', () => {
		const { move, logNow } = fresh();
		const moved = move('g', 'staging');
		if (!moved.ok) throw new Error(moved.error.message);
		moved.entries[0].runId = 'changed';
		const entries = logNow();
		entries[0].to = 'archived';
		entries.push({ ...entries[0], seq: 2 });
		entries.length = 0;
		expect(logNow()).toEqual([E1]);
	});

	it('does not change the stages when a returned run is changed', () => {
		const { service, stagesNow } = fresh();
		const response = service.request({ op: 'runs' });
		if (!response.ok) throw new Error(response.error.message);
		response.runs[1].stage = 'production';
		response.runs.length = 0;
		expect(stagesNow()).toEqual(START);
	});

	it('numbers entries 1 to n with no gap, through refusals and a rollback', () => {
		const { service, move, logNow } = fresh();
		const gapless = () =>
			expect(logNow().map((entry) => entry.seq)).toEqual(logNow().map((_, index) => index + 1));
		move('x', 'staging');
		gapless();
		move('g', 'staging');
		gapless();
		move('g', 'staging');
		move('g', 'production');
		gapless();
		move('u', 'staging');
		service.request({ op: 'rollback' });
		gapless();
		service.request({ op: 'rollback' });
		service.request(null);
		gapless();
		expect(logNow()).toHaveLength(6);
	});

	it('never writes to the runs it was given', () => {
		const { runs, before, service, move } = fresh();
		move('g', 'staging');
		move('g', 'production');
		move('x', 'staging');
		move('u', 'staging');
		service.request({ op: 'rollback' });
		service.request({ op: 'runs', stage: 'candidate', sort: 'overall' });
		service.request({ op: 'log' });
		expect(runs).toEqual(before);
	});
});
