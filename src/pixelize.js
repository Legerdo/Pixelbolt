// Pixel art as an image model or an enlarging export delivers it, made into true pixels: a picture drawn on a small
// canvas and enlarged (each art pixel 3.5 or 8 screen pixels wide, with soft edges and thousands of near-equal
// colours) becomes that small canvas again, in one small palette, with its sprites cut apart into equal frames.
// It is the one lossy step in importing and runs only when asked for. What must stay true: the same picture gives the
// same result on every JavaScript engine (fixed scan orders, sums and comparisons only, no randomness); alpha comes
// out fully on or off; every frame shares one palette; and a picture with no pixel grid is refused, not guessed at.
import { PixelError } from './core.js';

const fail = message => { throw new PixelError('import', message); };
const OPAQUE = 128;            // Alpha from here up is a drawn pixel; below it, soft edge or empty.
const FINEST = 2, COARSEST = 64; // The pitches searched for, in source pixels per art pixel.
const STEPS = 64;              // Pitches are tried in 64ths: 3.5, 5.25 and 10.5 are exact.
const JOIN = 2;                // Empty columns or rows up to this many art pixels wide stay inside one sprite.
export const PIXELIZE_COLORS = 16;
// How far gridlines must stand out before a grid is believed: a clean enlargement scores its own pitch (4 for four
// screen pixels to an art pixel), a soft one a third to a half of that, and a picture with no grid under 0.8.
const SURE = 1;

// How much colour changes across each boundary between neighbouring columns (or rows), summed along it. Art pixels
// are flat inside and step at their edges, so the strong boundaries are the gridlines.
function boundaries(image, solid, across) {
  const { data, width, height } = image, n = across ? width : height, m = across ? height : width, step = across ? 1 : width;
  const out = new Float64Array(n + 1);
  for (let a = 1; a < n; a++) {
    let sum = 0;
    for (let b = 0; b < m; b++) {
      const at = across ? b * width + a : a * width + b, here = solid[at], there = solid[at - step];
      if (!here && !there) continue;
      if (here !== there) { sum += 255; continue; }
      const i = at * 4, j = (at - step) * 4;
      sum += Math.abs(data[i] - data[j]) + Math.abs(data[i + 1] - data[j + 1]) + Math.abs(data[i + 2] - data[j + 2]);
    }
    out[a] = sum;
  }
  return out;
}
// The change across a gridline at a position that need not be whole. A line that falls inside a column makes that
// column a blend of its two art pixels, so the step shows half on each side of it: both boundaries count.
function across(strength, at) {
  const a = Math.floor(at), f = at - a;
  if (a < 0 || a + 1 >= strength.length) return 0;
  return f < 0.25 ? strength[a] : f > 0.75 ? strength[a + 1] : strength[a] + strength[a + 1];
}
// A comb of this pitch at its best place between from and to: how much stronger its lines are than the lines midway
// between them. Midway is inside the art pixels when the pitch is right, and on gridlines too when the pitch is
// double, so a doubled pitch scores nothing.
function comb(strength, pitch, from, to) {
  const offsets = 2 * Math.max(2, Math.ceil(2 * pitch)), means = new Float64Array(offsets);
  for (let k = 0; k < offsets; k++) {
    let sum = 0, count = 0;
    for (let at = from + k * pitch / offsets; at <= to; at += pitch) { sum += across(strength, at); count++; }
    means[k] = count ? sum / count : 0;
  }
  let contrast = -Infinity;
  for (let k = 0; k < offsets; k++) contrast = Math.max(contrast, means[k] - means[(k + offsets / 2) % offsets]);
  return contrast;
}

// Where a grid of a known pitch begins, to an eighth of a pixel. The comb above reads two boundaries for a line
// between columns, so it places a line no closer than the pair; here each line reads its own spot, a boundary
// counting less the further the line is from it, and the whole-pixel gridlines pin the place.
function place(strength, pitch, from, to) {
  let best = from, most = -Infinity;
  for (let k = 0; k < pitch * 8; k++) {
    let sum = 0, count = 0;
    for (let at = from + k / 8; at <= to; at += pitch) {
      const a = Math.floor(at), f = at - a;
      if (a >= 0 && a + 1 < strength.length) sum += strength[a] * (1 - f) + strength[a + 1] * f;
      count++;
    }
    if (count && sum / count > most) { most = sum / count; best = from + k / 8; }
  }
  return best;
}

// The pixel grid of a picture: its pitch and where its first column and row begin. `sure` is how far the gridlines
// stand out from the lines between them, in average boundaries, on the weaker of the two axes (see SURE).
function findGrid(image, solid, box, fixed) {
  const ex = boundaries(image, solid, true), ey = boundaries(image, solid, false);
  const spanX = [box.x0, box.x1 + 1], spanY = [box.y0, box.y1 + 1];
  // A line between columns reads two boundaries and a line on one reads one, so each boundary counts as what it has
  // over its axis's average: otherwise any picture at all would favour the pitches whose lines fall between columns.
  const level = (strength, [from, to]) => {
    let sum = 0;
    for (let a = from + 1; a < to; a++) sum += strength[a];
    const average = to - from > 1 ? sum / (to - from - 1) : 0;
    for (let a = 0; a < strength.length; a++) strength[a] -= average;
    return average;
  };
  const levelX = level(ex, spanX), levelY = level(ey, spanY);
  // A grid shows across and down alike; stripes or a gradient's steps show one way only.
  const measure = pitch => ({ pitch, sure: levelX && levelY ? Math.min(comb(ex, pitch, ...spanX) / levelX, comb(ey, pitch, ...spanY) / levelY) : 0 });
  const placed = grid => ({ ...grid, x: place(ex, grid.pitch, ...spanX), y: place(ey, grid.pitch, ...spanY) });
  if (fixed !== undefined) return placed(measure(fixed));
  // A comb with only a few lines scores high by chance, so a pitch needs eight art pixels across what is drawn.
  const most = Math.min(COARSEST, Math.floor(Math.min(spanX[1] - spanX[0], spanY[1] - spanY[0]) / 8));
  if (most < FINEST) return { pitch: 0, sure: 0 };
  const tried = [];
  for (let k = FINEST * STEPS; k <= most * STEPS; k++) tried.push(measure(k / STEPS));
  const top = tried.reduce((a, b) => b.sure > a.sure ? b : a);
  // Three and five times the pitch land on gridlines as well, and half of it on every other one, which scores half:
  // the grid is the smallest pitch near the best. It must be a peak, the best for a 25th of itself either way: on a
  // small picture a pitch a little under the true one stays close enough to the gridlines to pass the bar first.
  const peak = at => {
    const reach = Math.ceil(tried[at].pitch * STEPS / 25);
    for (let k = Math.max(0, at - reach); k <= Math.min(tried.length - 1, at + reach); k++) if (tried[k].sure > tried[at].sure) return false;
    return true;
  };
  let found = tried.find((t, at) => t.sure >= top.sure * 0.65 && peak(at)) ?? top;
  for (const part of [3, 5, 7, 9, 11, 13]) {
    if (found.pitch / part < FINEST) break;
    const finer = measure(found.pitch / part);
    if (finer.sure >= found.sure * 0.65) { found = finer; break; }
  }
  // Between the 64ths: 1344 / 480 is 2.8, and a pitch a 500th out drifts a whole art pixel across such a sheet.
  const coarse = found.pitch;
  for (let k = -16; k <= 16; k++) { const finer = measure(coarse + k / (STEPS * 16)); if (finer.sure > found.sure) found = finer; }
  // A small canvas enlarged to fill the picture has a pitch that divides its sides. Take the divisor when it fits
  // about as well: it is the likelier grid, and it gives the canvas its whole size.
  let exact = found;
  for (const side of [image.width, image.height]) for (const cells of [Math.floor(side / found.pitch), Math.ceil(side / found.pitch)]) {
    if (!cells || Math.abs(side / cells - found.pitch) > found.pitch / 128) continue;
    const fit = measure(side / cells);
    if (fit.sure >= found.sure * 0.95 && (exact === found || fit.sure > exact.sure)) exact = fit;
  }
  return placed(exact);
}

// The art pixel under each cell of the grid: the middle value of the cell's core, where its neighbours have bled
// least, and drawn when most of the whole cell is.
function reduce(image, solid, grid) {
  const { data, width, height } = image, { pitch } = grid;
  const lines = (offset, size) => {
    const out = []; let at = offset;
    while (at >= pitch / 2) at -= pitch;
    for (; at < size; at += pitch) { const from = Math.max(0, Math.round(at)), to = Math.min(size, Math.round(at + pitch)); if (to > from) out.push([from, to]); }
    return out;
  };
  const columns = lines(grid.x, width), rows = lines(grid.y, height), w = columns.length, h = rows.length;
  const out = new Uint8ClampedArray(w * h * 4), r = [], g = [], b = [], middle = list => list.sort((p, q) => p - q)[list.length >> 1];
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const [xa, xb] = columns[i], [ya, yb] = rows[j], inX = Math.floor((xb - xa - 1) / 4), inY = Math.floor((yb - ya - 1) / 4);
    let drawn = 0;
    for (let y = ya; y < yb; y++) for (let x = xa; x < xb; x++) drawn += solid[y * width + x];
    if (drawn * 2 < (xb - xa) * (yb - ya)) continue;
    r.length = g.length = b.length = 0;
    for (const [mx, my] of [[inX, inY], [0, 0]]) {
      for (let y = ya + my; y < yb - my; y++) for (let x = xa + mx; x < xb - mx; x++) {
        if (!solid[y * width + x]) continue;
        const at = (y * width + x) * 4; r.push(data[at]); g.push(data[at + 1]); b.push(data[at + 2]);
      }
      if (r.length) break;
    }
    const at = (j * w + i) * 4;
    out[at] = middle(r); out[at + 1] = middle(g); out[at + 2] = middle(b); out[at + 3] = 255;
  }
  return { data: out, width: w, height: h };
}

// One palette of at most `limit` colours for the whole canvas. An enlarged picture carries each art colour as a
// cloud of near-equal ones, so colours first gather round the commonest within NEAR of them: clean art comes back to
// the palette it was drawn in, a one-pixel highlight included. Only when that leaves more than the limit do the two
// closest groups join, again and again, a small group costing less to move than a large one. Each group takes the
// mean of its pixels.
const NEAR = 192, GROUPS = 512; // 192 is eight levels on every channel, squared and summed.
function quantize(canvas, limit) {
  const { data } = canvas, tally = new Map();
  for (let at = 0; at < data.length; at += 4) if (data[at + 3]) { const key = data[at] << 16 | data[at + 1] << 8 | data[at + 2]; tally.set(key, (tally.get(key) ?? 0) + 1); }
  // A clean enlargement comes back with the colours it was drawn in: there is nothing to gather.
  if (tally.size <= limit) return { found: tally.size, kept: tally.size };
  const points = [...tally].sort((p, q) => q[1] - p[1] || p[0] - q[0]).map(([key, n]) => ({ key, c: [key >> 16, key >> 8 & 255, key & 255], n }));
  const apart = (a, b) => (a[0] - b[0]) * (a[0] - b[0]) + (a[1] - b[1]) * (a[1] - b[1]) + (a[2] - b[2]) * (a[2] - b[2]);
  let groups;
  for (let near = NEAR; ; near *= 2) {
    groups = [];
    for (const point of points) {
      let pick = -1, far = near;
      for (let at = 0; at < groups.length; at++) { const d = apart(groups[at].seed, point.c); if (d <= far && (d < far || pick < 0)) { far = d; pick = at; } }
      if (pick < 0) { if (groups.length > GROUPS) break; groups.push({ seed: point.c, n: 0, sum: [0, 0, 0], members: [] }); pick = groups.length - 1; }
      const group = groups[pick];
      group.n += point.n; group.members.push(point.key);
      for (let k = 0; k < 3; k++) group.sum[k] += point.c[k] * point.n;
    }
    if (groups.length <= GROUPS) break;
  }
  const mean = group => group.sum.map(v => v / group.n);
  while (groups.length > limit) {
    let pick, cheap = Infinity; const means = groups.map(mean);
    for (let a = 0; a < groups.length; a++) for (let b = a + 1; b < groups.length; b++) {
      const cost = apart(means[a], means[b]) * Math.sqrt(groups[a].n * groups[b].n / (groups[a].n + groups[b].n));
      if (cost < cheap) { cheap = cost; pick = [a, b]; }
    }
    const [a, b] = pick, into = groups[a], from = groups[b];
    into.n += from.n; into.members.push(...from.members);
    for (let k = 0; k < 3; k++) into.sum[k] += from.sum[k];
    groups.splice(b, 1);
  }
  const choice = new Map();
  for (const group of groups) { const colour = mean(group).map(Math.round); for (const key of group.members) choice.set(key, colour); }
  for (let at = 0; at < data.length; at += 4) if (data[at + 3]) { const c = choice.get(data[at] << 16 | data[at + 1] << 8 | data[at + 2]); data[at] = c[0]; data[at + 1] = c[1]; data[at + 2] = c[2]; }
  return { found: tally.size, kept: new Set([...choice.values()].map(c => c.join())).size };
}

// The sprites on the canvas, in reading order: bands of drawn rows, and in each band runs of drawn columns, both
// allowing gaps of up to JOIN empty lines inside a sprite (a raised hand, a spark beside a blade). With a count, the
// narrowest gaps between neighbours in a band close first until that many sprites are left.
function sprites(canvas, count) {
  const { data, width, height } = canvas, drawn = (x, y) => data[(y * width + x) * 4 + 3] !== 0;
  const runs = (length, filled) => {
    const out = [];
    for (let at = 0, start = -1; at <= length; at++) {
      const on = at < length && filled(at);
      if (on && start < 0) start = at;
      if (!on && start >= 0) { const last = out.at(-1); if (last && start - last[1] - 1 <= JOIN) last[1] = at - 1; else out.push([start, at - 1]); start = -1; }
    }
    return out;
  };
  const bands = runs(height, y => { for (let x = 0; x < width; x++) if (drawn(x, y)) return true; return false; })
    .map(([top, bottom]) => ({ top, bottom, spans: runs(width, x => { for (let y = top; y <= bottom; y++) if (drawn(x, y)) return true; return false; }) }));
  // Frames stand at even steps along a row, so two runs much closer than the usual step are one thin frame in
  // pieces (the last wisps of smoke): they join, nearest first.
  if (count === undefined) for (const band of bands) for (;;) {
    const { spans } = band, steps = [];
    for (let i = 1; i < spans.length; i++) steps.push(spans[i][0] + spans[i][1] - spans[i - 1][0] - spans[i - 1][1]);
    if (steps.length < 3) break;
    const usual = steps.slice().sort((a, b) => a - b)[steps.length >> 1];
    let pick = 0;
    for (let i = 1; i < steps.length; i++) if (steps[i] < steps[pick]) pick = i;
    if (steps[pick] * 5 >= usual * 3) break;
    spans.splice(pick, 2, [spans[pick][0], spans[pick + 1][1]]);
  }
  const total = () => bands.reduce((sum, band) => sum + band.spans.length, 0), separate = total();
  if (count !== undefined) {
    if (count > separate) fail(`frames: expected at most ${separate}; the picture has ${separate} separate sprite${separate === 1 ? '' : 's'}`);
    while (total() > count) {
      let pick, narrow = Infinity;
      for (const band of bands) for (let i = 1; i < band.spans.length; i++) { const gap = band.spans[i][0] - band.spans[i - 1][1]; if (gap < narrow) { narrow = gap; pick = [band, i]; } }
      if (!pick) fail(`frames: ${count} would join sprites on different rows of the sheet; the picture has ${bands.length} rows of sprites`);
      pick[0].spans.splice(pick[1] - 1, 2, [pick[0].spans[pick[1] - 1][0], pick[0].spans[pick[1]][1]]);
    }
  }
  return bands.flatMap(band => band.spans.map(([left, right]) => {
    let weight = 0, area = 0;
    for (let y = band.top; y <= band.bottom; y++) for (let x = left; x <= right; x++) if (drawn(x, y)) { weight += x; area++; }
    return { left, right, top: band.top, bottom: band.bottom, middle: Math.round(weight / area) };
  }));
}

// `image` is { data: straight RGBA, width, height }. Returns the small canvas's frames laid in one row, each sprite
// in a cell of one size, with a transparent pixel round the largest: { image, frame: [w, h], frames, grid }. Sprites
// on one row of the sheet keep their heights against each other, so a jump still rises, and each is centred across
// on its weight, not its outline, so a swinging tail or a thrust blade does not push the body aside.
export function pixelize(image, { colors = PIXELIZE_COLORS, pitch, frames: count } = {}) {
  if (!Number.isInteger(colors) || colors < 2 || colors > 256) fail('colors: expected the most colours to keep, a whole number from 2 to 256');
  if (pitch !== undefined && (typeof pitch !== 'number' || !(pitch >= 1 && pitch <= COARSEST))) fail(`pitch: expected the width of one art pixel in the picture's own pixels, a number from 1 to ${COARSEST}`);
  if (count !== undefined && (!Number.isInteger(count) || count < 1 || count > 256)) fail('frames: expected a whole number from 1 to 256');
  const { data, width, height } = image, solid = new Uint8Array(width * height), box = { x0: width, y0: height, x1: -1, y1: -1 };
  for (let y = 0, at = 0; y < height; y++) for (let x = 0; x < width; x++, at++) if (data[at * 4 + 3] >= OPAQUE) {
    solid[at] = 1;
    if (x < box.x0) box.x0 = x; if (x > box.x1) box.x1 = x; if (y < box.y0) box.y0 = y; if (y > box.y1) box.y1 = y;
  }
  if (box.x1 < 0) fail('pixelize: the picture has nothing drawn (no pixel is at least half opaque)');
  const grid = pitch === 1 ? { pitch: 1, sure: 0, x: 0, y: 0 } : findGrid(image, solid, box, pitch);
  if (pitch === undefined && grid.sure < SURE) {
    const advice = `Give pitch (--pitch), the width of one art pixel in the picture's pixels; 1 keeps every pixel and only reduces the colours and cuts the frames apart`;
    if (!grid.pitch) fail(`pixelize: what is drawn is ${box.x1 - box.x0 + 1}×${box.y1 - box.y0 + 1} pixels, too small to find a pixel grid in (it takes 16 each way). ${advice}`);
    fail(`pixelize: found no clear pixel grid (the nearest, ${Math.round(grid.pitch * 1000) / 1000} pixels to an art pixel, scores ${Math.round(grid.sure * 100) / 100}, under ${SURE}): the picture is smooth, blurred or already at its own size. ${advice}`);
  }
  const canvas = reduce(image, solid, grid), palette = quantize(canvas, colors), found = sprites(canvas, count);
  // Every sprite's weight stands on one column of its cell, the cell just wide enough for the widest reach each way.
  const before = Math.max(...found.map(s => s.middle - s.left)), after = Math.max(...found.map(s => s.right - s.middle));
  const w = before + after + 3, h = Math.max(...found.map(s => s.bottom - s.top + 1)) + 2;
  const sheet = new Uint8ClampedArray(w * found.length * h * 4);
  found.forEach((sprite, n) => {
    const dx = n * w + 1 + before - sprite.middle, dy = 1 - sprite.top;
    for (let y = sprite.top; y <= sprite.bottom; y++) for (let x = sprite.left; x <= sprite.right; x++) {
      const from = (y * canvas.width + x) * 4;
      if (canvas.data[from + 3]) sheet.set(canvas.data.subarray(from, from + 4), ((y + dy) * w * found.length + x + dx) * 4);
    }
  });
  return {
    image: { data: sheet, width: w * found.length, height: h }, frame: [w, h], frames: found.length,
    grid: { pitch: grid.pitch, canvas: [canvas.width, canvas.height], colors: palette, ...(grid.pitch !== 1 && { sure: Math.round(grid.sure * 100) / 100 }) }
  };
}
