#!/usr/bin/env python3
"""Validate (and optionally update version hash for) data/rsi.json."""
import argparse
import hashlib
import json
import math
import re
import sys
from pathlib import Path

RECORD_ID_RE = re.compile(r"^(?:T\d+-.+|\d+:\d+)$")


def fail(msg: str) -> None:
    print(f"ERROR: {msg}", file=sys.stderr)
    sys.exit(1)


def load_known_ids(repo_root: Path) -> set[str]:
    known: set[str] = set()
    a5_dir = repo_root / "data" / "a5"
    if a5_dir.is_dir():
        for p in a5_dir.glob("T*.txt"):
            if not re.fullmatch(r"T\d+\.txt", p.name):
                continue
            series_list = json.loads(p.read_text(encoding="utf-8"))
            if isinstance(series_list, list):
                for series in series_list:
                    if not isinstance(series, dict):
                        continue
                    for pt in series.get("points", []):
                        if isinstance(pt, dict) and isinstance(pt.get("id"), str):
                            known.add(pt["id"])
    curves_path = repo_root / "data" / "curves.js"
    if curves_path.is_file():
        text = curves_path.read_text(encoding="utf-8")
        m = re.search(r"OP_CURVES_DATA\s*=\s*(\[.*\])\s*;?\s*$", text, re.S)
        if m:
            for c in json.loads(m.group(1)):
                cid = c.get("curve_id")
                for idx, pt in enumerate(c.get("points", [])):
                    raw_idx = pt.get("rawIndex", idx) if isinstance(pt, dict) else idx
                    known.add(f"{cid}:{raw_idx}")
    return known


def main() -> None:
    parser = argparse.ArgumentParser(description="Validate data/rsi.json for VisualOperatorBench static site.")
    parser.add_argument("file", nargs="?", default="data/rsi.json", help="Path to rsi.json (default: data/rsi.json)")
    parser.add_argument("--update-version", action="store_true", help="Recompute version hash and rewrite file")
    parser.add_argument("--check-ids", action="store_true", help="Cross-check record_id against local data/a5 and data/curves.js")
    args = parser.parse_args()

    path = Path(args.file)
    if not path.is_file():
        fail(f"File not found: {path}")

    try:
        data = json.loads(
            path.read_text(encoding="utf-8"),
            parse_constant=lambda c: (_ for _ in ()).throw(ValueError(f"Non-standard JSON constant: {c}")),
        )
    except Exception as exc:
        fail(f"Invalid JSON: {exc}")

    if not isinstance(data, dict):
        fail("Top-level JSON value must be an object.")
    if data.get("mode") not in ("real", "demo"):
        fail(f'"mode" must be "real" or "demo", got: {data.get("mode")!r}')
    if not isinstance(data.get("errors"), list) or any(not isinstance(e, str) for e in data["errors"]):
        fail('"errors" must be an array of strings (use [] when empty).')
    if not isinstance(data.get("rounds"), list):
        fail('"rounds" must be an array.')
    if not args.update_version and (not isinstance(data.get("version"), str) or not data["version"].strip()):
        fail('"version" must be a non-empty string (or pass --update-version to compute it).')

    seen: set[tuple[str, int, str]] = set()
    all_record_ids: set[str] = set()
    run_summary: dict[str, set[int]] = {}
    warnings: list[str] = []
    valid_points = 0
    status_points = 0

    for idx, entry in enumerate(data["rounds"]):
        if not isinstance(entry, list) or len(entry) != 3:
            fail(f"rounds[{idx}] must be a 3-element array: [run_id, round_number, points].")
        run_id, round_no, points = entry
        if not isinstance(run_id, str) or not run_id.strip():
            fail(f"rounds[{idx}][0] (run_id) must be a non-empty string.")
        if isinstance(round_no, bool) or not isinstance(round_no, int) or round_no < 1:
            fail(f"rounds[{idx}][1] (round_number) must be a positive integer >= 1, got: {round_no!r}")
        if not isinstance(points, dict):
            fail(f"rounds[{idx}][2] (points) must be an object mapping record_id -> elapsed_us.")

        entry_valid = 0
        for cid, val in points.items():
            if not isinstance(cid, str) or not cid:
                fail(f"rounds[{idx}] contains an empty record_id.")
            key = (run_id, round_no, cid)
            if key in seen:
                fail(f"Duplicate (run_id, round, record_id): {key}")
            seen.add(key)
            all_record_ids.add(cid)

            if not RECORD_ID_RE.match(cid):
                warnings.append(
                    f'Unusual record_id format: "{cid}" (expected "T<rule>-<case>" for A5 or "<curve_id>:<index>" for historical curves).'
                )

            if isinstance(val, (int, float)) and not isinstance(val, bool):
                if not math.isfinite(val) or val <= 0:
                    fail(f'rounds[{idx}] point "{cid}" must be a finite number > 0 (microseconds), got: {val!r}')
                valid_points += 1
                entry_valid += 1
            elif val in ("pending", "failed", None):
                status_points += 1
            else:
                fail(f'rounds[{idx}] point "{cid}" has invalid value {val!r} (expected number > 0, "pending", "failed", or null).')

        if entry_valid == 0:
            warnings.append(f"rounds[{idx}] ({run_id}, round {round_no}) has 0 positive measurements.")
        run_summary.setdefault(run_id, set()).add(round_no)

    if data["mode"] == "real" and valid_points == 0:
        fail('mode is "real" but no positive measurements were found across rounds.')

    if args.check_ids:
        repo_root = path.resolve().parent.parent
        known = load_known_ids(repo_root)
        if not known:
            warnings.append("--check-ids skipped: full data/a5/ and data/curves.js are not checked out locally.")
        else:
            unknown = sorted(all_record_ids - known)
            if unknown:
                fail(f"Found {len(unknown)} unknown record_id(s) not present in site data, e.g.: {', '.join(unknown[:10])}")
            print(f"ID cross-check OK: all {len(all_record_ids)} record_id(s) exist in site dataset.")

    body = {k: v for k, v in data.items() if k != "version"}
    computed = hashlib.sha256(json.dumps(body, sort_keys=True, ensure_ascii=False).encode("utf-8")).hexdigest()[:20]

    if args.update_version:
        data["version"] = computed
        path.write_text(
            json.dumps(data, ensure_ascii=False, allow_nan=False, separators=(",", ":")),
            encoding="utf-8",
        )
        print(f"Updated version -> {computed} and saved {path}")
    elif data["version"] != computed:
        warnings.append(
            f'version is "{data["version"]}" (recomputed hash would be "{computed}"). '
            "Run with --update-version after edits so clients recognize the new snapshot."
        )

    for w in warnings[:10]:
        print(f"WARN: {w}", file=sys.stderr)
    if len(warnings) > 10:
        print(f"WARN: ...and {len(warnings) - 10} more warning(s).", file=sys.stderr)

    print(
        f"OK: mode={data['mode']}, entries={len(data['rounds'])}, "
        f"valid_points={valid_points}, status_points={status_points}, version={data['version']}"
    )
    for run_id, rounds in run_summary.items():
        print(f"  run={run_id}: rounds={sorted(rounds)}")


if __name__ == "__main__":
    main()
