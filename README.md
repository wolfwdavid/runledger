# runledger

A model registry with a promotion gate that runs in the browser, over invented training runs. It lists 61 invented runs (one production model and 60 candidates) in a registry table with each run's stage, configuration, overall accuracy and latency, and shows the default promotion policy. Pick a candidate and the gate says whether it could replace the production run: pass or block, with every check, its measured number, its threshold and its outcome. A slice may drop only so far against production, judged against the noise band from repeated evaluation. A candidate that passes can be moved to staging and then to production, where it replaces the production run; one that is blocked is refused with its reasons. Every stage change is a row in a transition log and can be rolled back; the log is held in memory and is lost on reload. The registry can be filtered by stage, sorted by accuracy or latency, and followed from a run to the run it was derived from. Any two runs can be compared: their configuration, their accuracy curves on a chart with the same numbers in a table, and each slice's change against the noise band. The policy's thresholds can be edited on their own page to see which decisions change; those results are labelled and kept apart from the published numbers, which always use the default policy. Some candidates carry a deliberately planted fault; the gate decides from the two runs and the policy alone and cannot read which ones. A gate report page shows, against the hidden truth record, how many planted faults the gate catches and how many clean candidates it wrongly blocks, checked against a committed results file. It also lists every planted fault that got through and every clean candidate wrongly blocked, with the checks behind each. The runs come from a seeded generator in the repository, so they are the same on every machine. No model was trained. It was not checked with a screen reader or in browsers other than Chromium. All data is invented.

Live: https://wolfwdavid.github.io/runledger/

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

`pnpm test` runs the unit tests. `pnpm test:e2e` builds the site with the production base path and runs the browser test against a preview of that build, in Chromium. The first time, install the browser with `pnpm exec playwright install chromium`.

## Build

A hand-run base-path build in Git Bash on Windows: `MSYS_NO_PATHCONV=1 BASE_PATH=/runledger pnpm build`

## License

MIT. See `LICENSE`.
