# runledger

A model registry with a promotion gate that runs in the browser, over invented training runs. Today it lists 61 invented runs (one production model and 60 candidates) in a registry table with each run's stage, configuration, overall accuracy and latency; the promotion gate comes next. The runs come from a seeded generator in the repository, so they are the same on every machine. No model was trained. It was not checked with a screen reader or in browsers other than Chromium. All data is invented.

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
