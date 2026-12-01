// Decode the two RGBA8 scanline filters emitted by Pixelbolt, independently of its PNG importer.
import assert from 'node:assert/strict';

export function unfilterRGBA(raw, width, height) {
  const bytes = width * 4, data = Buffer.alloc(bytes * height);
  assert.equal(raw.length, (bytes + 1) * height);
  for (let y = 0; y < height; y++) {
    const start = y * (bytes + 1), dest = y * bytes, filter = raw[start];
    assert.ok(filter === 0 || filter === 2, 'unexpected PNG row filter ' + filter);
    raw.copy(data, dest, start + 1, start + 1 + bytes);
    if (filter === 2 && y > 0) for (let x = 0; x < bytes; x++) data[dest + x] += data[dest + x - bytes];
  }
  return data;
}
