import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resultHash } from '../scripts/bench-hash.mjs';
import { compilerCases } from '../scripts/bench-sources.mjs';
import { operationCases } from '../scripts/bench-operations.mjs';
import { interfaceCases } from '../scripts/bench-interfaces.mjs';
import { COMPILERS } from '../src/presets.js';

const bench = fileURLToPath(new URL('../scripts/bench.mjs', import.meta.url));

test('presets/cold allows all budgeted repetitions to finish and reports slow runs without failing', async t => {
  const base = path.resolve(os.tmpdir()), dir = await mkdtemp(path.join(base, 'pixelbolt-bench-test-'));
  t.after(async () => { assert.ok(dir.startsWith(base + path.sep)); await rm(dir, { recursive: true, force: true }); });
  // Observe the actual scheduler without waiting minutes. The fake child fails if its allotted timeout could not
  // fit its work; times on either side of the budget exercise both advisory outcomes with no elapsed-time checks.
  const preload = path.join(dir, 'observe-spawns.mjs');
  await writeFile(preload, `import cp from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
const peaks = [80, 140, 90];
let round = 0;
cp.spawnSync = (command, args, options) => {
  const value = name => args[args.indexOf(name) + 1];
  const id = value('--child'), root = value('--root');
  if (id === 'baseline') return { status: 0, stdout: JSON.stringify({ id, root, peakRssMB: 1 }) };
  const runs = Number(value('--runs')), warmup = Number(value('--warmup')), ms = Number(process.env.PRESET_BENCH_TEST_MS);
  if (options.timeout <= ms * (runs + warmup)) return { error: new Error('timeout would kill a completed budgeted run') };
  return { status: 0, stdout: JSON.stringify({ id, root, frames: 61, hash: 'identical-listing', ms: Array(runs).fill(ms), peakRssMB: peaks[round++] }) };
};
syncBuiltinESMExports();`);
  // 45 s: CI's runners list at 30 to 40 s, and at fifteen runs after three warm-ups 40 s filled the whole guard (P-196).
  // The case names its own counts; --runs and --warmup on the command line still win.
  for (const [ms, counts, runs, warmup] of [[17000, [], 3, 1], [20000, [], 3, 1], [21000, [], 3, 1], [45000, [], 3, 1], [21000, ['--runs', '2', '--warmup', '0'], 2, 0]]) {
    const reportFile = path.join(dir, `report-${ms}-${runs}.json`);
    const { stdout } = await promisify(execFile)(process.execPath, ['--import', pathToFileURL(preload).href, bench, '--budgets', '--rounds', '3', '--only', 'presets/cold', ...counts, '--json', reportFile], {
      env: { ...process.env, PRESET_BENCH_TEST_MS: String(ms), GITHUB_ACTIONS: 'true', GITHUB_STEP_SUMMARY: '' }
    });
    const report = JSON.parse(await readFile(reportFile, 'utf8')), result = report.cases['presets/cold'].B;
    assert.equal(report.runs, counts.length ? runs : 15);
    assert.equal(report.warmup, counts.length ? warmup : 3);
    assert.equal(report.cases['presets/cold'].runs, runs);
    assert.equal(report.cases['presets/cold'].warmup, warmup);
    assert.equal(result.runsMs[0].length, runs);
    assert.equal(result.medianMs, ms);
    assert.deepEqual(result.roundPeakRssMB, [80, 140, 90]);
    assert.equal(result.peakRssMB, 90);
    assert.equal(result.budgetMs, 20000);
    assert.equal(result.withinBudget, ms <= 20000);
    if (ms > 20000) assert.match(stdout, new RegExp(`::warning title=Speed budget of presets/cold::.*\\(median of ${runs} runs\\), over its 20000 ms budget`));
  }
});

test('MCP benchmark memory includes the stdio server and its tool process', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'pixelbolt-bench-mcp-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const reportFile = path.join(dir, 'report.json'), id = 'mcp/validate/size-shipped';
  await promisify(execFile)(process.execPath, [bench, '--only', id, '--runs', '1', '--warmup', '0', '--json', reportFile]);
  const result = JSON.parse(await readFile(reportFile, 'utf8')).cases[id].B;
  const [tree] = result.roundProcessMemory;
  const server = tree.processes.find(item => item.pid === tree.coordinator);
  const worker = tree.processes.find(item => item.ppid === tree.coordinator);
  assert.equal(tree.processes.length, 2);
  assert.ok(server.peakRssMB > 0 && worker.peakRssMB > 0);
  assert.equal(tree.lowerBoundMB, Math.max(server.peakRssMB, worker.peakRssMB));
  assert.ok(tree.sampledPeakMB > 0);
  assert.equal(tree.upperBoundMB, server.peakRssMB + worker.peakRssMB);
  assert.equal(result.peakRssMB, tree.upperBoundMB);
  assert.deepEqual(result.roundPeakRssMB, [tree.upperBoundMB]);
});

test('benchmarks fingerprint late edits, binary data, file names and frame metadata', () => {
  const pixels = Array.from({ length: 300 }, (_, x) => ({ x, y: 1, color: 'r' }));
  const make = () => ({ frames: [{ name: 'walk', duration: 40, pixels: structuredClone(pixels) }],
    files: new Map([['sprite.png', Buffer.from([0, 1, 255])]]), warnings: [] });
  const original = resultHash(make());
  assert.equal(resultHash(make()), original);
  for (const change of [
    value => { value.frames[0].pixels[299].color = 'b'; },
    value => { value.frames[0].duration++; },
    value => { value.files.get('sprite.png')[2]--; },
    value => { value.files = new Map([['sprite-2.png', value.files.get('sprite.png')]]); },
    value => { value.warnings.push('off canvas'); }
  ]) {
    const changed = make();
    change(changed);
    assert.notEqual(resultHash(changed), original);
  }
  assert.notEqual(resultHash(['ab', 'c']), resultHash(['a', 'bc']));
});

test('every registered compiler and public benchmark operation has all three sizes', () => {
  const required = [...Object.keys(COMPILERS).map(key => key === 'pixelforge-autotile' ? 'tiles' : key.slice('pixelforge-'.length)),
    'render', 'export/bundle', 'export/png', 'export/apng', 'export/gif', 'sequence', 'export/godot', 'export/tiled',
    'export/scene', 'import', 'inspect', 'patch', 'resize', 'live/fluid', 'live/powder', 'cli/validate', 'mcp/validate'];
  const cases = [...compilerCases(), ...operationCases(), ...interfaceCases()];
  const ids = new Set(cases.map(c => c.id));
  assert.equal(ids.size, cases.length);
  for (const operation of required) {
    for (const size of ['shipped', 'double', 'limit']) assert.ok(ids.has(operation + '/size-' + size), operation + ' ' + size);
  }
});
