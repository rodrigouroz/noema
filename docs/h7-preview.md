# H7 story navigation on preview and production

Production uses `H7_STAGE = "noema-db"` in `wrangler.production.toml`.
Preview uses `H7_STAGE = "noema-preview-db"` in `wrangler.preview.toml`.
Without the flag, H7 clustering and story navigation are disabled.

Migrations 0016 and 0017 are additive. Apply them to the target database before enabling the new
reader. An empty H7 feed falls back to the existing reader. The JSON cards
contract stays unchanged. HTML fragments use the same ranking as the homepage.

## Initial backfill

Use a local SQLite export of preview containing `articles` and
`article_cards`. With `CLOUDFLARE_API_TOKEN` in the environment, run from
the repository root, for example

```sh
npx tsx scripts/backfill-h7v3-staging.ts --database noema-preview-db \
  --sqlite .wrangler/preview.sqlite \
  --from 2026-12-28T03:00Z --to 2026-12-31T03:00Z > .wrangler/preview.sql
```

The interval uses fetched time, inclusive start and exclusive end. Omitting
both bounds selects the past 72 hours. Requests send article text to Workers
AI. Keep the local cache in `.wrangler/h7-preview` to resume after an error.
Stderr counts actual REST attempts including retries. Ficha calls are a subset
of DeepSeek calls. The cost estimate uses [Workers AI token prices](https://developers.cloudflare.com/workers-ai/platform/pricing/)
and assumes four characters per token when usage is missing.

The command only prints seed SQL. Review it before importing into the same
preview snapshot with empty H7 tables and refresh paused. Replaying that
file skips existing keys. Overlapping independently clustered exports are
unsupported. Use the Worker for subsequent arrivals. Preview has no cron
triggers, so the existing authenticated refresh and shadow endpoints drive it.
Each invocation admits up to three notes in arrival order, commits each under
a dedicated lease, then reconciles. On rate deferral the next invocation
reuses persisted decisions and resumes from committed groups.

## Benchmark choices

- Existing cards lack the benchmark ficha. Extract it with the round 5
  prompt before embedding. The normalized trigger supplies the initial name.
  During reconciliation DeepSeek names topics with at least two events.
  The stored name survives until the event count triples or two multi-event
  topics merge. The most-covered event leads the naming and L2 prompts.
- The Step 0 attachment prompt is from round 7 `h7v3_frozen_copy.py`.
  `engine.py` lacks its tipo field. Wire copies inherit tipo. With no
  candidates, the profile pattern and opinion metadata supply the fallback.
- Round 7 has no explicit complete-link floor. Apply the round 6 H6 floor
  of 0.72 to model-confirmed event joins and recheck live components.
- Use the first publication of an event for its timeline timestamp. A later
  outlet covering the same act cannot make it new. A context-only tema uses
  its first publication for sorting and has zero hechos.

## Local checks

```sh
npm run typecheck
npm run build
npm test
TEMAS_BROWSER=1 npx vitest run tests/temas.test.ts
npx everystate formal/TemaClustering.tla
```

The optional browser check uses Playwright Chromium and local D1 fixtures.
It exercises the built client at 320, 390 and 1280 pixels with offline AI.

## Replaying the Iteration 2 benchmark

Run from the repository root with the local benchmark at
`/workspace/noema-bench`, Python with NumPy and `CLOUDFLARE_WORKERS_AI_TOKEN`.
The exporter verifies the 30/12 and 29/12 input IDs against the frozen
neighborhoods. The runner imports the implementation beside it, so use a
local archive of the baseline for BEFORE. Both runs share the same inputs
and prompt cache under `.wrangler/bench`. Uncached prompts go to Workers AI.

```sh
python3 -B scripts/bench-input.py
mkdir -p .wrangler/bench/base/scripts
git archive 27b0fa5 src package.json | tar -x -C .wrangler/bench/base
cp scripts/bench-h7v3.ts .wrangler/bench/base/scripts/
npx tsx .wrangler/bench/base/scripts/bench-h7v3.ts BEFORE
npx tsx scripts/bench-h7v3.ts AFTER
```

Round 9 reports logical DeepSeek requests, including cache hits and naming
attempts. Fichas and embedding inputs are precomputed. The runner also
reports cache misses as `remote`. Append `tune` to limit a run to 30/12.
