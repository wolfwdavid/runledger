<script lang="ts">
	import { tick } from 'svelte';
	import { evaluate } from '#lib/core/gate.ts';
	import { parsePolicy } from '#lib/core/policy.ts';
	import { RUNS } from '#lib/core/runs.ts';
	import { STAGES, type Decision, type Policy, type Run } from '#lib/core/schemas.ts';
	import { DEFAULT_POLICY_DATA } from '#lib/data/policy.ts';
	import { checkCells } from '#lib/ui/checks.ts';
	import { percent, rate } from '#lib/ui/format.ts';
	import type { LogEntry } from '#lib/core/service.ts';
	import { service } from '#lib/ui/session.ts';
	import { announce } from '#lib/ui/status.svelte.ts';

	const parsed = parsePolicy(DEFAULT_POLICY_DATA);

	// The runs with their stages as the service holds them now. Without a service (the default
	// policy did not parse) nothing can move, so the bundled list is shown as it is.
	function read() {
		const response = service?.request({ op: 'runs' });
		return response?.ok ? response.runs : RUNS;
	}
	function readLog(): LogEntry[] {
		const response = service?.request({ op: 'log' });
		return response?.ok ? response.entries : [];
	}

	// The Runs table: the same runs, narrowed and ordered by the two selects above it.
	let stage: '' | (typeof STAGES)[number] = $state('');
	let sort: 'id' | 'overall' | 'p95' = $state('id');
	function readListed() {
		const response = service?.request({ op: 'runs', sort, ...(stage ? { stage } : {}) });
		return response?.ok ? response.runs : RUNS;
	}

	let all = $state.raw(read());
	let listed = $state.raw(readListed());
	let entries = $state.raw(readLog());
	const production = $derived(all.find((run) => run.stage === 'production'));
	const candidates = $derived(
		all.filter((run) => run.stage === 'candidate' || run.stage === 'staging')
	);

	let chosen = $state('');
	let shown: { id: string; to: 'staging' | 'production'; decision: Decision } | undefined =
		$state();
	let refusal = $state('');
	let rollbackRefusal = $state('');
	let form: HTMLFormElement | undefined = $state();

	// Tells the browser tests that the form is live.
	$effect(() => {
		form?.setAttribute('data-ready', '');
	});

	function submit(event: SubmitEvent, against: Run, policy: Policy) {
		event.preventDefault();
		const candidate = candidates.find((run) => run.id === chosen);
		refusal = '';
		if (!candidate) {
			shown = undefined;
			void announce('Choose a candidate first.');
			return;
		}
		const decision = evaluate(candidate, against, policy);
		shown = {
			id: candidate.id,
			to: candidate.stage === 'staging' ? 'production' : 'staging',
			decision
		};
		const total = decision.checks.length;
		const notPassed = decision.checks.filter((check) => check.outcome !== 'pass').length;
		void announce(
			decision.outcome === 'pass'
				? `${candidate.id} passes the gate. ${total} of ${total} checks passed.`
				: `${candidate.id} is blocked. ${notPassed} of ${total} checks did not pass.`
		);
	}

	// After a stage change the decision on screen is out of date: production may have changed.
	function changed(message: string) {
		shown = undefined;
		refusal = '';
		rollbackRefusal = '';
		all = read();
		listed = readListed();
		entries = readLog();
		if (!candidates.some((run) => run.id === chosen)) chosen = '';
		void announce(message);
	}

	function move(runId: string, to: 'staging' | 'production') {
		const response = service?.request({ op: 'transition', runId, to });
		if (!response) return;
		if (!response.ok) {
			refusal = response.error.message;
			void announce(refusal);
			return;
		}
		changed(
			to === 'staging'
				? `${runId} moved to staging.`
				: `${runId} moved to production. ${response.entries.at(-1)?.runId} archived.`
		);
	}

	function rollBack() {
		const response = service?.request({ op: 'rollback' });
		if (!response) return;
		if (!response.ok) {
			rollbackRefusal = response.error.message;
			void announce(rollbackRefusal);
			return;
		}
		const [archived, restored] = response.entries;
		changed(`Rolled back: ${restored.runId} is production again. ${archived.runId} archived.`);
	}

	function narrowed() {
		listed = readListed();
		void announce(`Showing ${listed.length} of ${all.length} runs.`);
	}

	// Follows a run to its parent's row, clearing the stage filter when that row is not shown.
	async function toParent(event: MouseEvent, run: Run) {
		event.preventDefault();
		if (!listed.some((other) => other.id === run.parentId)) {
			stage = '';
			listed = readListed();
		}
		await tick();
		document.getElementById(`run-${run.parentId}`)?.focus();
		void announce(`Showing ${run.parentId}, the run ${run.id} was derived from.`);
	}

	const tenths = (value: number) => `${Math.floor(value / 10)}.${value % 10}`;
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
						{#each shown.decision.checks.map(checkCells) as [name, measured, threshold, outcome] (name)}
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
			<button type="button" onclick={() => shown && move(shown.id, shown.to)}>
				Move {shown.id} to {shown.to}
			</button>
			{#if refusal}
				<p>{refusal}</p>
			{/if}
		{/if}
	</section>
{/if}

{#if service}
	<section aria-labelledby="log-heading">
		<h2 id="log-heading">Transition log</h2>
		<p>The log is held in memory and is lost when the page is reloaded.</p>
		<p>
			Entries are never edited or removed: a rollback adds entries. A refused move changes nothing
			and is not logged. A rollback is not gated. Promotion always uses the default policy.
		</p>
		{#if entries.length}
			<div class="scroll">
				<table>
					<caption>Transition log</caption>
					<thead>
						<tr>
							<th scope="col">#</th>
							<th scope="col">Run</th>
							<th scope="col">From</th>
							<th scope="col">To</th>
							<th scope="col">Gate decision</th>
						</tr>
					</thead>
					<tbody>
						{#each entries as entry (entry.seq)}
							<tr>
								<th scope="row">{entry.seq}</th>
								<td>{entry.runId}</td>
								<td>{entry.from}</td>
								<td>{entry.to}</td>
								<td>{entry.gate === 'pass' ? 'Pass' : `Not applicable (${entry.cause})`}</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		{:else}
			<p>No transitions yet.</p>
		{/if}
		<button type="button" onclick={rollBack}>Roll back production</button>
		{#if rollbackRefusal}
			<p>{rollbackRefusal}</p>
		{/if}
	</section>
{/if}

<section aria-labelledby="runs-heading">
	<h2 id="runs-heading">Runs</h2>
	<p class="fields">
		<label for="stage">Stage</label>
		<select id="stage" bind:value={stage} onchange={narrowed}>
			<option value="">All stages</option>
			{#each STAGES as name (name)}
				<option value={name}>{name}</option>
			{/each}
		</select>
		<label for="sort">Sort by</label>
		<select id="sort" bind:value={sort} onchange={narrowed}>
			<option value="id">Run id</option>
			<option value="overall">Overall accuracy, highest first</option>
			<option value="p95">p95 latency, lowest first</option>
		</select>
	</p>
	<p>Showing {listed.length} of {all.length} runs.</p>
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
					<th scope="col">Derived from</th>
				</tr>
			</thead>
			<tbody>
				{#each listed as run (run.id)}
					<tr>
						<th scope="row" id="run-{run.id}" tabindex="-1">{run.id}</th>
						<td>{run.stage}</td>
						<td>v{run.evalSetVersion}</td>
						<td>{rate(run.config.learningRateE6)}</td>
						<td>{run.config.batchSize}</td>
						<td>{run.config.layers}</td>
						<td>{percent(run.overallBp)}</td>
						<td>{run.latency.p50Ms} ms</td>
						<td>{run.latency.p95Ms} ms</td>
						<td>
							{#if run.parentId}
								<a href="#run-{run.parentId}" onclick={(event) => toParent(event, run)}>
									{run.parentId}
								</a>
							{:else}
								none
							{/if}
						</td>
					</tr>
				{/each}
			</tbody>
		</table>
	</div>
</section>
