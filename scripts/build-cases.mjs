// Inputs shared by the build matrix and interface checks. No checked-in artwork is
// required for the failure cases. Every invalid output has a valid earlier sibling.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { runCLI } from './check-cli.mjs';

export const sprite = { version: 1, name: 'sign', width: 8, height: 8, palette: { k: '#112233', h: '#aabbcc' },
  frames: ['up', 'down'].map((name, i) => ({ name, duration: 100, layers: [
    { name: 'post', ops: [{ op: 'rect', x: 2, y: 4, w: 2, h: 4, color: 'k' }] },
    { name: 'flag', ops: [{ op: 'rect', x: 2, y: i + 1, w: 4, h: 2, color: 'h' }] }
  ] })), animations: { wave: { frames: ['up', 'down'], loop: false } } };
export const scene = { version: 1, format: 'pixelforge-scene', name: 'hill', width: 24, height: 16, duration: 200,
  assets: { sign: 'sign.json' }, instances: [{ asset: 'sign', at: [6, 5], animation: 'wave' }] };
export async function buildInputs(dir) {
  await mkdir(path.join(dir, 'art'), { recursive: true });
  for (const [key, value] of Object.entries({ sign: sprite, hill: scene, colors: { palette: { k: '#445566' } } }))
    await writeFile(path.join(dir, 'art', key + '.json'), JSON.stringify(value));
  await writeFile(path.join(dir, 'art/sign.mjs'), 'export default ' + JSON.stringify(sprite));
}
const sibling = { still: 'early.png' };
const sheet = { sheet: 'images' };
const drawing = { aseprite: 'x.aseprite' };
const bad = [
  [{ ...sheet, filename: '../x.png' }, 'filename'], [{ ...sheet, filname: 'x.png' }, 'did you mean'],
  [{ ...sheet, godot: 1 }, 'godot'], [{ ...sheet, background: 12 }, 'background'],
  [{ still: 'a.png', background: null }, 'background'], [{ ...sheet, layers: [] }, 'layers'],
  [{ ...sheet, order: 1 }, 'order'], [{ ...sheet, keepColors: 'h' }, 'keepColors'],
  [{ ...sheet, omitColors: [1] }, 'omitColors'], [{ ...sheet, omitColors: ['h'], keepColors: ['h'] }, 'omitColors'],
  [{ ico: 'x.png' }, 'ico'], [{ ico: 'x.ico', sizes: [0] }, 'sizes'], [{ ico: 'x.ico', sizes: [32, 32] }, 'sizes'],
  [{ ico: 'x.ico', sizes: [{ size: 8, entri: 'art' }] }, 'did you mean'], [{ svg: 'x.png' }, 'svg'],
  [{ svg: 'x.svg', blink: 0 }, 'blink'], [{ aseprite: 'x.png' }, 'aseprite'], [{ ...drawing, swatches: [] }, 'swatches'],
  [{ ...drawing, layers: [{ name: 'tag', visibel: true }] }, 'did you mean'],
  [{ ...drawing, layers: [{ name: 'tag', visible: null }] }, 'visible'],
  [{ ...drawing, layers: [{ name: 'ref', frames: ['up'] }] }, 'frames'],
  [{ gif: 'x.gif', fps: 0 }, 'fps'], [{ gif: 'x.gif', fps: true }, 'fps'],
  [sheet, 'layerGroups', { layerGroups: { flag: 'post' } }], [sheet, 'palette', { palette: [] }],
  [sheet, 'anchor', { metadata: { anchor: [1] } }], [sheet, 'points', { metadata: { points: 1 } }],
  [sheet, 'loop', { metadata: { animations: { idle: { frames: ['up'], loop: 0 } } } }]
];

function manifest(output, extra) {
  return JSON.stringify({ entries: [{ name: 'badge', file: 'art/sign.json', outputs: [sibling, output], ...extra }] });
}
function reject(dir, detail) {
  const child = runCLI(['build'], dir);
  assert.equal(child.status, 1, child.stdout);
  assert.equal(child.stdout, '');
  const error = JSON.parse(child.stderr);
  assert.ok(JSON.stringify(error).includes(detail), child.stderr);
}
export async function buildOptionCases(dir, check) {
  for (const [output, detail, extra] of bad) await check('build ' + JSON.stringify([output, extra]), async () => {
    await writeFile(path.join(dir, 'pixelbolt.build.json'), manifest(output, extra));
    reject(dir, detail);
  });
  for (const flag of ['--init', '--force', '--check']) await check('build --adopt ' + flag, () => {
    const child = runCLI(['build', '--adopt', flag], dir);
    assert.equal(child.status, 1);
    assert.match(JSON.parse(child.stderr).error, /--adopt.*cannot be combined/);
  });
}
export async function buildFailureCases(check) {
  const cases = [
    [{ ...sheet, filename: 'bad/path.png' }, 'filename'], [{ ...sheet, background: '#zzzzzz' }, 'background'],
    [{ ...sheet, order: ['missing'] }, 'order'], [{ ...sheet, keepColors: ['oops'] }, 'keepColors'],
    [{ ...sheet, omitColors: ['oops'] }, 'omitColors'], [{ ...sheet, layers: ['oops'] }, 'layers'],
    [{ ...sheet, godot: true }, 'godot', { metadata: { animations: {} } }],
    [sheet, 'palette', { palette: { unknown: '#000' } }], [sheet, 'layerGroups', { layerGroups: { head: ['unknown'] } }],
    [sheet, 'points', { metadata: { points: { missing: { point: [1, 1] } } } }],
    [{ ico: 'a.ico', sizes: [9] }, 'sizes'], [{ ico: 'a.ico', sizes: [{ size: 8, entry: 'no' }] }, 'entry'],
    [{ svg: 'bad.svg', frame: 'oops' }, 'frame'], [{ svg: 'bad.svg', blink: ['oops'] }, 'blink'],
    [{ ...drawing, layers: [{ name: 'l', layers: ['missing'] }] }, 'layers'],
    [{ ...drawing, layers: [{ name: 'l', entry: 'missing' }] }, 'entry'],
    [{ ...drawing, swatches: ['red'] }, 'swatches'],
    [{ ...sheet, filename: 'early.png', sheet: '.' }, 'two outputs'],
    [{ still: 'second.png', background: 'unknown' }, 'background'],
    [sheet, 'scene', { file: 'art/hill.json', outputs: [{ gif: 'room.gif' }, { bundle: 'room', columns: 3 }] }]
  ];
  for (const kind of ['ico', 'svg', 'aseprite', 'gif', 'sheet', 'bundle', 'still']) {
    const dest = { sheet: 'out', bundle: 'out', still: 'out.png' }[kind] ?? 'out.' + kind;
    cases.push([{ [kind]: '../' + dest }, 'inside']);
    const output = { [kind]: dest };
    cases.push([output, 'two outputs', { outputs: [output, { ...output }] }]);
    if (['win32', 'darwin'].includes(process.platform))
      cases.push([output, 'two outputs', { outputs: [output, { [kind]: dest.toUpperCase() }] }]);
  }
  for (const [out, detail, extra] of cases) await check('build preserves files on ' + JSON.stringify([out, extra]),
    async dir => reject(dir, detail), async dir => {
      await buildInputs(dir);
      await writeFile(path.join(dir, 'pixelbolt.build.json'), manifest(out, extra));
    });
}
