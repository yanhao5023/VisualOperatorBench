# RSI Shape mapping policy

This policy accompanies `docs/rsi-shape-provenance.md`. The first integration PR records the source and schema only. It deliberately leaves `data/rsi.json` unchanged until the row-level mapping has been generated and reviewed.

## Mapping states

- `exact` means one VisualOperatorBench MatMulV3 occurrence matches the frozen RSI shape and all execution identity fields.
- `ambiguous` means more than one occurrence matches. It requires an occurrence-level selector before it can be used.
- `unmapped` means no source occurrence has been found.
- `not-attributable` means the source record has only end-to-end timing and no defensible MatMulV3 segment boundary.
- `pending` means the source or mapping evidence has not been frozen.

Only `exact` rows can enter a future `data/rsi.json` update. `pending`, `ambiguous`, `unmapped`, and `not-attributable` rows remain outside the published RSI curve.

## What this PR does not do

- It does not rewrite the existing RSI rounds.
- It does not add guessed `record_id` values.
- It does not interpret an end-to-end Linear scenario time as a MatMulV3 operator time.
- It does not change the upstream Shape inventory or delete existing VisualOperatorBench data.

## Next mapping artifact

The follow-up PR should add a machine-readable mapping table with the source commit, source record ID, occurrence ordinal, shape fields, layout semantics, kernel identity, mapping status, and evidence references. It should include an automated check that rejects duplicate exact mappings and source-commit drift.
