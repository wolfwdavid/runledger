<script lang="ts">
	import { resolve } from '$app/paths';
	import { parsePolicy } from '#lib/core/policy.ts';
	import { RUNS } from '#lib/core/runs.ts';
	import type { Policy } from '#lib/core/schemas.ts';
	import { decisionChanges } from '#lib/core/whatif.ts';
	import { DEFAULT_POLICY_DATA } from '#lib/data/policy.ts';
	import Scroll from '#lib/ui/Scroll.svelte';
	import { checkCells } from '#lib/ui/checks.ts';
	import { announce } from '#lib/ui/status.svelte.ts';

	const FIELDS: [keyof Policy, string][] = [
		['minOverallBp', 'Minimum overall accuracy, in basis points (9040 is 90.40%)'],
		['sliceBandMultipleTenths', 'Largest slice drop, in tenths of a noise band (20 is 2.0 bands)'],
		['p95BudgetMs', 'Latency budget for p95, in ms'],
		['minSamplesPerSlice', 'Minimum samples per slice'],
		['requiredEvalSetVersion', 'Required evaluation set version']
	];

	const base = parsePolicy(DEFAULT_POLICY_DATA);
	// The bundled runs as they are: stage changes made on the registry page do not reach this page.
	const production = RUNS.find((run) => run.stage === 'production');
	const candidates = RUNS.filter((run) => run.stage === 'candidate');

	// The edited thresholds live here only. They are never passed to the registry, promotion or
	// the gate report, and are gone when the visitor leaves the page. An emptied field is null.
	let values: Record<keyof Policy, number | null> = $state({ ...DEFAULT_POLICY_DATA });
	let message = $state('');
	let changes: ReturnType<typeof decisionChanges> | undefined = $state.raw();
	let form: HTMLFormElement | undefined = $state();

	// Tells the browser tests that the form is live.
	$effect(() => {
		form?.setAttribute('data-ready', '');
	});

	const outcome = (value: 'pass' | 'block') => (value === 'pass' ? 'Pass' : 'Block');
	const sentence = (found: ReturnType<typeof decisionChanges>) =>
		`${found.changed.length} of ${candidates.length} decisions change. ` +
		`${found.passEdited} candidates pass under your thresholds; ` +
		`${found.passBase} pass under the default policy.`;

	function apply(event: SubmitEvent) {
		event.preventDefault();
		changes = undefined;
		message = '';
		if (!base.ok || !production) return;
		const edited = parsePolicy({ ...values });
		if (!edited.ok) {
			message = edited.message;
		} else if (FIELDS.every(([field]) => edited.policy[field] === base.policy[field])) {
			message = 'These are the default thresholds: no decision changes.';
		} else {
			changes = decisionChanges(candidates, production, base.policy, edited.policy);
		}
		void announce(changes ? sentence(changes) : message);
	}

	function reset() {
		values = { ...DEFAULT_POLICY_DATA };
		changes = undefined;
		message = '';
		void announce('Policy reset to the default.');
	}
</script>

<svelte:head>
	<title>Try a policy - runledger</title>
</svelte:head>

<h1>Try a policy</h1>

<p>All data on this page is invented.</p>

{#if base.ok && production}
	<p>
		Change the thresholds to see which gate decisions change. Candidates are judged against the
		production run {production.id} (the id comes from the data). Nothing here changes the registry,
		promotion or the gate report: they always use the default policy.
	</p>

	<!-- Every value goes through the policy's own validation, which names the field. -->
	<form bind:this={form} onsubmit={apply} novalidate>
		{#each FIELDS as [field, label] (field)}
			<div class="field">
				<label for={field}>{label}</label>
				<input id={field} type="number" bind:value={values[field]} />
			</div>
		{/each}
		<p class="fields">
			<button type="submit">Apply thresholds</button>
			<button type="button" onclick={reset}>Reset to the default policy</button>
		</p>
	</form>

	{#if message}
		<p>{message}</p>
	{/if}

	{#if changes}
		<section aria-labelledby="edited-heading">
			<h2 id="edited-heading">Under your thresholds</h2>
			<p>
				These results use your thresholds. They are not the published numbers: the
				<a href={resolve('/report')}>gate report</a> uses the default policy only.
			</p>
			<p>{sentence(changes)}</p>
			{#if changes.changed.length}
				<Scroll label="Decisions that change under your thresholds table">
					<table>
						<caption>Decisions that change under your thresholds</caption>
						<thead>
							<tr>
								<th scope="col">Run</th>
								<th scope="col">Default policy</th>
								<th scope="col">Your thresholds</th>
								<th scope="col">Checks whose outcome changed</th>
							</tr>
						</thead>
						<tbody>
							{#each changes.changed as entry (entry.runId)}
								<tr>
									<th scope="row">{entry.runId}</th>
									<td>{outcome(entry.base)}</td>
									<td>{outcome(entry.edited)}</td>
									<td>{entry.checks.map((check) => checkCells(check)[0]).join('; ')}</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</Scroll>
			{:else}
				<p>No decision changes.</p>
			{/if}
		</section>
	{/if}
{:else if !base.ok}
	<p>{base.message}</p>
{/if}

<style>
	label {
		display: block;
	}

	.field {
		margin-block: 0.5rem;
	}
</style>
