# runledger

A model registry with a promotion gate that runs in the browser, over invented training runs. A candidate model replaces the production model only if a policy lets it: a floor on overall accuracy, a limit on how far any one slice may drop (judged against the noise from repeated evaluation), a latency budget, a minimum sample count and a required evaluation set. Some candidates carry a deliberately planted fault that the gate cannot see, and a report page counts how many the gate catches and how many clean candidates it wrongly blocks. It misses some and wrongly blocks one, and this file says which and why.

Live: https://wolfwdavid.github.io/runledger/

## What it is

- **A generator.** A seeded generator makes the same runs on every machine, using integer arithmetic only: one production model and the candidates derived from it, directly or through another candidate. Each run has a configuration, an evaluation set version, six slices each evaluated five times, latency figures and a training curve. All of it is invented; no real organisation's data is used.
- **A registry.** The first page lists every run with its stage, configuration, overall accuracy and latency. It can be filtered by stage, sorted by accuracy or latency, and followed from a run to the run it was derived from.
- **A promotion gate.** Pick a candidate and the gate says pass or block, with every check, its measured number, its threshold and its outcome. A candidate that passes can be moved to staging and then to production, where it replaces the production model; one that is blocked is refused with its reasons. Every stage change is a row in a transition log, and production can be rolled back. The log is held in memory and is lost on reload.
- **A comparison page.** Any two runs side by side: their configuration with each differing setting marked in words, their accuracy curves on a chart with the same numbers in a table, and each slice's change against the noise band.
- **A policy page.** The five thresholds can be edited to see which decisions change. Those results are labelled as not the published numbers; the registry, promotion and the report always use the default policy.
- **A gate report.** A record kept beside the runs says which candidates carry a planted fault. The gate never reads it. The report page compares the gate's decisions with it.

## Run it

Needs Node 24 and pnpm.

```bash
pnpm install
pnpm dev
pnpm lint
pnpm check
pnpm test
pnpm test:e2e   # set E2E_PORT if port 4173 is taken
```

`pnpm test` runs the unit tests. `pnpm test:e2e` builds the site with the production base path and runs the browser tests against a preview of that build, in Chromium. The first time, install the browser with `pnpm exec playwright install chromium`.

To regenerate the results file after a change to the generator, the gate, the policy or the report code (Git Bash): `UPDATE_RESULTS=1 pnpm test`. The file is never edited by hand.

## Results

What was measured: the gate's decision for every candidate under the default policy, compared with the record of which candidates carry a planted fault.

- Candidates: 60 invented candidates, 24 with a planted fault and 36 clean
- Default policy: overall accuracy at least 90.40%, slice drop at most 2.0 noise bands, p95 latency at most 150 ms, at least 400 samples per slice, evaluation set v3
- Planted faults caught: 20 of 24 (83%)
- Planted faults blocked for another reason (not counted as caught): 1 of 24 (4%)
- Planted faults that passed the gate: 3 of 24 (13%)
- Clean candidates wrongly blocked: 1 of 36 (3%)

By kind of fault:

| Fault kind | Caught | Blocked for another reason | Passed the gate |
| --- | --- | --- | --- |
| Slice regression hidden by a better overall score | 5 of 6 (83%) | 0 of 6 (0%) | 1 of 6 (17%) |
| Latency blow-up | 6 of 6 (100%) | 0 of 6 (0%) | 0 of 6 (0%) |
| Metric from too few samples | 3 of 6 (50%) | 1 of 6 (17%) | 2 of 6 (33%) |
| Stale evaluation set | 6 of 6 (100%) | 0 of 6 (0%) | 0 of 6 (0%) |

The counts come from `src/lib/data/results.json`. The generator is seeded, and the default policy was written and committed before any gate decision was computed. On every push a unit test compares the file with a fresh run, browser tests compare it with what the report page shows, and another unit test compares the lines above with the file.

What each count means:

- **Caught.** A candidate with a planted fault that the gate blocked, where a check matching its fault did not pass: any slice check for a slice regression, the latency check for a latency blow-up, the sample count check for too few samples, the evaluation set check for a stale evaluation set.
- **Blocked for another reason.** A candidate with a planted fault that the gate blocked while every check matching its fault passed. It is counted on its own and is not a catch.
- **Passed the gate.** A candidate the gate let through. For a candidate with a planted fault this is a miss.
- **Wrongly blocked.** A clean candidate that the gate blocked.

Every number is a count over its denominator; the percentage beside it is rounded.

## What the gate gets wrong

- Passed with a planted fault: r025 (Metric from too few samples), r037 (Metric from too few samples), r045 (Slice regression hidden by a better overall score)
- Blocked for another reason: r040 (Metric from too few samples)
- Wrongly blocked: r028

Why, as far as the results file shows it:

- **Too few samples.** The fault cuts one slice down to a small share of its samples. Every sample fault that passed still had more samples in its smallest slice than the minimum: the slice that was cut was a large one, and what was left of it was still enough for the rule. The minimum was set under the smallest full slice, so it catches a cut to a small slice and not always a cut to a large one.
- **Slice regression.** Every slice regression that passed had a slice that dropped, by less than the limit for that slice but by more than nine tenths of it. The planted drops are drawn from a range that starts below the limit, so some of them are inside the noise by design, and a gate that judges against the noise lets those through.
- **Blocked for another reason.** Every fault blocked for another reason is a sample fault that the overall accuracy check blocked while the sample count check passed. The gate stopped it without seeing the fault it carried, which is luck and not detection.
- **Wrongly blocked.** Every clean candidate that was blocked failed the latency check alone, by 1 ms. A clean candidate's latency is drawn from a range whose top is a little over the budget, so this can happen by design.
- **Caught every time.** Every latency blow-up and every stale evaluation set was caught. The stale evaluation set is caught by construction: the check fails exactly when the version is not the required one, and that is what the fault is. Its row shows that the rule exists, not that the gate is good at finding anything.

Which check blocked clean candidates (a candidate blocked by two checks would be counted in both rows):

| Check | Clean candidates it blocked |
| --- | --- |
| Overall accuracy | 0 of 36 (0%) |
| Any slice | 0 of 36 (0%) |
| Latency (p95) | 1 of 36 (3%) |
| Smallest slice sample count | 0 of 36 (0%) |
| Evaluation set | 0 of 36 (0%) |

- Production: r000 scores 90.42% overall, 2 bp above the floor of 90.40%

The floor was set on paper, a little under the overall score the generator was designed to give the production run. Repeated evaluation put the measured score lower than the designed one, so the floor sits just under the production score and leaves very little room. In this run the overall accuracy check blocked no clean candidate, but it could have, and the floor was not moved.

Nothing was tuned after measuring. The generator, the policy and the gate were fixed before the first measurement, and the results file was written once, by the test run and not by hand. Every listed candidate is shown with its checks at https://wolfwdavid.github.io/runledger/report

## What these numbers do not show

- The metrics are synthetic. No model was trained or served, and the gate was never used in production.
- The same person wrote the generator, the faults and the gate. The faults are the four kinds the author planted, so the counts say nothing about faults nobody thought of.
- One seed and a few dozen candidates: the counts are small, and another seed would give other counts.
- "Caught" for a slice regression means that some slice check did not pass, not that the gate picked out the slice the fault was planted in.
- The stale evaluation set is caught by construction, as said above.
- The noise band comes from five repeated evaluations per slice, which the generator draws from a fixed spread. Real evaluation noise is not this tidy.
- Stages and the transition log are held in memory and are gone on reload. Nothing is stored and nothing is sent anywhere. There are no accounts: the log records what was moved, not who moved it.
- A rollback is not gated, and the page says so.
- The policy page is a what-if. The published results are for the default policy only.

## Accessibility

What is checked, and how:

- Contrast of text, links, borders, the chart's lines and the focus outline in a light and a dark theme, against WCAG 2.2 AA (4.5 to 1 for text, 3 to 1 for borders, lines and the focus outline). A unit test computes the ratios from the colour tokens, and a browser test computes them from all four rendered pages in both themes and checks that every text colour it measured is one of the tokens. The lowest text contrast it measured is 6.39 to 1 in the light theme and 8.89 to 1 in the dark theme. The theme follows the system setting.
- One `main`, one navigation, one `h1` per page, heading levels that do not skip, a skip link, a name for every control and a visible label for every field.
- Every table has a caption, column headers and a row header on each row. The chart has the same numbers in a table under it.
- Focus order follows the page from top to bottom and every stop shows a focus outline. A table that can be wider than the screen sits in its own named box that takes keyboard focus, so it can be scrolled from the keyboard.
- No sideways page scroll at 320 pixels, and controls at least 24 pixels tall.
- One status region reports every outcome.
- State is written in words: pass or block, the stage of a run, differs or same, beyond or within the noise band. The chart's two lines have one colour and differ by dashes and by a label each.

## How it is built

`src/lib/core` holds the generator, the gate, the stage service, the comparison, the what-if and the report code, in plain TypeScript with no framework code. `src/lib/data` holds the default policy and the committed results file. `src/lib/ui` and `src/routes` are a SvelteKit site prerendered to static files and served by GitHub Pages; there is no server.

The policy is data, validated against a schema before use; an invalid value is rejected with a message that names the field. The gate is a pure function of the candidate, the production run and the policy. Stage changes go through one typed service whose requests and responses are checked against schemas: it gates every move against the run in production at that moment, never writes to the runs it was given, and has no operation that edits or removes a log entry. The chart is hand-written SVG; there is no charting library.

Lint rules keep the boundaries, and probe tests show the rules bite: only the generator, the report code and tests may read the record of planted faults, so the gate, the service, the pages and the browser tests cannot learn which runs are faulty; only the report page reads the report; the logic has no clock, no randomness beyond the seeded generator and no storage. A content security policy limits connections to the page's own origin.

Lint, type check, unit tests and browser tests run on every push, and the site is deployed only when they pass.

## Not checked

- No screen reader was used. How the status messages, the chart's description and the table headers are spoken was never heard.
- No automated accessibility scanner was used. The checks above are hand-written assertions.
- Browsers other than Chromium, and real devices at 320 pixels; the reflow test uses a resized desktop browser.
- The colour of a visited link on the rendered page: a browser reports the unvisited colour to scripts, so the visited colour is checked from the tokens only.
- That the generator gives the same runs on every engine. This is argued from exact integer arithmetic and tested on two machines only, a Windows machine and the Linux runner.
- Rows that read "Cannot be computed" or "Not available", and a report list that is empty: no bundled run produces one, so they are covered by unit tests or not at all on the page.
- The registry page's message for an invalid default policy has no browser test.
- That a failing check stops a deploy was not shown by sending a failing push; it rests on the workflow's job order.
- The deployed site in CI. The browser tests run against a preview of the same build, locally and in CI; the deployed pages are checked separately after a deploy.

## Build

A hand-run base-path build in Git Bash on Windows: `MSYS_NO_PATHCONV=1 BASE_PATH=/runledger pnpm build`

## License

MIT. See `LICENSE`.
