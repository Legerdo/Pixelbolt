// Original matched pairs. Geometry lives in the pixels, independent of operation names and frame labels.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import path from 'node:path';
import { createToolRunner } from '../src/mcp.js';
import { renderProject } from '../src/core.js';
import { idsOf } from '../src/craft.js';
import { pixelFaults } from '../src/pixel-faults.js';

function picture(rows, palette = { a: '#162337', b: '#d38630' }, ramps) {
  return {
    version: 1, name: 'sample', width: rows[0].length, height: rows.length, palette,
    ...(ramps && { ramps }), frames: [{ name: 'a', ops: [{ op: 'grid', rows }] }]
  };
}

function findings(recipe) {
  const project = renderProject(recipe), ids = idsOf(project.frames[0].data);
  const before = ids.slice();
  const result = pixelFaults(ids, project.width, project.height, project);
  assert.deepEqual(ids, before);
  return result;
}

const cells = ['aa..aa..aa..', 'aa..aa..aa..', '............', '............'];
const slope = ['aa.....', '..aaa..', '.....aa'];
const shade = { a: '#202848', b: '#385068', c: '#507888', d: '#68a0a8' };
const haze = { a: '#56819b28', b: '#56819b38', c: '#56819b48', d: '#56819b58', e: '#56819b68' };
const weave = ['abababab', 'babababa', 'abababab', 'babababa', 'abababab', 'babababa'];
const pairs = [
  ['off-grid', [5, 4],
    picture([...cells, '....aa......', '....aa......']),
    picture([...cells, '.....aa.....', '.....aa.....'])],
  ['mixed-size', [4, 4],
    picture([...cells, '....aa......', '....aa......']),
    picture([...cells, '....a.......', '............'])],
  ['uneven-steps', [2, 0],
    picture(slope),
    picture(['aaa....', '...a...', '....aaa'])],
  ['line-weight', [3, 2],
    picture(['.......', 'aaaaaaa', '.......']),
    picture(['.......', 'aaaaaaa', '...aa..'])],
  ['soft-ramp', [0, 0],
    picture(['aacce'], haze),
    picture(['abcde'], haze)],
  ['flat-ramp', [0, 0],
    picture(['abcd'], { ...shade, c: '#557c78' }, [['a', 'b', 'c', 'd']]),
    picture(['abcd'], shade, [['a', 'b', 'c', 'd']])],
  ['dither', [4, 2],
    picture(weave),
    picture([...weave.slice(0, 2), 'ababbbab', ...weave.slice(3)])]
];

for (const [code, [x, y], clean, damaged] of pairs) {
  test(`${code} distinguishes a faulty recipe from its clean counterpart`, () => {
    assert.deepEqual(findings(clean), []);
    const result = findings(damaged);
    assert.deepEqual(result.map(finding => finding.code), [code]);
    assert.ok(result[0].count > 0);
    assert.deepEqual(result[0].coordinates[0], { x, y });
  });
}

test('line weight includes an extra elbow and step spacing includes a later long run', () => {
  assert.deepEqual(findings(picture(['aaa....', '..aaa..', '.....aa'])).map(f => f.code), ['line-weight']);
  assert.deepEqual(findings(picture(['a......', '.aa....', '...a...', '....aaa'])).map(f => f.code), ['uneven-steps']);
});

test('phase seams and enlarged checker cells differ from a one-phase checker', () => {
  const seam = weave.map(row => row.slice(0, 4) + [...row.slice(4)].reverse().join(''));
  const enlarged = weave.flatMap(row => Array(2).fill([...row].map(c => c + c).join('')));
  for (const rows of [seam, enlarged]) {
    const [finding] = findings(picture(rows));
    assert.equal(finding.code, 'dither');
    assert.deepEqual(finding.coordinates[0], { x: rows === seam ? 4 : 0, y: 0 });
  }
});

test('soft RGB gradients and close declared shades are measured separately', () => {
  const colors = { a: '#203040', b: '#2c3c4c', c: '#384858', d: '#445464', e: '#506070' };
  assert.deepEqual(findings(picture(['abcde'], colors)).map(f => f.code), ['soft-ramp']);
  assert.deepEqual(findings(picture(['abc'], { ...colors, b: '#223141' }, [['a', 'b', 'c']])).map(f => f.code), ['flat-ramp']);
});

test('a dither panel is measured in frame coordinates inside a larger picture', () => {
  const surround = rows => picture(['............', ...rows.map(row => '..' + row + '..'), '............']);
  assert.deepEqual(findings(surround(weave)), []);
  const result = findings(surround([...weave.slice(0, 2), 'ababbbab', ...weave.slice(3)]));
  assert.deepEqual(result.map(f => f.code), ['dither']);
  assert.deepEqual(result[0].coordinates[0], { x: 6, y: 3 });
});

test('a deliberate hue turn and three alpha bands stay quiet', () => {
  assert.deepEqual(findings(picture(['aaaccccee'], haze)), []);
  const palette = { a: '#502c5c', b: '#964052', c: '#cf563e', d: '#fc9a5b', e: '#fddf83' };
  assert.deepEqual(findings(picture(['abcde'], palette, [['a', 'b', 'c', 'd', 'e']])), []);
});

const cliPath = fileURLToPath(new URL('../bin/pixelbolt.js', import.meta.url));
function cli(recipe, ...args) {
  const run = spawnSync(process.execPath, [cliPath, ...args], { input: JSON.stringify(recipe), encoding: 'utf8', windowsHide: true });
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(run.stdout);
}

test('both inspection calls name all seven faults in native coordinates and render checks carry only grid findings', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'pixelbolt-faults-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const run = createToolRunner({ directory: dir, root: dir, version: '0.0.0' });
  async function call(tool, args) {
    const result = await run(tool, args);
    assert.ok(!result.isError, result.content[0].text);
    return JSON.parse(result.content[0].text);
  }
  for (const [code, [x, y], clean, project] of pairs) {
    const inspected = cli(project, 'inspect', '-', '--diagnostics');
    const viaTool = await call('pixel_inspect', { project, diagnostics: true });
    assert.deepEqual(viaTool.diagnostics, inspected.diagnostics);
    const reported = inspected.diagnostics.findings.filter(f => f.code === code);
    assert.equal(reported.length, 1, code);
    assert.ok(reported[0].count >= 1);
    assert.deepEqual([reported[0].frame, reported[0].x, reported[0].y], ['a', x, y]);
    assert.equal((await call('pixel_inspect', { project })).diagnostics, undefined);
    const control = await call('pixel_inspect', { project: clean, diagnostics: true });
    assert.ok(!control.diagnostics.findings.some(f => pairs.some(([kind]) => f.code === kind)));
    const rendered = cli(project, 'render', '-', '--out', path.join(dir, code));
    const saved = await call('pixel_render', { project, expect: { width: project.width } });
    assert.equal(saved.check.ok, true);
    const expected = code === 'off-grid' || code === 'mixed-size' ? reported : undefined;
    assert.deepEqual(rendered.check.findings, expected);
    assert.deepEqual(saved.check.findings, expected);
  }
});

test('a diagnostic summary counts omitted and duplicate frames and locates the worst one', () => {
  const recipe = picture(['.......', 'aaaaaaa', '.......']);
  recipe.frames = Array.from({ length: 10 }, (_, i) => ({
    name: 'hold-' + i,
    ops: [{ op: 'grid', rows: ['.......', 'aaaaaaa', i === 8 ? '..aa...' : '....a..'] }]
  }));
  const read = (...extra) => cli(recipe, 'inspect', '-', '--frames', 'hold-0', '--diagnostics', ...extra).diagnostics;
  const brief = read(), full = read('--full');
  assert.deepEqual(brief.findings.filter(f => f.code === 'line-weight'), [
    { code: 'line-weight', count: 11, frame: 'hold-8', x: 2, y: 2 }
  ]);
  assert.equal(full.findings.filter(f => f.code === 'line-weight').length, 10);
  assert.equal(full.findings.filter(f => f.code === 'duplicate').length, 8);
});
