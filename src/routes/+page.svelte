<script lang="ts">
	import { evaluate } from '#lib/core/gate.ts';
	import { parsePolicy } from '#lib/core/policy.ts';
	import { RUNS } from '#lib/core/runs.ts';
	import type { Check, Decision, Policy, Run } from '#lib/core/schemas.ts';
	import { DEFAULT_POLICY_DATA } from '#lib/data/policy.ts';
	import { percent, rate } from '#lib/ui/format.ts';
	import { announce } from '#lib/ui/status.svelte.ts';

	const parsed = parsePolicy(DEFAULT_POLICY_DATA);
	const production = RUNS.find((run) => run.stage === 'production');
	const candidates = RUNS.filter((run) => run.stage === 'candidate');

	let chosen = $state('');
	let shown: { id: string; decision: Decision } | undefined = $state();
	let form: HTMLFormElement | undefined = $state();

	// Tells the browser tests that the form is live.
	$effect(() => {
		form?.setAttribute('data-ready', '');
	});

	function submit(event: SubmitEvent, against: Run, policy: Policy) {
		event.preventDefault();
		const candidate = candidates.find((run) => run.id === chosen);
		if (!candidate) {
			shown = undefined;
			void announce('Choose a candidate first.');
			return;
		}
		const decision = evaluate(candidate, against, policy);
		shown = { id: candidate.id, decision };
		const total = decision.checks.length;
		const notPassed = decision.checks.filter((check) => check.outcome !== 'pass').length;
		void announce(
			decision.outcome === 'pass'
				? `${candidate.id} passes the gate. ${total} of ${total} checks passed.`
				: `${candidate.id} is blocked. ${notPassed} of ${total} checks did not pass.`
		);
	}

	const tenths = (value: number) => `${Math.floor(value / 10)}.${value % 10}`;
	const signed = (value: number) => (value > 0 ? `+${value}` : `${value}`);

	const OUTCOMES = { pass: 'Pass', fail: 'Fail', not_computable: 'Cannot be computed' };

	// The four cells of a check row: name, measured, threshold, outcome.
	function cells(check: Check): [string, string, string, string] {
		const outcome = OUTCOMES[check.outcome] + (check.reason ? `: ${check.reason}` : '');
		const { kind, slice, measured, threshold, band } = check;
		const name = {
			overall: 'Overall accuracy',
			slice: `Slice ${slice}`,
			latency: 'Latency (p95)',
			samples: 'Smallest slice sample count',
			evalSet: 'Evaluation set'
		}[kind];
		if (measured === null || threshold === null || (kind === 'slice' && band === null)) {
			return [name, 'not available', 'not available', outcome];
		}
		switch (kind) {
			case 'overall':
				return [name, percent(measured), `at least ${percent(threshold)}`, outcome];
			case 'slice':
				// The gate measures the drop; the page shows the change, candidate minus production.
				return [
					name,
					`change ${signed(0 - measured)} bp, noise band ${band?.toFixed(1)} bp`,
					`drop of at most ${threshold.toFixed(1)} bp`,
					outcome
				];
			case 'latency':
				return [name, `${measured} ms`, `at most ${threshold} ms`, outcome];
			case 'samples':
				return [name, `${measured} (slice ${slice})`, `at least ${threshold}`, outcome];
			case 'evalSet':
				return [name, `v${measured}`, `v${threshold}`, outcome];
		}
	}
</script>

<svelte:head>
	<title>Model registry - runledger</title>
</svelte:head>

<h1>Model registry</h1>

<p>
	All data on this page is invented. The runs come from a seeded generator in the repository; no
	model was trained. Some candidates carry a deliberately planted fault, and the page does not point
	out which.
</p>

<section aria-labelledby="policy-heading">
	<h2 id="policy-heading">Promotion policy</h2>
	{#if parsed.ok}
		<table>
			<caption>Default promotion policy</caption>
			<thead>
				<tr>
					<th scope="col">Rule</th>
					<th scope="col">Value</th>
				</tr>
			</thead>
			<tbody>
				<tr>
					<th scope="row">Minimum overall accuracy</th>
					<td>{percent(parsed.policy.minOverallBp)}</td>
				</tr>
				<tr>
					<th scope="row">Largest slice drop against production</th>
					<td>{tenths(parsed.policy.sliceBandMultipleTenths)} noise bands</td>
				</tr>
				<tr>
					<th scope="row">Latency budget (p95)</th>
					<td>{parsed.policy.p95BudgetMs} ms</td>
				</tr>
				<tr>
					<th scope="row">Minimum samples per slice</th>
					<td>{parsed.policy.minSamplesPerSlice}</td>
				</tr>
				<tr>
					<th scope="row">Required evaluation set</th>
					<td>v{parsed.policy.requiredEvalSetVersion}</td>
				</tr>
			</tbody>
		</table>
		<p>
			Each slice is evaluated 5 times per run. The noise band of a slice is the spread to expect in
			the difference between the candidate's and production's results from that repetition alone.
		</p>
	{:else}
		<p>{parsed.message}</p>
	{/if}
</section>

{#if parsed.ok && production}
	<section aria-labelledby="gate-heading">
		<h2 id="gate-heading">Gate decision</h2>
		<p>The candidate is compared with the production run {production.id}.</p>
		<form bind:this={form} onsubmit={(event) => submit(event, production, parsed.policy)}>
			<label for="candidate">Candidate</label>
			<select id="candidate" bind:value={chosen}>
				<option value="">Choose a candidate</option>
				{#each candidates as run (run.id)}
					<option value={run.id}>{run.id}</option>
				{/each}
			</select>
			<button type="submit">Evaluate candidate</button>
		</form>

		{#if shown}
			<h3>Decision for {shown.id}: {shown.decision.outcome === 'pass' ? 'Pass' : 'Block'}</h3>
			<div class="scroll">
				<table>
					<caption>Checks</caption>
					<thead>
						<tr>
							<th scope="col">Check</th>
							<th scope="col">Measured</th>
							<th scope="col">Threshold</th>
							<th scope="col">Outcome</th>
						</tr>
					</thead>
					<tbody>
						{#each shown.decision.checks.map(cells) as [name, measured, threshold, outcome] (name)}
							<tr>
								<th scope="row">{name}</th>
								<td>{measured}</td>
								<td>{threshold}</td>
								<td>{outcome}</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		{/if}
	</section>
{/if}

<section aria-labelledby="runs-heading">
	<h2 id="runs-heading">Runs</h2>
	<!-- A scrolling region must take focus, or a keyboard user cannot scroll a wide table. -->
	<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
	<div class="scroll" role="region" aria-labelledby="runs-heading" tabindex="0">
		<table>
			<caption>Runs</caption>
			<thead>
				<tr>
					<th scope="col">Run</th>
					<th scope="col">Stage</th>
					<th scope="col">Evaluation set</th>
					<th scope="col">Learning rate</th>
					<th scope="col">Batch size</th>
					<th scope="col">Layers</th>
					<th scope="col">Overall accuracy</th>
					<th scope="col">p50 latency</th>
					<th scope="col">p95 latency</th>
				</tr>
			</thead>
			<tbody>
				{#each RUNS as run (run.id)}
					<tr>
						<th scope="row">{run.id}</th>
						<td>{run.stage}</td>
						<td>v{run.evalSetVersion}</td>
						<td>{rate(run.config.learningRateE6)}</td>
						<td>{run.config.batchSize}</td>
						<td>{run.config.layers}</td>
						<td>{percent(run.overallBp)}</td>
						<td>{run.latency.p50Ms} ms</td>
						<td>{run.latency.p95Ms} ms</td>
					</tr>
				{/each}
			</tbody>
		</table>
	</div>
</section>
