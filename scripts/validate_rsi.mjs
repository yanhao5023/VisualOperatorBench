#!/usr/bin/env node
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';

const args = process.argv.slice(2);
let filePath = 'data/rsi.json';
let updateVersion = false;
let checkIds = false;

for (let i = 0; i < args.length; i++) {
  if (args[i] === '--update-version') updateVersion = true;
  else if (args[i] === '--check-ids') checkIds = true;
  else if (args[i] === '-h' || args[i] === '--help') {
    console.log('Usage: node scripts/validate_rsi.mjs [data/rsi.json] [--update-version] [--check-ids]');
    process.exit(0);
  } else {
    filePath = args[i];
  }
}

function fail(msg) {
  console.error('ERROR:', msg);
  process.exit(1);
}

if (!fs.existsSync(filePath)) fail(`File not found: ${filePath}`);
const raw = fs.readFileSync(filePath, 'utf8');
let data;
try {
  data = JSON.parse(raw);
} catch (err) {
  fail(`Invalid JSON: ${err.message}`);
}

if (!data || typeof data !== 'object' || Array.isArray(data)) {
  fail('Top-level JSON value must be an object.');
}
if (!['real', 'demo'].includes(data.mode)) {
  fail(`"mode" must be "real" or "demo", got: ${JSON.stringify(data.mode)}`);
}
if (!Array.isArray(data.errors) || data.errors.some((e) => typeof e !== 'string')) {
  fail('"errors" must be an array of strings (use [] when empty).');
}
if (!Array.isArray(data.rounds)) {
  fail('"rounds" must be an array.');
}
if (!updateVersion && (typeof data.version !== 'string' || !data.version.trim())) {
  fail('"version" must be a non-empty string (or pass --update-version to compute it).');
}

const seen = new Set();
const allRecordIds = new Set();
const runSummary = new Map();
const warnings = [];
let validPoints = 0;
let statusPoints = 0;

for (let idx = 0; idx < data.rounds.length; idx++) {
  const entry = data.rounds[idx];
  if (!Array.isArray(entry) || entry.length !== 3) {
    fail(`rounds[${idx}] must be a 3-element array: [run_id, round_number, points].`);
  }
  const [runId, roundNo, points] = entry;
  if (typeof runId !== 'string' || !runId.trim()) {
    fail(`rounds[${idx}][0] (run_id) must be a non-empty string.`);
  }
  if (!Number.isInteger(roundNo) || roundNo < 1) {
    fail(`rounds[${idx}][1] (round_number) must be a positive integer >= 1, got: ${JSON.stringify(roundNo)}`);
  }
  if (!points || typeof points !== 'object' || Array.isArray(points)) {
    fail(`rounds[${idx}][2] (points) must be an object mapping record_id -> elapsed_us.`);
  }

  let entryValid = 0;
  for (const [cid, val] of Object.entries(points)) {
    if (!cid || typeof cid !== 'string') {
      fail(`rounds[${idx}] contains an empty record_id.`);
    }
    const key = `${runId}\0${roundNo}\0${cid}`;
    if (seen.has(key)) {
      fail(`Duplicate (run_id, round, record_id): (${runId}, ${roundNo}, ${cid}).`);
    }
    seen.add(key);
    allRecordIds.add(cid);

    if (!/^(?:T\d+-.+|\d+:\d+)$/.test(cid)) {
      warnings.push(`Unusual record_id format: "${cid}" (expected "T<rule>-<case>" for A5 or "<curve_id>:<index>" for historical curves).`);
    }

    if (typeof val === 'number') {
      if (!Number.isFinite(val) || val <= 0) {
        fail(`rounds[${idx}] point "${cid}" must be a finite number > 0 (microseconds), got: ${val}`);
      }
      validPoints++;
      entryValid++;
    } else if (val === 'pending' || val === 'failed' || val === null) {
      statusPoints++;
    } else {
      fail(`rounds[${idx}] point "${cid}" has invalid value ${JSON.stringify(val)} (expected number > 0, "pending", "failed", or null).`);
    }
  }

  if (entryValid === 0) {
    warnings.push(`rounds[${idx}] (${runId}, round ${roundNo}) has 0 positive measurements.`);
  }
  if (!runSummary.has(runId)) runSummary.set(runId, new Set());
  runSummary.get(runId).add(roundNo);
}

if (data.mode === 'real' && validPoints === 0) {
  fail('mode is "real" but no positive measurements were found across rounds.');
}

if (checkIds) {
  const repoRoot = path.resolve(path.dirname(filePath), '..');
  const knownIds = new Set();
  const a5Dir = path.join(repoRoot, 'data', 'a5');
  if (fs.existsSync(a5Dir)) {
    for (const name of fs.readdirSync(a5Dir)) {
      if (!/^T\d+\.txt$/.test(name)) continue;
      const seriesList = JSON.parse(fs.readFileSync(path.join(a5Dir, name), 'utf8'));
      for (const series of Array.isArray(seriesList) ? seriesList : []) {
        for (const pt of series.points || []) {
          if (pt && typeof pt.id === 'string') knownIds.add(pt.id);
        }
      }
    }
  }
  const curvesPath = path.join(repoRoot, 'data', 'curves.js');
  if (fs.existsSync(curvesPath)) {
    const curvesCode = fs.readFileSync(curvesPath, 'utf8');
    const match = curvesCode.match(/OP_CURVES_DATA\s*=\s*(\[[\s\S]*\])\s*;?\s*$/);
    if (match) {
      const curves = JSON.parse(match[1]);
      for (const c of curves) {
        (c.points || []).forEach((p, idx) => {
          knownIds.add(`${c.curve_id}:${p.rawIndex ?? idx}`);
        });
      }
    }
  }
  if (knownIds.size === 0) {
    warnings.push('--check-ids skipped: full data/a5/ and data/curves.js are not checked out locally.');
  } else {
    const unknown = [...allRecordIds].filter((id) => !knownIds.has(id));
    if (unknown.length > 0) {
      fail(`Found ${unknown.length} unknown record_id(s) not present in site data, e.g.: ${unknown.slice(0, 10).join(', ')}`);
    }
    console.log(`ID cross-check OK: all ${allRecordIds.size} record_id(s) exist in site dataset.`);
  }
}

function stableJson(v) {
  if (Array.isArray(v)) return '[' + v.map(stableJson).join(', ') + ']';
  if (v && typeof v === 'object') {
    return '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ': ' + stableJson(v[k])).join(', ') + '}';
  }
  return JSON.stringify(v);
}

const bodyWithoutVersion = { ...data };
delete bodyWithoutVersion.version;
const computedVersion = crypto.createHash('sha256').update(stableJson(bodyWithoutVersion), 'utf8').digest('hex').slice(0, 20);

if (updateVersion) {
  data.version = computedVersion;
  fs.writeFileSync(filePath, JSON.stringify(data), 'utf8');
  console.log(`Updated version -> ${computedVersion} and saved ${filePath}`);
} else if (data.version !== computedVersion) {
  warnings.push(`version is "${data.version}" (recomputed hash would be "${computedVersion}"). Run with --update-version after edits so clients recognize the new snapshot.`);
}

for (const w of warnings.slice(0, 10)) {
  console.warn('WARN:', w);
}
if (warnings.length > 10) {
  console.warn(`WARN: ...and ${warnings.length - 10} more warning(s).`);
}

console.log(`OK: mode=${data.mode}, entries=${data.rounds.length}, valid_points=${validPoints}, status_points=${statusPoints}, version=${data.version}`);
for (const [runId, rounds] of runSummary.entries()) {
  console.log(`  run=${runId}: rounds=[${[...rounds].sort((a, b) => a - b).join(', ')}]`);
}
