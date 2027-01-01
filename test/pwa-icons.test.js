import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const publicUrl = new URL('../public/', import.meta.url);
const manifest = JSON.parse(readFileSync(new URL('manifest.webmanifest', publicUrl), 'utf8'));
const html = readFileSync(new URL('index.html', publicUrl), 'utf8');

function readPng(src) {
  assert.match(src, /^\/[^/]/, 'icon must be a root-relative same-origin URL');
  const buf = readFileSync(new URL(src.slice(1), publicUrl));
  assert.ok(buf.length >= 33, src + ' has a PNG header');
  assert.deepEqual(buf.subarray(0, 8), Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), src + ' is a PNG');
  assert.equal(buf.readUInt32BE(8), 13, src + ' IHDR length');
  assert.equal(buf.toString('ascii', 12, 16), 'IHDR', src + ' starts with IHDR');
  let transparentChunk = false;
  for (let offset = 8; offset + 12 <= buf.length;) {
    const length = buf.readUInt32BE(offset);
    if (buf.toString('ascii', offset + 4, offset + 8) === 'tRNS') transparentChunk = true;
    offset += 12 + length;
  }
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
    colorType: buf[25],
    transparentChunk,
  };
}

const purposes = (icon) => (icon.purpose ?? 'any').split(/\s+/);

for (const size of [192, 512]) {
  test('manifest has a ' + size + 'x' + size + ' PNG install icon', () => {
    const icon = manifest.icons.find((i) =>
      i.type === 'image/png' && i.sizes === size + 'x' + size && purposes(i).includes('any'));
    assert.ok(icon, 'missing ' + size + 'x' + size + ' PNG icon');
    assert.equal(icon.src, '/icon-' + size + '.png');
    const png = readPng(icon.src);
    assert.deepEqual([png.width, png.height], [size, size]);
  });
}

test('manifest retains the original SVG icon', () => {
  assert.deepEqual(manifest.icons.find((i) => i.src === '/favicon.svg'), {
    src: '/favicon.svg',
    sizes: 'any',
    type: 'image/svg+xml',
    purpose: 'any maskable',
  });
  assert.ok(readFileSync(new URL('favicon.svg', publicUrl)).length > 0);
});

test('every manifest PNG icon exists and matches its declared dimensions', () => {
  const icons = manifest.icons.filter((i) => i.type === 'image/png');
  assert.ok(icons.length >= 3);
  for (const icon of icons) {
    const png = readPng(icon.src);
    assert.equal(icon.sizes, png.width + 'x' + png.height, icon.src);
  }
});

test('manifest has dedicated opaque maskable PNG icons', () => {
  const icons = manifest.icons.filter((i) => i.type === 'image/png' && purposes(i).includes('maskable'));
  for (const size of [192, 512]) {
    const icon = icons.find((i) => i.sizes === size + 'x' + size);
    assert.ok(icon, 'missing ' + size + 'x' + size + ' maskable icon');
    assert.equal(icon.purpose, 'maskable');
    assert.equal(icon.src, '/icon-maskable-' + size + '.png');
    const png = readPng(icon.src);
    assert.deepEqual([png.width, png.height], [size, size]);
    assert.equal(png.colorType, 2, icon.src + ' is opaque RGB');
    assert.equal(png.transparentChunk, false);
  }
});

function iconLinks() {
  return [...html.matchAll(/<link\b[^>]*>/gi)].map(([tag]) => {
    const attrs = {};
    for (const [, name, value] of tag.matchAll(/([\w-]+)\s*=\s*"([^"]*)"/g)) {
      attrs[name.toLowerCase()] = value;
    }
    return attrs;
  });
}

test('index.html apple-touch-icon points to an opaque 180x180 PNG', () => {
  const links = iconLinks().filter((l) => l.rel === 'apple-touch-icon');
  assert.equal(links.length, 1);
  const [link] = links;
  assert.equal(link.href, '/apple-touch-icon.png');
  assert.equal(link.sizes, '180x180');
  const png = readPng(link.href);
  assert.deepEqual([png.width, png.height], [180, 180]);
  assert.equal(png.colorType, 2, 'apple-touch-icon is opaque RGB');
  assert.equal(png.transparentChunk, false);
});

test('index.html retains the SVG favicon and adds a PNG favicon', () => {
  const links = iconLinks().filter((l) => l.rel === 'icon');
  assert.ok(links.some((l) => l.href === '/favicon.svg' && l.type === 'image/svg+xml'));
  const pngLink = links.find((l) => l.type === 'image/png');
  assert.ok(pngLink, 'PNG favicon link exists');
  const png = readPng(pngLink.href);
  assert.equal(pngLink.sizes, png.width + 'x' + png.height);
});
