// Compare two checkout roots with one versioned stream of inputs. No engine is edited.
// Output is JSON Lines. Keep only digests and the first literal difference for each case.
//   node scripts/compare-output.mjs --old ../baseline --trust --report trust.jsonl
import { execFileSync } from 'node:child_process';
import { openSync, closeSync, writeSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { resultHash } from './bench-hash.mjs';
import { controls, GENERATOR } from './output-cases.mjs';
import { capture, engine } from './output-engine.mjs';
import { compareResults } from './output-result.mjs';

const here = fileURLToPath(new URL('../', import.meta.url));
const revision = root => execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();

export async function compareCase(old, current, item, run = capture) {
  const a = await run(old, item), b = await run(current, item);
  const row = { id: item.id, via: item.via ?? 'api', kind: item.kind, input: resultHash(item),
    ...compareResults(a, b) };
  return { row, a, b };
}

export async function compareList({ old, current, list, write, run }) {
  const ids = new Set();
  let changed = 0;
  for await (const item of list) {
    if (!item.id || ids.has(item.id)) throw Error('Missing or duplicate case id ' + item.id);
    ids.add(item.id);
    const { row } = await compareCase(old, current, item, run);
    if (row.difference) changed++;
    write(row);
  }
  return { cases: ids.size, changed };
}

function integer(text, name, min = 0) {
  const n = Number(text);
  if (!Number.isSafeInteger(n) || n < min || n > 0xffffffff) throw Error('Invalid --' + name);
  return n;
}

async function main() {
  const string = { type: 'string' };
  const { values } = parseArgs({ options: { old: string, new: string, seed: string, count: string,
    generator: string, report: string, trust: { type: 'boolean' } } });
  if (!values.old) throw Error('Supply --old <checkout>');
  const seed = integer(values.seed ?? 7, 'seed');
  if (integer(values.generator ?? GENERATOR, 'generator') !== GENERATOR) throw Error('Unknown generator version');
  const old = engine(values.old), current = engine(values.new ?? here);
  const list = controls(seed);
  const count = integer(values.count ?? list.length, 'count', 1);
  if (count > list.length || (values.trust && count !== list.length)) throw Error('Invalid control count');
  const fd = values.report && openSync(values.report, 'wx');
  const write = row => {
    const line = JSON.stringify(row) + '\n';
    if (fd !== undefined) writeSync(fd, line);
    if (!row.id || row.difference || fd === undefined) process.stdout.write(line);
  };
  try {
    write({ generator: GENERATOR, seed, count, old: revision(old.root), new: revision(current.root),
      node: process.version, platform: process.platform, arch: process.arch, trust: Boolean(values.trust) });
    if (values.trust) {
      const { trust } = await import('./output-trust.mjs');
      write(await trust({ old, current, list, write, compareCase }));
    } else {
      const result = await compareList({ old, current, list: list.slice(0, count), write });
      write(result);
      if (result.changed) process.exitCode = 1;
    }
  } finally { if (fd !== undefined) closeSync(fd); }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
