// Compare the complete return and every file, including ordered fields, typed bytes and errors.
// This layer knows nothing about acceptable differences. Keep it independent of both engines.
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { resultHash } from './bench-hash.mjs';

export function filesIn(folder, prefix = '') {
  const files = new Map();
  for (const leaf of readdirSync(path.join(folder, prefix)).sort()) {
    const key = path.posix.join(prefix, leaf), name = path.join(folder, key);
    const entry = readEntry(name);
    if (entry === null) for (const pair of filesIn(folder, key)) files.set(...pair);
    else files.set(key, entry);
  }
  return files;
}

function readEntry(file) {
  const info = lstatSync(file);
  if (info.isSymbolicLink()) throw Error('unexpected link in comparison project: ' + file);
  if (info.isDirectory()) return null;
  if (!info.isFile()) throw Error('unsupported file in comparison project: ' + file);
  return readFileSync(file);
}

export function failure(error) {
  // A stack includes the location of the harness and the implementation. Preserve
  // the actual exception class, text, public fields, nested errors and status.
  return { name: error.name, message: error.message, ...error,
    ...(error.cause !== undefined && { cause: error.cause instanceof Error ? failure(error.cause) : error.cause }) };
}

const tag = x => ArrayBuffer.isView(x) ? x.constructor.name : x === null ? 'null' :
  x instanceof ArrayBuffer ? 'ArrayBuffer' : x instanceof Date ? 'date' : x instanceof Map ? 'map' : x instanceof Set ? 'set' : x instanceof RegExp ? 'regex' :
  Array.isArray(x) ? 'array' : typeof x;
const keyOf = k => String(k).replaceAll('~', '~0').replaceAll('/', '~1');
const brief = x => String(x).slice(0, 160);
const at = (field, a, b) => ({ field: field || '/', old: brief(a), new: brief(b) });

function bytes(a, b, field) {
  const n = Math.min(a.length, b.length);
  let i = 0;
  while (i < n && a[i] === b[i]) i++;
  if (i < n || a.length !== b.length) return { ...at(field, a[i] ?? 'EOF', b[i] ?? 'EOF'), byte: i };
}

export function firstDifference(a, b, field = '') {
  if (Object.is(a, b)) return;
  if (tag(a) !== tag(b)) return at(field, tag(a), tag(b));
  if (a instanceof ArrayBuffer) return bytes(Buffer.from(a), Buffer.from(b), field);
  if (a instanceof Date) return firstDifference(a.getTime(), b.getTime(), field);
  if (ArrayBuffer.isView(a)) {
    return bytes(Buffer.from(a.buffer, a.byteOffset, a.byteLength), Buffer.from(b.buffer, b.byteOffset, b.byteLength), field);
  }
  if (typeof a === 'string') return bytes(Buffer.from(a), Buffer.from(b), field) ?? at(field, JSON.stringify(a), JSON.stringify(b));
  if (typeof a === 'function' || a instanceof RegExp) return firstDifference(String(a), String(b), field);
  if (typeof a !== 'object' || a === null) return at(field, Object.is(a, -0) ? '-0' : a, Object.is(b, -0) ? '-0' : b);
  if (a instanceof Set || a instanceof Map) return firstDifference([...a], [...b], field);
  const keys = Object.keys(a), other = Object.keys(b);
  for (let i = 0; i < Math.max(keys.length, other.length); i++) {
    const k = keys[i], l = other[i], location = field + '/' + keyOf(k ?? l);
    if (k !== l) return at(location, k ?? '(missing)', l ?? '(missing)');
    const diff = firstDifference(a[k], b[k], location);
    if (diff) return diff;
  }
  if (Array.isArray(a) && a.length !== b.length) return at(field + '/length', a.length, b.length);
}

export function compareResults(a, b) {
  const oldHash = resultHash(a), newHash = resultHash(b);
  if (oldHash === newHash) return { oldHash, newHash };
  let difference;
  for (const name of new Set([...a.files.keys(), ...b.files.keys()])) {
    const diff = firstDifference(a.files.get(name), b.files.get(name));
    if (diff) { difference = { file: name, ...diff }; break; }
  }
  difference ??= firstDifference(a, b);
  if (!difference) throw Error('Digest mismatch without a location');
  return { oldHash, newHash, difference };
}
