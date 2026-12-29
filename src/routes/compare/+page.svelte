<script lang="ts">
	import { compare } from '#lib/core/compare.ts';
	import { RUNS } from '#lib/core/runs.ts';
	import type { Run } from '#lib/core/schemas.ts';
	import { polylinePoints } from '#lib/ui/chart.ts';
	import { percent, rate } from '#lib/ui/format.ts';
	import Scroll from '#lib/ui/Scroll.svelte';
	import { announce } from '#lib/ui/status.svelte.ts';

	// The plot area inside the chart's 360 by 220 box, leaving room for the axis texts.
	const PLOT = { left: 64, top: 12, width: 284, height: 166 };

	const SETTINGS: Record<string, [string, (value: number | string | null) => string]> = {
		learningRateE6: ['Learning rate', (value) => rate(Number(value))],
		batchSize: ['Batch size', String],
		layers: ['Layers', String],
		trainSeed: ['Training seed', String],
		evalSetVersion: ['Evaluation set', (value) => `v${value}`],
		parentId: ['Derived from', (value) => (value === null ? 'none' : String(value))]
	};

	const bp = (value: number | null) => (value === null ? 'Not available' : percent(value));
	const loss = (milli: number | null) =>
		milli === null
			? 'Not available'
			: `${Math.floor(milli / 1000)}.${String(milli % 1000).padStart(3, '0')}`;
	const signed = (value: number) => (value > 0 ? `+${value} bp` : `${value} bp`);

	let chosenA = $state('');
	let chosenB = $state('');
	let error = $state('');
	let shown: { a: Run; b: Run } | undefined = $state.raw();
	let form: HTMLFormElement | undefined = $state();

	const result = $derived(shown && compare(shown.a, shown.b));
	// Both lines share one scale, so their heights can be compared.
	const chart = $derived.by(() => {
		if (!shown) return undefined;
		const a = shown.a.curve.map((point) => point.accuracyBp);
		const b = shown.b.curve.map((point) => point.accuracyBp);
		const min = Math.min(...a, ...b);
		const max = Math.max(...a, ...b);
		return {
			min,
			max,
			a: polylinePoints(a, min, max, PLOT.width, PLOT.height),
			b: polylinePoints(b, min, max, PLOT.width, PLOT.height),
			first: shown.a.curve.at(0)?.step,
			last: shown.a.curve.at(-1)?.step
		};
	});

	// Tells the browser tests that the form is live.
	$effect(() => {
		form?.setAttribute('data-ready', '');
	});

	function submit(event: SubmitEvent) {
		event.preventDefault();
		const a = RUNS.find((run) => run.id === chosenA);
		const b = RUNS.find((run) => run.id === chosenB);
		shown = undefined;
		error = !a || !b ? 'Choose two runs first.' : a === b ? 'Choose two different runs.' : '';
		if (!a || !b || error) {
			void announce(error);
			return;
		}
		shown = { a, b };
		const slices = compare(a, b).slices;
		const beyond = slices.filter((row) => row.beyond).length;
		void announce(
			`Comparing ${a.id} with ${b.id}: ${beyond} of ${slices.length} slices moved beyond the noise band.`
		);
	}
</script>

<svelte:head>
	<title>Compare runs - runledger</title>
</svelte:head>

<h1>Compare runs</h1>

<p>All data on this page is invented.</p>

<form class="fields" bind:this={form} onsubmit={submit}>
	<label for="run-a">Run A</label>
	<select id="run-a" bind:value={chosenA}>
		<option value="">Choose a run</option>
		{#each RUNS as run (run.id)}
			<option value={run.id}>{run.id}</option>
		{/each}
	</select>
	<label for="run-b">Run B</label>
	<select id="run-b" bind:value={chosenB}>
		<option value="">Choose a run</option>
		{#each RUNS as run (run.id)}
			<option value={run.id}>{run.id}</option>
		{/each}
	</select>
	<button type="submit">Compare runs</button>
</form>

{#if error}
	<p>{error}</p>
{/if}

{#if shown && result && chart}
	<section aria-labelledby="result-heading">
		<h2 id="result-heading">{shown.a.id} compared with {shown.b.id}</h2>

		<Scroll label="Configuration table">
			<table>
				<caption>Configuration</caption>
				<thead>
					<tr>
						<th scope="col">Setting</th>
						<th scope="col">{shown.a.id}</th>
						<th scope="col">{shown.b.id}</th>
						<th scope="col">Differs</th>
					</tr>
				</thead>
				<tbody>
					{#each result.config as row (row.field)}
						<tr>
							<th scope="row">{SETTINGS[row.field][0]}</th>
							<td>{SETTINGS[row.field][1](row.a)}</td>
							<td>{SETTINGS[row.field][1](row.b)}</td>
							<td>{row.differs ? 'Differs' : 'Same'}</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</Scroll>

		<svg viewBox="0 0 360 220" role="img" aria-labelledby="chart-title">
			<title id="chart-title">
				Accuracy by training step for {shown.a.id} and {shown.b.id}. The same numbers are in the table below.
			</title>
			<line class="axis" x1={PLOT.left} y1={PLOT.top} x2={PLOT.left} y2={PLOT.top + PLOT.height} />
			<line
				class="axis"
				x1={PLOT.left}
				y1={PLOT.top + PLOT.height}
				x2={PLOT.left + PLOT.width}
				y2={PLOT.top + PLOT.height}
			/>
			<g transform="translate({PLOT.left} {PLOT.top})">
				<polyline points={chart.a} />
				<polyline class="dashed" points={chart.b} />
			</g>
			<text x={PLOT.left - 6} y={PLOT.top + 10} text-anchor="end">{percent(chart.max)}</text>
			<text x={PLOT.left - 6} y={PLOT.top + PLOT.height} text-anchor="end">{percent(chart.min)}</text>
			<text x={PLOT.left} y="198">step {chart.first}</text>
			<text x={PLOT.left + PLOT.width} y="198" text-anchor="end">step {chart.last}</text>
			<!-- The key sits low on the right, where curves that rise leave room. -->
			<line x1="216" y1="138" x2="252" y2="138" />
			<text x="258" y="143">A: {shown.a.id}</text>
			<line class="dashed" x1="216" y1="160" x2="252" y2="160" />
			<text x="258" y="165">B: {shown.b.id}</text>
		</svg>

		<Scroll label="Metric curves table">
			<table>
				<caption>Metric curves</caption>
				<thead>
					<tr>
						<th scope="col">Step</th>
						<th scope="col">{shown.a.id} accuracy</th>
						<th scope="col">{shown.a.id} loss</th>
						<th scope="col">{shown.b.id} accuracy</th>
						<th scope="col">{shown.b.id} loss</th>
					</tr>
				</thead>
				<tbody>
					{#each result.curve as point (point.step)}
						<tr>
							<th scope="row">{point.step}</th>
							<td>{bp(point.aAccuracyBp)}</td>
							<td>{loss(point.aLossMilli)}</td>
							<td>{bp(point.bAccuracyBp)}</td>
							<td>{loss(point.bLossMilli)}</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</Scroll>

		<Scroll label="Slices table">
			<table>
				<caption>Slices</caption>
				<thead>
					<tr>
						<th scope="col">Slice</th>
						<th scope="col">{shown.a.id}</th>
						<th scope="col">{shown.b.id}</th>
						<th scope="col">Change</th>
						<th scope="col">Noise band</th>
						<th scope="col">Against the band</th>
					</tr>
				</thead>
				<tbody>
					{#each result.slices as row (row.slice)}
						<tr>
							<th scope="row">{row.slice}</th>
							<td>{bp(row.aBp)}</td>
							<td>{bp(row.bBp)}</td>
							<td>{row.changeBp === null ? 'Not available' : signed(row.changeBp)}</td>
							<td>{row.band === null ? 'Not available' : `${row.band.toFixed(1)} bp`}</td>
							<td>
								{row.beyond === null
									? 'Not available'
									: row.beyond
										? 'Beyond the noise band'
										: 'Within the noise band'}
							</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</Scroll>
		<p>
			A change is beyond the noise band when it is larger than the spread that repeated evaluation
			alone produces between these two runs.
		</p>
	</section>
{/if}

<style>
	/* The chart shrinks with the page; its texts are sized in the chart's own units. */
	svg {
		display: block;
		width: 100%;
		max-width: 30rem;
		height: auto;
	}

	polyline,
	line {
		fill: none;
		stroke: var(--text);
		stroke-width: 2;
	}

	/* Line B differs from line A by its dashes, not by colour. */
	.dashed {
		stroke-dasharray: 6 4;
	}

	.axis {
		stroke: var(--border);
		stroke-width: 1;
	}

	text {
		fill: var(--text);
		font-size: 14px;
	}
</style>
