/**
 * Pixel floods built in memory: tiny files whose headers claim an enormous
 * size, in the layouts the pre-decode probe has to read (D6, COR-09). Pure,
 * so both the Node unit tests and the browser tests use them, and no bytes
 * are committed. Each is a header only: a real decode of one fails, so a
 * `too-large` rejection proves the header check caught it first.
 */

const ascii = (text) => [...text].map((c) => c.charCodeAt(0));
const uint16LE = (n) => [n & 0xff, (n >> 8) & 0xff];
const uint16BE = (n) => [(n >> 8) & 0xff, n & 0xff];
const int32LE = (n) => [n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, (n >>> 24) & 0xff];

const blob = (parts, type) => new Blob(parts.map((part) => (part instanceof Uint8Array ? part : new Uint8Array(part))), { type });

/**
 * A GIF whose logical screen is `screen` and whose first frame, at `left`,
 * `top`, is `width` × `height`: a frame larger than its screen grows the image.
 */
export function gifFlood(width, height, { screen = [width, height], left = 0, top = 0 } = {}) {
  return blob([
    ascii('GIF89a'), uint16LE(screen[0]), uint16LE(screen[1]), [0, 0, 0], // no global colour table
    [0x2c], uint16LE(left), uint16LE(top), uint16LE(width), uint16LE(height), [0], // image descriptor
    [2, 0], [0x3b], // LZW code size, no data, trailer
  ], 'image/gif');
}

/**
 * A BMP with a 40-byte BITMAPINFOHEADER (int32 sizes; a negative height is
 * top-down), or with `core`, OS/2's 12-byte BITMAPCOREHEADER (uint16 sizes).
 */
export function bmpFlood(width, height, { core = false } = {}) {
  const dib = core
    ? [...int32LE(12), ...uint16LE(width), ...uint16LE(height), ...uint16LE(1), ...uint16LE(24)]
    : [...int32LE(40), ...int32LE(width), ...int32LE(height), ...uint16LE(1), ...uint16LE(24), ...new Array(24).fill(0)];
  return blob([ascii('BM'), int32LE(14 + dib.length), [0, 0, 0, 0], int32LE(14 + dib.length), dib], 'image/bmp');
}

/**
 * A JPEG whose frame header (SOF0) comes after `segments` full-size APP
 * segments (65,535 bytes each, like a large EXIF block or an ICC profile split
 * over several), so it sits past the probe's first 64 KB window.
 */
export function lateJpegFlood(width, height, { segments = 2 } = {}) {
  const app = new Uint8Array(2 + 65535);
  app.set([0xff, 0xe2, 0xff, 0xff]); // APP2, length 65,535 (its own 2 bytes included)
  return blob([
    [0xff, 0xd8], // SOI
    ...new Array(segments).fill(app),
    [0xff, 0xc0, 0x00, 0x11, 0x08, ...uint16BE(height), ...uint16BE(width), 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1], // SOF0
    [0xff, 0xd9], // EOI
  ], 'image/jpeg');
}
