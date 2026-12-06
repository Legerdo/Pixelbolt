// Generated negative controls and one-pixel damage, independent of the shipped pictures. Each failure counts
// against the kind that the edit introduces, even if a different detector correctly notices something nearby.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DITHER_PATTERNS, ditherThreshold, hash } from '../src/craft.js';
import { pixelFaults } from '../src/pixel-faults.js';

const ink = 0x274960ff, paper = 0xe4ccbcff;
const seed = 0xa1275;

function measure(t, generate) {
  const counts = new Map(), misses = [], alarms = [];
  function row(code) {
    if (!counts.has(code)) counts.set(code, { clean: 0, falseAlarms: 0, changed: 0, caught: 0, otherKinds: 0 });
    return counts.get(code);
  }
  function check(label, ids, w, h, edits) {
    const clean = pixelFaults(ids, w, h);
    if (clean.length && alarms.length < 5) alarms.push({ label, clean });
    for (const { code, changes } of edits) {
      const data = row(code);
      data.clean++;
      if (clean.length) data.falseAlarms++;
      if (!changes) continue;
      const damaged = ids.slice();
      for (const [i, value] of changes) {
        assert.notEqual(ids[i], value);
        damaged[i] = value;
      }
      data.changed++;
      const findings = pixelFaults(damaged, w, h);
      const wrong = findings.some(f => f.code !== code);
      if (wrong) data.otherKinds++;
      const at = changes.at(-1)[0];
      const located = findings.some(f => f.code === code && (f.coordinates.some(p => p.y * w + p.x === at) ||
        (f.box && at % w >= f.box.x && at % w < f.box.x + f.box.w &&
          Math.floor(at / w) >= f.box.y && Math.floor(at / w) < f.box.y + f.box.h)));
      if (located && !wrong) data.caught++;
      else if (misses.length < 8) misses.push({ label, code, at, findings });
    }
  }
  generate(check);
  for (const [code, data] of counts) t.diagnostic(`${code} ${JSON.stringify(data)}`);
  assert.deepEqual(alarms, [], 'unmodified controls must be silent');
  for (const [code, data] of counts) {
    assert.ok(data.caught * 100 >= 95 * data.changed, `${code} ${JSON.stringify(misses)}`);
  }
}

test('every endpoint slope up to 64 pixels in all octants, both Bresenham tie directions', t => {
  measure(t, check => {
    for (let major = 1; major <= 64; major++) for (let minor = 0; minor <= major; minor++) {
      for (let octant = 0; octant < 8; octant++) {
        const steep = Boolean(octant & 1);
        const w = (steep ? minor : major) + 5, h = (steep ? major : minor) + 5;
        const ids = new Uint32Array(w * h), path = [];
        // Round the ideal rational ordinate directly, independently of the renderer's error accumulator.
        for (let distance = 0; distance <= major; distance++) {
          const rise = Math.floor((2 * distance * minor + major) / (2 * major));
          const x = 2 + (steep ? rise : distance), y = 2 + (steep ? distance : rise);
          const u = octant & 2 ? w - 1 - x : x, v = octant & 4 ? h - 1 - y : y;
          const at = v * w + u;
          ids[at] = ink;
          path.push(at);
        }
        const choice = hash(seed, major, minor, octant);
        const at = path[1 + choice % Math.max(1, major - 1)];
        const next = at + (steep ? 1 : w) * (choice & 256 ? 1 : -1);
        const step = [[at, 0]];
        if (choice & 512) step.push([next, ink]);
        // Fewer than five samples have no reliable spacing reference. They still have to be quiet.
        check([major, minor, octant], ids, w, h, [
          { code: 'uneven-steps', changes: major >= 4 ? step : null },
          { code: 'line-weight', changes: major >= 4 ? [[next, ink]] : null }
        ]);
      }
    }
  });
});

// Integer midpoint ellipse. Track the implicit curve at the two candidate midpoints in quarter units.
// Reflect the first quadrant, including its axis points exactly once. Equal radii give the circle controls.
function oval(rx, ry) {
  const w = 2 * rx + 5, h = 2 * ry + 5;
  const ids = new Uint32Array(w * h), rim = [];
  const a = rx * rx, b = ry * ry;
  let x = 0, y = ry;
  function plot() {
    for (const dx of [x, -x]) for (const dy of [y, -y]) {
      const i = (ry + 2 + dy) * w + rx + 2 + dx;
      if (!ids[i]) rim.push(i);
      ids[i] = ink;
    }
  }
  while (b * x < a * y) {
    plot();
    x++;
    if (4 * b * x * x + a * (2 * y - 1) * (2 * y - 1) >= 4 * a * b) y--;
  }
  while (y >= 0) {
    plot();
    y--;
    if (b * (2 * x + 1) * (2 * x + 1) + 4 * a * y * y <= 4 * a * b) x++;
  }
  return { w, h, ids, rim };
}

test('midpoint circles and ellipses at every pair of radii from 1 through 64', t => {
  measure(t, check => {
    for (let rx = 1; rx <= 64; rx++) for (let ry = 1; ry <= 64; ry++) {
      const { w, h, ids, rim } = oval(rx, ry);
      const choice = hash(seed, rx, ry), at = rim[choice % rim.length];
      const offsets = [1, w, -1, -w];
      const extra = offsets.map((_, i) => at + offsets[(i + (choice >>> 8)) % 4]).find(i => !ids[i]);
      check([rx, ry], ids, w, h, [
        { code: 'uneven-steps', changes: [[at, 0]] },
        { code: 'line-weight', changes: [[extra, ink]] }
      ]);
    }
  });
});

test('ordered dither at every level and eight seeded phases, including sparse endpoints', t => {
  measure(t, check => {
    for (const name of DITHER_PATTERNS) {
      if (!name.startsWith('bayer')) continue; // Noise and value noise have no repeating rank tile.
      const side = Number(name.slice(5)), levels = side * side, w = 3 * side, h = 4 * side;
      for (let phase = 0; phase < 8; phase++) {
        const threshold = ditherThreshold(name, [hash(seed, phase) % side, hash(seed, phase, 1) % side]);
        for (let level = 0; level <= levels; level++) {
          const ids = Uint32Array.from({ length: w * h }, (_, i) => threshold(i % w, Math.floor(i / w)) < level / levels ? ink : paper);
          const at = hash(seed, phase, level) % ids.length;
          check([name, phase, level], ids, w, h, [{ code: 'dither',
            changes: level > 0 && level < levels ? [[at, ids[at] === ink ? paper : ink]] : null }]);
        }
      }
    }
  });
});

test('square cells at scales 2 through 16 with a single cut or a foreign 1x cell', t => {
  measure(t, check => {
    for (let side = 2; side <= 16; side++) for (let trial = 0; trial < 32; trial++) {
      const w = 7 * side, h = 5 * side, ids = new Uint32Array(w * h);
      for (let y = side; y < h; y += side * 2) for (let x = side; x < w; x += side * 2) {
        for (let i = 0; i < side; i++) ids.fill(ink, (y + i) * w + x, (y + i) * w + x + side);
      }
      const at = (side + hash(seed, trial, side) % side) * w + side + hash(seed, trial) % side;
      const extra = (2 * side + trial % side) * w + 2 * side + trial % side;
      check([side, trial], ids, w, h, [
        { code: 'off-grid', changes: [[at, 0]] },
        { code: 'mixed-size', changes: [[extra, paper]] }
      ]);
    }
  });
});

test('hue-shifted ramps with a single interpolated shade or a softened hard break', t => {
  measure(t, check => {
    for (let i = 0; i < 512; i++) {
      const w = i % 2 ? 1 : 5, h = 5 / w, at = hash(seed, i) % 5;
      const base = hash(seed, i, 7) % 60 + 20;
      for (const [code, step] of [['flat-ramp', 32], ['soft-ramp', 10]]) {
        const ids = Uint32Array.from({ length: 5 }, (_, j) => (base + step * j) * 0x1010100 + 0xff);
        const target = ids[at];
        ids[at] += 0x00260000;
        check([code, i, at], ids, w, h, [{ code, changes: [[at, target]] }]);
      }
    }
  });
});
