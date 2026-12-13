# Vault intent classifier: corpus and evaluation

The owner's vault commands ("اربط ...", "حساباتي", "امسح ...") are recognised by one cheap
classifier call (`vaultIntent` in `lib/web.js`), with a deterministic fallback when that call fails.

## Files
- `handcrafted.json` - hand written ground truth, one line per case: `{text, action, site}`.
  `site` is the expected site key, `""` when the request names no site, `null` when it does not matter.
- `generate.mjs` - writes a large synthetic corpus from templates, fillers, typos, hamza variants,
  brand names and URLs. Deterministic (seeded), so the same command gives the same corpus.
- `run.mjs` - runs the classifier over a corpus and prints accuracy overall and per action, the
  failure patterns, and the first failures.

## Commands
```
node test/vault-intent/generate.mjs --out test/vault-intent/generated.json --target 10000
GEMINI_KEY=... node test/vault-intent/run.mjs --file handcrafted.json
GEMINI_KEY=... node test/vault-intent/run.mjs --file generated.json --sample 300 --concurrency 3
GEMINI_KEY=... node test/vault-intent/run.mjs --file generated.json --all --concurrency 3 --offset 0 --limit 200
```
Results append to `results-<file>.jsonl`, so a long run can be split across several calls with
`--offset` / `--limit`.

## Throughput and the free tier
One call per message against the free Gemini tier settles at about one message per second with
concurrency 3; higher concurrency returns 429s, which show up as `null` results and are retried.
That makes a full 9k run a multi hour job, which is why the numbers in the report come from the
160 handcrafted cases plus a stratified sample, and the script is here to run the rest.
