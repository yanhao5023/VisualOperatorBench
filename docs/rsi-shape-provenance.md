# RSI Shape provenance and mapping

This document records how the RSI MatMulV3 shape snapshot relates to VisualOperatorBench. It is a source and mapping contract. It does not replace `data/rsi.json` and it does not claim that the two identifiers are interchangeable.

## Sources

| Source | Value |
|---|---|
| Upstream repository | `https://github.com/yanhao5023/VisualOperatorBench` |
| Upstream branch | `main` |
| Upstream commit inspected | `46841970ba0ed4afeafa30045a2e603417765fbb` |
| Fork used for this change | `https://github.com/ShyRa1n/VisualOperatorBench` |
| Fork branch | `main` |
| Local RSI snapshot | `tasks/a5-linear-78703/shapes.csv` |
| Local RSI snapshot SHA-256 | `0cb7324cf9e4271540957f487e6affdc666f0ca22910620ecb20a4988bf68e22` |
| Mapping status | `schema-defined, row mapping pending` |

The local snapshot remains the frozen input for existing RSI receipts. A future data update must record a new upstream commit and a new local snapshot hash.

## Why the identifiers are different

The RSI task uses a flat shape inventory with rows identified locally as `s00001`, `s00002`, and so on. Each row has the fields `M`, `K`, `N`, `dtype`, and `layout`.

VisualOperatorBench A5 records use IDs such as `A5:D_00045:13`. The record is an end-to-end Linear scenario. Its JSON object contains a rule, scene, phase, input descriptions, output descriptions, validation metadata, and a kernel list. One record can contain several MatMulV3 calls mixed with RMSNorm, Slice, BatchMatMulV3, or other operators.

Therefore the following is invalid.

```text
s00001 == A5:D_00045:13
```

A valid mapping must identify the MatMulV3 occurrence inside the end-to-end record and retain the occurrence index. A record-level elapsed time cannot be presented as a single MatMulV3 operator time without a segment boundary or an explicit attribution rule.

## Canonical mapping record

A future mapping file should contain one row per MatMulV3 occurrence.

```json
{
  "local_shape_id": "s00001",
  "source_record_id": "A5:D_00045:13",
  "source_commit": "46841970ba0ed4afeafa30045a2e603417765fbb",
  "source_rule": "D-R16",
  "source_point_index": 13,
  "operator_occurrence": 0,
  "M": 1,
  "K": 5120,
  "N": 1280,
  "dtype": "BF16",
  "layout": "ND",
  "kernel_name": "MatMulV3_ND_ND_ND_ND_BF16_BF16_BF16_BF16_high_performance_66",
  "mapping_status": "exact",
  "evidence": [
    "input tensor dimensions",
    "actual tensor dimensions",
    "dtype",
    "layout",
    "kernel name",
    "occurrence ordinal"
  ]
}
```

The example is a schema example. It is not a claim that `s00001` has this source record.

## Matching key

The matching key is the tuple below.

```text
source commit
source record id
operator occurrence ordinal
M, K, N
dtype
layout and transpose semantics
kernel name or verified tiling key
device and software identity
```

`M/K/N` and dtype alone are insufficient. A record is `exact` only when the occurrence, tensor semantics, layout, kernel identity, and source commit all agree. Multiple possible occurrences are `ambiguous`. A shape with no source record is `unmapped`. A source record with no isolated MatMul occurrence is `not-attributable`.

## Performance fields

VisualOperatorBench `points[*].us` is a record-level measurement for the scenario. RSI operator measurements are complete MatMulV3 device-task measurements. They must remain separate until a segment boundary and attribution method are documented.

A future PR may add either of the following.

1. A source mapping table without performance values.
2. An explicitly attributed MatMulV3 segment table with its own measurement boundary, CRC, kernel identity, and validation status.

It must not copy an end-to-end `us` value into an operator curve or replace an RSI measurement with a scenario-level value.

## Update rules

- Keep existing records in `data/rsi.json`.
- Add new RSI rounds as `[run_id, round_number, points]` only after the source commit and mapping table are frozen.
- Use the VisualOperatorBench `record_id` format only for source records that pass the exact mapping rules.
- Mark unresolved rows as `pending` or leave them unmapped. Do not infer IDs from sorted row order or from an `M` value.
- Run `python3 scripts/validate_rsi.py data/rsi.json --update-version` after a data change.
- A source commit change requires a new mapping snapshot and a new review.
