import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resultHash } from '../scripts/bench-hash.mjs';
import { compilerCases } from '../scripts/bench-sources.mjs';
import { operationCases } from '../scripts/bench-operations.mjs';
import { interfaceCases } from '../scripts/bench-interfaces.mjs';
import { COMPILERS } from '../src/presets.js';
import { resolveReferences } from '../src/resolve.js';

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
  // Exercise the indexed listing's threshold and the original 17–45 second rebuilds (P-196).
  // The case names its own counts; --runs and --warmup on the command line still win.
  const budget = 60;
  const times = new Set([57, 58, 59, 60, 61, budget - 1, budget, budget + 1, 17000, 20000, 21000, 45000]);
  const cases = Array.from(times, ms => [ms, [], 3, 1]);
  cases.push([21000, ['--runs', '2', '--warmup', '0'], 2, 0]);
  for (const [ms, counts, runs, warmup] of cases) {
    const reportFile = path.join(dir, `report-${ms}-${runs}.json`);
    const { stdout } = await promisify(execFile)(process.execPath, ['--import', pathToFileURL(preload).href, bench, '--budgets', '--rounds', '3', '--only', 'presets/cold', ...counts, '--json', reportFile], {
      env: { ...process.env, PRESET_BENCH_TEST_MS: String(ms), GITHUB_ACTIONS: 'true', GITHUB_STEP_SUMMARY: '' }
    });
    const report = JSON.parse(await readFile(reportFile, 'utf8')), result = report.cases['presets/cold'].B;
    assert.equal(report.budgetProfile, 'development');
    assert.equal(report.runs, counts.length ? runs : 15);
    assert.equal(report.warmup, counts.length ? warmup : 3);
    assert.equal(report.cases['presets/cold'].runs, runs);
    assert.equal(report.cases['presets/cold'].warmup, warmup);
    assert.equal(result.runsMs[0].length, runs);
    assert.equal(result.medianMs, ms);
    assert.deepEqual(result.roundPeakRssMB, [80, 140, 90]);
    assert.equal(result.peakRssMB, 90);
    assert.equal(result.budgetMs, budget);
    assert.equal(result.withinBudget, ms <= budget);
    if (ms > budget) assert.match(stdout, new RegExp(`::warning title=Speed budget of presets/cold::.*\\(median of ${runs} runs\\), over its ${budget} ms budget`));
    else assert.doesNotMatch(stdout, /::warning title=Speed budget of presets\/cold::/);
  }
});

test('the hosted advisory and development advisory measure the same workloads', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'pixelbolt-budget-profiles-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const invoke = (...args) => promisify(execFile)(process.execPath, [bench, ...args]);
  const budgets = async flag => {
    const { stdout } = await invoke('--list', flag);
    const rows = new Map();
    for (const line of stdout.split(/\r?\n/)) {
      const match = /^(\S+)\s+.*; budget ([\d.]+) ms$/.exec(line);
      if (match) rows.set(match[1], Number(match[2]));
    }
    return rows;
  };
  const local = await budgets('--budgets'), hosted = await budgets('--ci-budgets');
  assert.deepEqual([...local.keys()], [...hosted.keys()]);
  assert.notEqual(local.get('compile/shipped-serial'), hosted.get('compile/shipped-serial'));

  const id = 'reach/arm', out = path.join(dir, 'hosted.json');
  await invoke('--ci-budgets', '--only', id, '--runs', '2', '--warmup', '0', '--json', out);
  const report = JSON.parse(await readFile(out, 'utf8'));
  assert.equal(report.budgetProfile, 'github-ubuntu-node24');
  assert.deepEqual(Object.keys(report.cases), [id]);
  assert.equal(report.cases[id].B.budgetMs, hosted.get(id));
  assert.equal(report.cases[id].runs, 2);
  assert.equal(report.cases[id].warmup, 0);
});

test('a raised boundary reports the exact previous refusal and requires an admitted candidate', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'pixelbolt-bench-limit-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const src = path.join(root, 'src'), file = path.join(src, 'fx.js');
  await mkdir(src);
  await writeFile(path.join(src, 'core.js'), 'export {};');
  await writeFile(path.join(root, 'package.json'), '{"type":"module"}');
  const id = 'fx/work-84000', options = ['--only', id, '--runs', '1', '--warmup', '0', '--rounds', '1'];
  const invoke = (...args) => promisify(execFile)(process.execPath, [bench, ...options, ...args]);
  const previous = { name: 'PixelError', path: 'fx.effects.glow', message: "fx.effects.glow: the effect simulates all 200 of its frames, kept or not, and needs about 84,000 drawing operations (420 a frame) of the 80,000 a compile may simulate: lower burst, rate or trail, or the effect's frames (190 fit)" };
  const moduleFor = error => `class PixelError extends Error {}
export function compileEffects() { throw Object.assign(new PixelError(), ${JSON.stringify(error)}); }`;
  await writeFile(file, moduleFor(previous));
  const reportFile = path.join(root, 'result.json');
  await invoke('--compare', root, '--json', reportFile);
  const report = JSON.parse(await readFile(reportFile, 'utf8')), row = report.cases[id];
  assert.equal(row.verdict, 'newly admitted');
  assert.deepEqual(row.A.refusal, previous);
  assert.match(row.A.hash, /^[a-f0-9]{64}$/);
  assert.equal(row.B.frames, 200);
  assert.ok(row.B.peakRssMB > 0 && row.B.medianMs >= 0);
  assert.equal(row.B.refusal, undefined);
  assert.equal(report.areas.fx, undefined);
  await assert.rejects(invoke('--root', root), error => error.code === 1 && error.stdout.includes(previous.message));
  await writeFile(file, moduleFor({ ...previous, message: previous.message + ' changed' }));
  await assert.rejects(invoke('--compare', root), error => error.code === 1 && error.stdout.includes(previous.message + ' changed'));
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

test('a comparison worker compiles prepared inputs with only the measured checkout available', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'pixelbolt-fixture-worker-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const scripts = path.join(dir, 'scripts'), inputs = path.join(dir, 'inputs');
  await Promise.all([mkdir(scripts), mkdir(path.join(dir, 'examples')), mkdir(path.join(inputs, 'sources'), { recursive: true })]);
  const modules = ['bench', 'bench-hash', 'bench-interfaces', 'bench-operations', 'bench-sources', 'bench-work'];
  await Promise.all(modules.map(name => copyFile(path.join(path.dirname(bench), name + '.mjs'), path.join(scripts, name + '.mjs'))));
  // There is no renderer or resolver beside this copy of the driver. Only the measured checkout can supply them.
  const root = path.resolve(path.dirname(bench), '..'), source = 'coin-sparkle.fx.json';
  const { document } = await resolveReferences(JSON.parse(await readFile(path.join(root, 'examples', source), 'utf8')), { baseDir: path.join(root, 'examples') });
  await writeFile(path.join(inputs, 'sources', source), JSON.stringify(document));
  const args = ['--child', 'fx/size-shipped', '--root', root, '--inputs', inputs, '--runs', '1', '--warmup', '0'];
  const run = async driver => JSON.parse((await promisify(execFile)(process.execPath, [driver, ...args])).stdout);
  const isolated = await run(path.join(scripts, 'bench.mjs')), ordinary = await run(bench);
  assert.equal(isolated.hash, ordinary.hash);
  assert.ok(isolated.frames > 0 && isolated.ms.length === 1);
});
