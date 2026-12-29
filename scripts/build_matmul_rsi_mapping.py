#!/usr/bin/env python3
"""Build a conservative MatMulV3-to-VisualOperatorBench mapping snapshot."""
import argparse
import csv
import json
from collections import defaultdict
from pathlib import Path


def normalize_dtype(value):
    value = value.upper()
    return {"BFLOAT16": "BF16", "FLOAT16": "FP16", "HALF": "FP16",
            "FLOAT32": "FP32", "FLOAT": "FP32"}.get(value, value)


def load_shapes(path):
    result = {}
    with path.open(encoding="utf-8-sig", newline="") as stream:
        for index, row in enumerate(csv.DictReader(stream), 1):
            key = (int(row["M"]), int(row["K"]), int(row["N"]), row["dtype"], row["layout"])
            result[key] = f"s{index:05d}"
    return result


def points(repository):
    for path in sorted((repository / "data/a5").glob("*.txt")):
        obj = json.loads(path.read_text(encoding="utf-8"))
        groups = [obj] if isinstance(obj, dict) else obj
        for group in groups:
            if isinstance(group, dict):
                for point in group.get("points", []):
                    yield group, point


def collect(shapes, repository):
    found = defaultdict(dict)
    point_count = 0
    for group, point in points(repository):
        point_count += 1
        try:
            actual = json.loads(point.get("actual", "[]"))
            outputs = json.loads(point.get("output", "[]"))
        except (TypeError, json.JSONDecodeError):
            continue
        output_shapes = {tuple(x[0]) for x in outputs if isinstance(x, list) and len(x) >= 2
                         and isinstance(x[0], list) and len(x[0]) == 2}
        tensors = []
        for item in actual:
            if isinstance(item, list) and len(item) >= 2 and isinstance(item[0], list) \
                    and len(item[0]) == 2 and isinstance(item[1], str):
                tensors.append((int(item[0][0]), int(item[0][1]), normalize_dtype(item[1])))
        for occurrence, kernel in enumerate(point.get("kernel", "").split(" + ")):
            parts = kernel.upper().split("_")
            if len(parts) < 10 or parts[0] != "MATMULV3" or parts[5] not in ("BF16", "FP16", "FP32"):
                continue
            layout = "NZ" if "NZ" in parts[1:5] else "NN" if "NN" in parts[1:5] else "ND"
            dtype = parts[5]
            for m, k, adtype in tensors:
                if adtype != dtype:
                    continue
                for b0, b1, bdtype in tensors:
                    if bdtype != dtype or (m, k) == (b0, b1):
                        continue
                    for n in (b0, b1):
                        if k != b1 or (m, n) not in output_shapes:
                            continue
                        local_id = shapes.get((m, k, n, dtype, layout))
                        if local_id:
                            identity = (point["id"], occurrence, kernel)
                            found[local_id][identity] = (point["id"], occurrence, kernel,
                                                         m, k, n, dtype, layout, group, point)
    return point_count, found


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--repository", type=Path, required=True)
    parser.add_argument("--shapes", type=Path, required=True)
    parser.add_argument("--operator-csv", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    shapes = load_shapes(args.shapes)
    source_points, found = collect(shapes, args.repository)
    measured = {}
    with args.operator_csv.open(encoding="utf-8-sig", newline="") as stream:
        for row in csv.DictReader(stream):
            measured[row["id"]] = row
    mappings = []
    exact = ambiguous = measured_count = 0
    for local_id, values in sorted(found.items()):
        values = sorted(values.values(), key=lambda x: (x[0], x[1], x[2]))
        status = "exact" if len(values) == 1 else "ambiguous"
        exact += status == "exact"
        ambiguous += status == "ambiguous"
        for record_id, occurrence, kernel, m, k, n, dtype, layout, group, point in values:
            row = measured.get(local_id)
            operator = None
            if row and row.get("candidate_us"):
                operator = {"native_us": float(row["native_us"]), "current_us": float(row["candidate_us"]),
                            "gain_pct": float(row["gain_pct"]), "measurement": row.get("measurement", "local_l2")}
                measured_count += 1
            mappings.append({"local_shape_id": local_id, "source_record_id": record_id,
                             "source_rule": group.get("rule"), "source_scene": group.get("scene"),
                             "source_phase": group.get("phase"), "source_point_us": point.get("us"),
                             "operator_occurrence": occurrence, "kernel": kernel,
                             "shape": {"M": m, "K": k, "N": n, "dtype": dtype, "layout": layout},
                             "mapping_status": status, "operator": operator,
                             "attribution": "operator_segment_not_attributed_to_end_to_end_us"})
    shape_status = []
    scene_index = defaultdict(lambda: {"phases": set(), "records": set(), "shapes": set()})
    for local_id in sorted(shapes.values()):
        candidates_for_shape = sorted(found.get(local_id, {}).values(), key=lambda x: (x[0], x[1], x[2]))
        status = "exact" if len(candidates_for_shape) == 1 else "ambiguous" if candidates_for_shape else "unmapped"
        shape_status.append({"local_shape_id": local_id, "status": status,
                             "candidate_count": len(candidates_for_shape),
                             "source_record_ids": sorted({x[0] for x in candidates_for_shape})})
        for candidate in candidates_for_shape:
            scene = candidate[8].get("scene") or ""
            scene_index[scene]["phases"].add(candidate[8].get("phase") or "")
            scene_index[scene]["records"].add(candidate[0])
            scene_index[scene]["shapes"].add(local_id)
    scene_summary = [{"scene": scene, "phases": sorted(value["phases"]),
                      "records": len(value["records"]), "local_shapes": len(value["shapes"])}
                     for scene, value in sorted(scene_index.items())]
    rounds = [
        {"round": 1, "version": "01.06", "decision": "retained", "mechanism": "B panel L2 bypass", "layer": "host_tiling"},
        {"round": 2, "version": "02.*", "decision": "rejected", "mechanism": "tail-wave cost guards", "layer": "host_tiling"},
        {"round": 3, "version": "03.*", "decision": "rejected", "mechanism": "K panel depth", "layer": "host_tiling"},
        {"round": 4, "version": "04.*", "decision": "rejected", "mechanism": "ASW window", "layer": "host_tiling"},
        {"round": 5, "version": "05.*", "decision": "rejected", "mechanism": "full M and L0C guard", "layer": "host_tiling"},
        {"round": 6, "version": "06.06", "decision": "retained", "mechanism": "joint balance and multi-wave writeback", "layer": "host_tiling_and_kernel"},
        {"round": 7, "version": "07.*", "decision": "rejected", "mechanism": "K startup and lookahead", "layer": "pipeline"},
        {"round": 8, "version": "08.03", "decision": "retained", "mechanism": "NZ single-M B-first", "layer": "kernel_pipeline"},
        {"round": 9, "version": "09.*", "decision": "rejected", "mechanism": "L0C split writeback", "layer": "kernel_pipeline"},
        {"round": 10, "version": "10.01", "decision": "retained", "mechanism": "tail-stream B cache bypass", "layer": "host_tiling"},
        {"round": 11, "version": "11.*", "decision": "rejected", "mechanism": "FP32 loop and BF16 lookahead", "layer": "instruction_pipeline"},
        {"round": 12, "version": "12.*", "decision": "in_progress", "mechanism": "tail-share and cross-N A retention", "layer": "pipeline_and_kernel"},
    ]
    data = {"schema_version": 1,
            "source": {"repository": "https://github.com/yanhao5023/VisualOperatorBench", "branch": "main",
                       "commit": "33155c75b740e27772ae49a03d2f5b3ac3c6b544",
                       "record_id_format": "A5:<rule>:<point_index>"},
            "local": {"snapshot": "tasks/a5-linear-78703/shapes.csv",
                      "mapping_key": "M,K,N,dtype,layout + occurrence identity"},
            "semantics": {"source_us": "end_to_end_scenario_time",
                          "operator_us": "isolated_matmul_segment_time",
                          "source_us_not_used_for_operator_timing": True},
            "stats": {"source_points": source_points, "local_shapes": len(shapes),
                      "mapped_local_shapes": len(found), "exact": exact, "ambiguous": ambiguous,
                      "operator_measured": measured_count, "unmapped": len(shapes)-len(found)},
            "optimization_rounds": rounds, "linear_scene_summary": scene_summary,
            "shape_status": shape_status, "mappings": mappings}
    args.output.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(data["stats"], ensure_ascii=False))


if __name__ == "__main__":
    main()
