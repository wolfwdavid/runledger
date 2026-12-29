<script lang="ts">
	import { resolve } from '$app/paths';
	import { reportFixed } from '#lib/core/report.ts';
	import Scroll from '#lib/ui/Scroll.svelte';
	import { checkCells } from '#lib/ui/checks.ts';
	import { percent } from '#lib/ui/format.ts';
	import { CHECK_NAMES, KIND_NAMES, ratioText } from '#lib/ui/report-text.ts';

	// Computed once from the bundled runs and the default policy; nothing on this page changes it.
	const results = reportFixed();

	const faultRows = [
		...results.kinds.map((entry) => ({ name: KIND_NAMES[entry.kind], ...entry })),
		{ name: 'All planted faults', ...results.faults }
	];

	const { production, policy, faults, clean } = results;
	const floorText =
		`The production run ${production.id} scores ${percent(production.overallBp)} overall, ` +
		`${production.overallBp - policy.minOverallBp} bp above the policy's floor of ` +
		`${percent(policy.minOverallBp)}.`;

	const lists = [
		{
			id: 'missed-heading',
			title: 'Planted faults that passed the gate',
			sentence: `${ratioText({ count: faults.passed, of: faults.planted })} planted faults passed the gate.`,
			entries: results.missed
		},
		{
			id: 'other-reason-heading',
			title: 'Planted faults blocked for another reason',
			sentence: `${ratioText({ count: faults.blockedOtherReason, of: faults.planted })} planted faults were blocked while the check for their own fault passed. They are not counted as caught.`,
			entries: results.otherReason
		},
		{
			id: 'false-blocks-heading',
			title: 'Clean candidates wrongly blocked',
			sentence: `${ratioText({ count: clean.blocked, of: clean.candidates })} clean candidates were blocked.`,
			entries: results.falseBlocks
		}
	];

	let section: HTMLElement | undefined = $state();

	// Tells the browser tests that the page is live.
	$effect(() => {
		section?.setAttribute('data-ready', '');
	});
</script>

<svelte:head>
	<title>Gate report - runledger</title>
</svelte:head>

<h1>Gate report</h1>

<p>All data on this page is invented.</p>

<p>
	Of the {results.totals.candidates} candidates, {results.totals.faulty} carry a deliberately planted
	fault and {results.totals.clean} are clean. A record kept beside the runs says which is which. The
	gate decides from the candidate, the production run and the policy alone and never reads that record.
	This page compares the gate's decisions with it.
</p>

<p>
	The numbers were computed with the default policy shown on the
	<a href={resolve('/')}>Registry page</a>.
</p>

<section aria-labelledby="measured-heading" bind:this={section}>
	<h2 id="measured-heading">Measured results</h2>

	<Scroll label="Planted faults under the default policy table">
		<table>
			<caption>Planted faults under the default policy</caption>
			<thead>
				<tr>
					<th scope="col">Fault kind</th>
					<th scope="col">Caught</th>
					<th scope="col">Blocked for another reason</th>
					<th scope="col">Passed the gate</th>
				</tr>
			</thead>
			<tbody>
				{#each faultRows as row (row.name)}
					<tr>
						<th scope="row">{row.name}</th>
						<td>{ratioText({ count: row.caught, of: row.planted })}</td>
						<td>{ratioText({ count: row.blockedOtherReason, of: row.planted })}</td>
						<td>{ratioText({ count: row.passed, of: row.planted })}</td>
					</tr>
				{/each}
			</tbody>
		</table>
	</Scroll>

	<Scroll label="Clean candidates under the default policy table">
		<table>
			<caption>Clean candidates under the default policy</caption>
			<thead>
				<tr>
					<th scope="col">Result</th>
					<th scope="col">Candidates</th>
				</tr>
			</thead>
			<tbody>
				<tr>
					<th scope="row">Wrongly blocked</th>
					<td>{ratioText({ count: results.clean.blocked, of: results.clean.candidates })}</td>
				</tr>
				<tr>
					<th scope="row">Passed the gate</th>
					<td>{ratioText({ count: results.clean.passed, of: results.clean.candidates })}</td>
				</tr>
			</tbody>
		</table>
	</Scroll>

	<p>
		A stale evaluation set is caught by construction: the evaluation set check fails exactly when a
		candidate's evaluation set version is not the one the policy requires, and that is what this
		fault is. Its row shows that the rule exists, not that the gate is good at finding anything.
	</p>

	<Scroll label="Checks that blocked clean candidates table">
		<table>
			<caption>Checks that blocked clean candidates</caption>
			<thead>
				<tr>
					<th scope="col">Check</th>
					<th scope="col">Clean candidates it blocked</th>
				</tr>
			</thead>
			<tbody>
				{#each results.cleanBlockedByCheck as row (row.check)}
					<tr>
						<th scope="row">{CHECK_NAMES[row.check]}</th>
						<td>{ratioText({ count: row.count, of: clean.candidates })}</td>
					</tr>
				{/each}
			</tbody>
		</table>
	</Scroll>
	<p>A candidate blocked by two checks is counted in both rows.</p>

	<p>
		{floorText} The floor was fixed before any run was measured and was not moved afterwards. A clean
		candidate that scores a little lower than production can fall below it; the first row of the table
		above counts the clean candidates the overall accuracy check blocked.
	</p>

	{#each lists as list (list.id)}
		<section aria-labelledby={list.id}>
			<h2 id={list.id}>{list.title}</h2>
			<p>{list.sentence}</p>
			{#each list.entries as entry (entry.runId)}
				<h3>
					{entry.runId}: {entry.kind === 'none' ? 'no planted fault' : KIND_NAMES[entry.kind]}
				</h3>
				<Scroll label={`Checks for ${entry.runId} table`}>
					<table>
						<caption>Checks for {entry.runId}</caption>
						<thead>
							<tr>
								<th scope="col">Check</th>
								<th scope="col">Measured</th>
								<th scope="col">Threshold</th>
								<th scope="col">Outcome</th>
							</tr>
						</thead>
						<tbody>
							{#each entry.checks.map(checkCells) as [name, measured, threshold, outcome] (name)}
								<tr>
									<th scope="row">{name}</th>
									<td>{measured}</td>
									<td>{threshold}</td>
									<td>{outcome}</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</Scroll>
			{:else}
				<p>None.</p>
			{/each}
		</section>
	{/each}

	<details>
		<summary>What these counts mean</summary>
		<p>A check did not pass when it failed or could not be computed. Either one blocks.</p>
		<dl>
			<dt>Caught</dt>
			<dd>
				A candidate with a planted fault that the gate blocked, where at least one check matching its
				fault kind did not pass. The matching check is any slice check for a slice regression, the
				latency check for a latency blow-up, the sample count check for a metric from too few
				samples, and the evaluation set check for a stale evaluation set.
			</dd>
			<dt>Blocked for another reason</dt>
			<dd>
				A candidate with a planted fault that the gate blocked while every check matching its fault
				kind passed. It is counted on its own and is not a catch.
			</dd>
			<dt>Passed the gate</dt>
			<dd>
				A candidate the gate let through. For a candidate with a planted fault this is a miss.
			</dd>
			<dt>Wrongly blocked</dt>
			<dd>A clean candidate that the gate blocked.</dd>
		</dl>
		<p>
			Each candidate listed on this page is shown with the checks that did not pass and the checks
			for its own fault kind.
		</p>
		<p>
			Every number is a count over its denominator; the percentage beside it is rounded. A count
			whose denominator is zero reads "not defined".
		</p>
	</details>
</section>

<style>
	dt {
		font-weight: bold;
	}
</style>
