import { evaluate } from './gate.ts';
import type { Check, Policy, Run } from './schemas.ts';

type Outcome = 'pass' | 'block';

// Which candidates' gate decisions differ between two policies, against one production run.
// The checks listed for a candidate are the edited policy's checks whose outcome differs from the
// same check under the base policy. Nothing is stored: the answer is for showing only.
export function decisionChanges(candidates: Run[], production: Run, base: Policy, edited: Policy) {
	let passBase = 0;
	let passEdited = 0;
	const changed: { runId: string; base: Outcome; edited: Outcome; checks: Check[] }[] = [];
	for (const run of candidates) {
		const before = evaluate(run, production, base);
		const after = evaluate(run, production, edited);
		if (before.outcome === 'pass') passBase += 1;
		if (after.outcome === 'pass') passEdited += 1;
		if (before.outcome === after.outcome) continue;
		changed.push({
			runId: run.id,
			base: before.outcome,
			edited: after.outcome,
			// Both lists follow the production run's slices, so the same index is the same check.
			checks: after.checks.filter((check, index) => check.outcome !== before.checks[index]?.outcome)
		});
	}
	return { passBase, passEdited, changed };
}
