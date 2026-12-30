# Fact grouping check

Run from the repository root after `npm ci`. Set `EVAL_DIR` to the local copy of the 2026-12-29 evaluation directory if it differs from `/workspace/noema-clustering-eval`.

```sh
npx tsx experimentos/story-facts/sample.mjs
npx tsx experimentos/story-facts/eval.mjs
```

The first command prints both texts for each label index. The second prints errors, counts and scores. Neither command calls AI or D1. The inputs are the snapshot, the event memberships in `astra/methods/event.json` underlying Kai’s ranked feed, the fact index and float32 embeddings, and the original title/summary embeddings. The existing shadow metrics identify independent sources. The sample uses 12 pairs of independent originals per cosine interval [0.60, 0.70), [0.70, 0.80), [0.80, 0.87) and ≥0.87 with seed 29.

I labeled 31 positives and 17 negatives by shared concrete claim. A compound bullet can support more than one claim. The sample informed development, so these unweighted scores describe this sample only. The direct baseline compares normalized float32 vectors. The feed method uses the actual Int8 packing and checks whether both bullets ended up in a shared group after processing the whole event in publication order.

| Method | TP | FP | FN | Precision | Recall |
| --- | ---: | ---: | ---: | ---: | ---: |
| Cosine ≥0.80 | 20 | 4 | 11 | 83.3% | 64.5% |
| Feed | 25 | 3 | 6 | 89.3% | 80.6% |

The feed accepts ≥0.84 or ≥0.70 with lexical overlap, subject to guards for numbers, negation, time and same-article pairs. A few Spanish court-order patterns identify separate claims in compound bullets. The longest standalone wording is preferred. Counts apply to the shared claim. Extra details in that wording may come from just one source. Common vocabulary can still join different actions, especially in a mistaken event cluster. Example 45 confuses travel with arrival.

In event 574, 12 bullets explicitly mention the travel ban. Kai’s greedy ≥0.80 linkage produces six groups when compound bullets are included, compared with four reported in the design. The feed finds one travel group with 11 independent outlets after collapsing Perfil’s copy. Página/12 discusses an asset freeze but its snapshot bullets do not explicitly mention the ban.

## 240-pair and Kai 84-pair overlap note

`build-sample-240.mjs` excludes Kai’s 84-pair sample when drawing the stratified portion, but its hand-picked Adorni section overlaps on one pair: **held-out #217 equals Kai #79** (snapshot fact rows 3247 and 3332). Kai shares 24 clusters and 44 fact rows with the 240-pair sample, with zero exact pairs shared with dev. Treat Kai’s 84-pair sample as independently labeled continuity data and report the Adorni slice separately as a known regression case. `bench.mts` and `sweep.mts` pin the base revision to `7f3b5df`.
