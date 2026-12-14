import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { isAnimated, isTruncated, probeDimensions, readBytes, sniffFormat } from '../src/probe.js';
import { bmpFlood, gifFlood, lateJpegFlood } from './support/floods.js';

const ASSETS_DIR = fileURLToPath(new URL('../../../_assets', import.meta.url));
const hasCorpus = existsSync(ASSETS_DIR);

function blobOf(path, type) {
  return new Blob([readFileSync(path)], { type });
}

function filesIn(dir) {
  return readdirSync(dir).filter((name) => !name.startsWith('.'));
}

describe('probeDimensions — synthetic fixtures (always run, no corpus needed)', () => {
  it('reads a PNG IHDR chunk', async () => {
    const png = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, // signature
      0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52, // length + "IHDR"
      0x00, 0x00, 0x01, 0x90, // width = 400
      0x00, 0x00, 0x00, 0xc8, // height = 200
    ]);
    await expect(probeDimensions(new Blob([png]))).resolves.toEqual({ width: 400, height: 200 });
  });

  it('reads a JPEG SOF0 marker past a leading APP0 segment', async () => {
    // SOI, APP0 (16-byte segment, contents irrelevant), SOF0 declaring 300x150.
    const jpeg = new Uint8Array([
      0xff, 0xd8, // SOI
      0xff, 0xe0, 0x00, 0x10, ...new Array(14).fill(0), // APP0, length 16
      0xff, 0xc0, 0x00, 0x0b, // SOF0, length 11
      0x08, // precision
      0x00, 0x96, // height = 150
      0x01, 0x2c, // width = 300
      0x03, // component count (irrelevant beyond this point)
    ]);
    await expect(probeDimensions(new Blob([jpeg]))).resolves.toEqual({ width: 300, height: 150 });
  });

  it('reads a lossy (VP8) WebP header', async () => {
    const b = new Uint8Array(30);
    b.set([0x52, 0x49, 0x46, 0x46], 0); // "RIFF"
    b.set([0x57, 0x45, 0x42, 0x50], 8); // "WEBP"
    b.set([0x56, 0x50, 0x38, 0x20], 12); // "VP8 "
    // 14-bit width/height, little-endian, at offsets 26/28.
    b[26] = 100 & 0xff; b[27] = (100 >> 8) & 0x3f;
    b[28] = 50 & 0xff; b[29] = (50 >> 8) & 0x3f;
    await expect(probeDimensions(new Blob([b]))).resolves.toEqual({ width: 100, height: 50 });
  });

  it('reads a lossless (VP8L) WebP header', async () => {
    const b = new Uint8Array(30); // probeWebp requires 30 bytes for any sub-format
    b.set([0x52, 0x49, 0x46, 0x46], 0);
    b.set([0x57, 0x45, 0x42, 0x50], 8);
    b.set([0x56, 0x50, 0x38, 0x4c], 12); // "VP8L"
    // width-1 (14 bits) | height-1 (14 bits) | alpha (1) | version (3), packed LE across 4 bytes.
    const widthLess1 = 639; // width 640
    const heightLess1 = 479; // height 480
    const packed = (widthLess1 & 0x3fff) | ((heightLess1 & 0x3fff) << 14);
    b[21] = packed & 0xff;
    b[22] = (packed >> 8) & 0xff;
    b[23] = (packed >> 16) & 0xff;
    b[24] = (packed >> 24) & 0xff;
    await expect(probeDimensions(new Blob([b]))).resolves.toEqual({ width: 640, height: 480 });
  });

  it('reads an extended (VP8X) WebP header', async () => {
    const b = new Uint8Array(30);
    b.set([0x52, 0x49, 0x46, 0x46], 0);
    b.set([0x57, 0x45, 0x42, 0x50], 8);
    b.set([0x56, 0x50, 0x38, 0x58], 12); // "VP8X"
    const widthLess1 = 1919; // width 1920
    const heightLess1 = 1079; // height 1080
    b[24] = widthLess1 & 0xff; b[25] = (widthLess1 >> 8) & 0xff; b[26] = (widthLess1 >> 16) & 0xff;
    b[27] = heightLess1 & 0xff; b[28] = (heightLess1 >> 8) & 0xff; b[29] = (heightLess1 >> 16) & 0xff;
    await expect(probeDimensions(new Blob([b]))).resolves.toEqual({ width: 1920, height: 1080 });
  });

  it('declares an oversized PNG so the caller can reject it', async () => {
    // 20000x20000 = 400 MP, well past the library's 100 MP default — the point of
    // the probe is that this is detectable from 24 bytes, no decode required.
    const png = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
      0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
      0x00, 0x00, 0x4e, 0x20, // width = 20000
      0x00, 0x00, 0x4e, 0x20, // height = 20000
    ]);
    const dims = await probeDimensions(new Blob([png]));
    expect(dims.width * dims.height).toBeGreaterThan(100_000_000);
  });

  it('returns null for bytes that match none of the three formats', async () => {
    await expect(probeDimensions(new Blob([new Uint8Array([1, 2, 3, 4, 5])]))).resolves.toBeNull();
  });

  it('returns null for a PNG signature with no IHDR following it', async () => {
    const truncated = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    await expect(probeDimensions(new Blob([truncated]))).resolves.toBeNull();
  });

  it('never throws on an empty blob', async () => {
    await expect(probeDimensions(new Blob([]))).resolves.toBeNull();
  });
});

describe('readBytes — Safari 13.1 has no Blob.arrayBuffer', () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

  it('reads the first bytes with Blob.arrayBuffer', async () => {
    await expect(readBytes(new Blob([png]), 4)).resolves.toEqual(png.subarray(0, 4));
  });

  it('reads the same bytes through Response where Blob.arrayBuffer is missing', async () => {
    const native = Object.getOwnPropertyDescriptor(Blob.prototype, 'arrayBuffer');
    delete Blob.prototype.arrayBuffer;
    try {
      await expect(readBytes(new Blob([png]), 4)).resolves.toEqual(png.subarray(0, 4));
      await expect(sniffFormat(new Blob([png]))).resolves.toBe('png');
    } finally {
      Object.defineProperty(Blob.prototype, 'arrayBuffer', native);
    }
  });
});

describe('probeDimensions — GIF, BMP and late JPEG headers (D6, COR-09)', () => {
  const fixture = (name) => new Blob([readFileSync(new URL(`fixtures/${name}`, import.meta.url))]);
  const { files } = JSON.parse(readFileSync(new URL('fixtures/manifest.json', import.meta.url)));
  const sizeOf = (name) => {
    const { width, height } = files.find((entry) => entry.file === name);
    return { width, height };
  };

  it('reads a GIF\'s logical screen', async () => {
    await expect(probeDimensions(gifFlood(60000, 50000))).resolves.toEqual({ width: 60000, height: 50000 });
    await expect(probeDimensions(fixture('photo.gif'))).resolves.toEqual(sizeOf('photo.gif'));
    await expect(probeDimensions(fixture('animated.gif'))).resolves.toEqual(sizeOf('animated.gif'));
  });

  it('widens a GIF to a first frame that overflows its tiny screen', async () => {
    const flood = gifFlood(40000, 30000, { screen: [1, 1], left: 100, top: 50 });
    await expect(probeDimensions(flood)).resolves.toEqual({ width: 40100, height: 30050 });
  });

  it('reads a BMP\'s info header, a negative (top-down) height as its size', async () => {
    await expect(probeDimensions(bmpFlood(30000, 20000))).resolves.toEqual({ width: 30000, height: 20000 });
    await expect(probeDimensions(bmpFlood(30000, -20000))).resolves.toEqual({ width: 30000, height: 20000 });
  });

  it('reads an OS/2 BMP\'s core header', async () => {
    await expect(probeDimensions(bmpFlood(640, 480, { core: true }))).resolves.toEqual({ width: 640, height: 480 });
  });

  it('follows a JPEG\'s segments past the first 64 KB to its frame header', async () => {
    for (const segments of [1, 2, 10]) {
      await expect(probeDimensions(lateJpegFlood(20000, 15000, { segments })), `${segments}`).resolves.toEqual({ width: 20000, height: 15000 });
    }
  });

  it('gives up on a JPEG whose frame header is past its bounded read', async () => {
    await expect(probeDimensions(lateJpegFlood(20000, 15000, { segments: 200 }))).resolves.toBeNull();
  });

  it('returns null for a JPEG cut off inside its segments', async () => {
    const bytes = new Uint8Array(await lateJpegFlood(20000, 15000).arrayBuffer());
    await expect(probeDimensions(new Blob([bytes.subarray(0, 100_000)]))).resolves.toBeNull();
  });

  it('still reads a real photo at its stored size', async () => {
    await expect(probeDimensions(fixture('photo.jpg'))).resolves.toEqual(sizeOf('photo.jpg'));
  });
});

describe('sniffFormat — what the bytes are, whatever their label says (COR-02)', () => {
  const ascii = (text) => [...text].map((c) => c.charCodeAt(0));
  const blob = (...bytes) => new Blob([new Uint8Array(bytes.flat())], { type: 'image/avif' });
  // An ftyp box: its size, the major brand, a minor version, then the compatible brands.
  const ftyp = (major, ...compatible) => blob([0, 0, 0, 16 + 4 * compatible.length], ascii('ftyp'), ascii(major), [0, 0, 0, 0], ...compatible.map(ascii));

  it('names each format by its magic numbers', async () => {
    await expect(sniffFormat(blob([0xff, 0xd8, 0xff, 0xe0]))).resolves.toBe('jpeg');
    await expect(sniffFormat(blob([0x89], ascii('PNG\r\n\x1a\n')))).resolves.toBe('png');
    await expect(sniffFormat(blob(ascii('GIF89a')))).resolves.toBe('gif');
    await expect(sniffFormat(blob(ascii('RIFF'), [0x24, 0, 0, 0], ascii('WEBPVP8 ')))).resolves.toBe('webp');
  });

  it('tells AVIF from HEIC by the ftyp brands', async () => {
    await expect(sniffFormat(ftyp('avif', 'mif1', 'miaf'))).resolves.toBe('avif');
    await expect(sniffFormat(ftyp('avis'))).resolves.toBe('avif');
    await expect(sniffFormat(ftyp('heic'))).resolves.toBe('heic');
    await expect(sniffFormat(ftyp('hevc'))).resolves.toBe('heic');
    await expect(sniffFormat(ftyp('mif1', 'heic'))).resolves.toBe('heic');
  });

  it('finds an AVIF brand anywhere in the ftyp box, not just the first few', async () => {
    await expect(sniffFormat(ftyp('mif1', 'miaf', 'MA1B', 'iso8', 'avif'))).resolves.toBe('avif');
  });

  it('reads no brands past the ftyp box', async () => {
    const box = await ftyp('isom', 'iso2').arrayBuffer();
    const next = new Uint8Array([0, 0, 0, 16, ...ascii('free'), ...ascii('heicavif')]);
    await expect(sniffFormat(new Blob([box, next]))).resolves.toBeNull();
  });

  it('does not take another ISOBMFF file, such as an MP4, for an image', async () => {
    const mp4 = blob([0, 0, 0, 0x18], ascii('ftypisom'), [0, 0, 2, 0], ascii('isomiso2'));
    await expect(sniffFormat(mp4)).resolves.toBeNull();
  });

  it('returns null for bytes it does not know, and for nothing at all', async () => {
    await expect(sniffFormat(blob(ascii('<svg xmlns')))).resolves.toBeNull();
    await expect(sniffFormat(new Blob([]))).resolves.toBeNull();
    await expect(sniffFormat(blob(ascii('RIFF'), [0, 0, 0, 0], ascii('WAVE')))).resolves.toBeNull();
  });
});

describe('isAnimated — more than one frame, read from headers (COR-16)', () => {
  const fixture = (name) => new Blob([readFileSync(new URL(`fixtures/${name}`, import.meta.url))]);
  const animated = async (name) => isAnimated(fixture(name), (await sniffFormat(fixture(name))));

  it('finds the frames of an animated GIF, APNG and animated WebP', async () => {
    for (const name of ['animated.gif', 'animated.png', 'animated.webp']) {
      await expect(animated(name), name).resolves.toBe(true);
    }
  });

  it('never takes a still image for an animation', async () => {
    // photo-gps.webp is an extended WebP (VP8X) too, for its EXIF.
    for (const name of ['photo.gif', 'sample.png', 'photo-gps.webp', 'photo.jpg', 'sample.avif', 'vector.svg']) {
      await expect(animated(name), name).resolves.toBe(false);
    }
  });

  it('counts a GIF\'s frames, so one that plays once, with no loop extension, is animated too', async () => {
    const bytes = new Uint8Array(await fixture('animated.gif').arrayBuffer());
    const loop = new TextDecoder('latin1').decode(bytes).indexOf('NETSCAPE2.0') - 3; // 0x21 0xFF 0x0B, then the name
    expect(loop).toBeGreaterThan(0);
    // The loop extension: its 3-byte header, an 11-byte name, a 4-byte sub-block and a terminator.
    const once = new Blob([bytes.subarray(0, loop), bytes.subarray(loop + 19)]);
    expect(new TextDecoder('latin1').decode(await once.arrayBuffer())).not.toContain('NETSCAPE');
    await expect(isAnimated(once, 'gif')).resolves.toBe(true);
  });

  it('finds an APNG\'s frames past a large chunk ahead of them, such as a colour profile', async () => {
    const png = new Uint8Array(await fixture('animated.png').arrayBuffer());
    const ihdrEnd = 8 + 12 + 13;
    const text = new Uint8Array(12 + 70_000);
    text.set([0, 0x01, 0x11, 0x70], 0); // 70,000 bytes of data
    text.set([...'tEXt'].map((c) => c.charCodeAt(0)), 4);
    const big = new Blob([png.subarray(0, ihdrEnd), text, png.subarray(ihdrEnd)]);
    await expect(isAnimated(big, 'png')).resolves.toBe(true);
  });

  it('stops at a truncated file instead of reading past its end', async () => {
    const bytes = new Uint8Array(await fixture('animated.gif').arrayBuffer());
    await expect(isAnimated(new Blob([bytes.subarray(0, 40)]), 'gif')).resolves.toBe(false);
    await expect(isAnimated(new Blob([bytes.subarray(0, 6)]), 'gif')).resolves.toBe(false);
    await expect(isAnimated(new Blob([]), 'png')).resolves.toBe(false);
  });
});

describe('isTruncated — a file that stops before its end (COR-07)', () => {
  const fixture = (name) => new Uint8Array(readFileSync(new URL(`fixtures/${name}`, import.meta.url)));
  const truncated = (...parts) => isTruncated(new Blob(parts));
  const COMPLETE = ['photo.jpg', 'photo-gps.jpg', 'orientation-6.jpg', 'sample.png', 'animated.png', 'photo-gps.webp', 'sample.avif', 'photo.gif', 'vector.svg'];

  it('passes every complete fixture', async () => {
    for (const name of COMPLETE) await expect(truncated(fixture(name)), name).resolves.toBe(false);
  });

  it('refuses the truncated JPEG fixture, and JPEG, PNG and WebP cut anywhere after their header', async () => {
    await expect(truncated(fixture('photo-truncated.jpg'))).resolves.toBe(true);
    for (const name of ['photo.jpg', 'sample.png', 'photo-gps.webp']) {
      const bytes = fixture(name);
      for (const share of [0.1, 0.5, 0.99]) {
        await expect(truncated(bytes.subarray(0, Math.floor(bytes.length * share))), `${name} at ${share}`).resolves.toBe(true);
      }
    }
  });

  it('passes a JPEG with data after its EOI, as a Motion Photo carries its video', async () => {
    const video = new Uint8Array(200_000).map((_, i) => (i * 31) % 251);
    await expect(truncated(fixture('photo.jpg'), video)).resolves.toBe(false);
  });

  it('leaves bytes it cannot walk to the decoder', async () => {
    await expect(truncated(new Uint8Array([0xff, 0xd8, 0x00, 0x00, 0x00, 0x00]))).resolves.toBe(false);
    await expect(truncated(new Uint8Array(512).fill(7))).resolves.toBe(false);
  });
});

describe.skipIf(!hasCorpus)('probeDimensions — real corpus (_assets/, local-only)', () => {
  it('recognizes every real JPEG with plausible, non-oversized dimensions', async () => {
    const dir = fileURLToPath(new URL('../../../_assets/jpg', import.meta.url));
    for (const name of filesIn(dir)) {
      const dims = await probeDimensions(blobOf(`${dir}/${name}`, 'image/jpeg'));
      expect(dims, `${name} should be recognized as a JPEG`).not.toBeNull();
      expect(dims.width, name).toBeGreaterThan(0);
      expect(dims.height, name).toBeGreaterThan(0);
      expect(dims.width * dims.height, `${name} must not false-positive as oversized`).toBeLessThan(100_000_000);
    }
  });

  it('recognizes every real PNG with plausible, non-oversized dimensions', async () => {
    const dir = fileURLToPath(new URL('../../../_assets/png', import.meta.url));
    for (const name of filesIn(dir)) {
      const dims = await probeDimensions(blobOf(`${dir}/${name}`, 'image/png'));
      expect(dims, `${name} should be recognized as a PNG`).not.toBeNull();
      expect(dims.width, name).toBeGreaterThan(0);
      expect(dims.height, name).toBeGreaterThan(0);
      expect(dims.width * dims.height, `${name} must not false-positive as oversized`).toBeLessThan(100_000_000);
    }
  });

  it('reads the known-good EXIF fixture at its stored (pre-rotation) resolution', async () => {
    // Documented in PWA_PLAN.md §14: stored 1280x768, Orientation 6, displayed
    // upright as 768x1280 only after the *decoder* applies the rotation — the raw
    // SOF marker this probe reads always reports the stored, unrotated values.
    const dir = fileURLToPath(new URL('../../../_assets/jpg', import.meta.url));
    const dims = await probeDimensions(blobOf(`${dir}/exif-orient-6.jpg`, 'image/jpeg'));
    expect(dims).toEqual({ width: 1280, height: 768 });
  });
});
