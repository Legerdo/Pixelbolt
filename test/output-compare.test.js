// A checkout proof must see failures, missing files and changes outside the rendered pixels.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { compareList } from '../scripts/compare-output.mjs';
import { controls } from '../scripts/output-cases.mjs';
import { capture, engine } from '../scripts/output-engine.mjs';
import { compareResults, failure } from '../scripts/output-result.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const result = (value, files = []) => ({ value, files: new Map(files) });
const diff = (a, b) => compareResults(result(a), result(b)).difference;

test('output comparison finds the exact byte or a missing file even when the return is identical', () => {
  const file = (...bytes) => result({}, [['out/a', Buffer.from([1])], ['out/b', Buffer.from(bytes)]]);
  assert.equal(compareResults(file(1, 2), file(1, 2)).difference, undefined);
  assert.deepEqual(compareResults(file(1, 2), file(1, 4)).difference,
    { file: 'out/b', field: '/', byte: 1, old: '2', new: '4' });
  assert.equal(compareResults(file(1), file(1, 2)).difference.old, 'EOF');
  assert.equal(compareResults(file(1), result({})).difference.file, 'out/a');
  assert.equal(compareResults(result({}), file(1)).difference.file, 'out/a');
  assert.equal(diff('éa', 'éb').byte, 2);
  const view = Uint8Array.of(8, 4, 9).subarray(1, 2);
  assert.equal(diff(view, Uint8Array.of(4)), undefined);
  assert.equal(diff(view, Uint8Array.of(5)).byte, 0);
});

test('result hashes distinguish return types, insertion order, sparse lists and public error details', () => {
  for (const [a, b] of [
    [undefined, null], [-0, 0], [1, 1n], [Infinity, NaN], [{ a: 1, b: 2 }, { b: 2, a: 1 }],
    [Array(1), [undefined]], [new Date(1), new Date(2)], [new Set([2, 3]), new Set([3, 2])],
    [new Map([['file', 2]]), new Map([['file', 3]])], [Buffer.from([4]), Uint8Array.of(4)],
    [Uint8Array.of(1).buffer, Uint8Array.of(2).buffer], [/a/g, /a/i]
  ]) assert.ok(diff(a, b));
  assert.equal(diff({ 'a/b~': [5] }, { 'a/b~': [6] }).field, '/value/a~1b~0/0');
  const error = message => failure(Object.assign(new Error('rejected', { cause: new TypeError(message) }), { code: 8 }));
  assert.equal(diff(error('one'), error('two')).field, '/value/cause/message');
  assert.equal(diff(error('same'), error('same')), undefined);
});

test('comparison enumerates every changed case and refuses duplicate ids', async () => {
  const rows = [], list = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  const options = { old: 1, current: 2, list, write: row => rows.push(row),
    run: (side, item) => result(item.id === 'b' ? 0 : side) };
  assert.deepEqual(await compareList(options), { cases: 3, changed: 2 });
  assert.deepEqual(rows.filter(row => row.difference).map(row => row.id), ['a', 'c']);
  await assert.rejects(compareList({ ...options, list: [...list, list[1]] }), /duplicate case id b/);
});

test('a seed reproduces the inputs and each live state without sharing documents between runs', async () => {
  const stream = controls(7, 5), other = controls(7, 5);
  assert.deepEqual(stream, other);
  assert.notDeepEqual(stream, controls(17, 5));
  const side = engine(root);
  for (const item of stream.filter(item => item.steps)) {
    const first = await capture(side, item), second = await capture(side, item);
    assert.ifError(first.error);
    assert.equal(first.value.length, 5);
    assert.equal(compareResults(first, second).difference, undefined);
  }
  assert.deepEqual(stream, other);
});
