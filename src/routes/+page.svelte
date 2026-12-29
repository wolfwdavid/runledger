<script lang="ts">
	import { RUNS } from '#lib/core/runs.ts';
	import { percent, rate } from '#lib/ui/format.ts';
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
