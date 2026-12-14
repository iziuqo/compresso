import { beforeEach, describe, expect, it, vi } from 'vitest';

// Satisfies compress()'s environment guard: a canvas with a 2D context.
vi.stubGlobal('OffscreenCanvas', class { getContext() { return {}; } });

// A browser short of memory, as a low-memory Android phone is, can decode a
// large photo smaller than its header says (CMP-17). Mocking platform.js's
// decode() fakes that decoder; the canvas is a stand-in that holds any size.
vi.mock('../src/platform.js', () => ({
  decode: vi.fn(),
  encode: vi.fn(),
  ensureCapabilities: vi.fn().mockResolvedValue({ avif: false, webp: false }),
  capabilities: vi.fn(() => ({ avif: false, webp: false })),
  createCanvas: vi.fn(() => ({
    canvas: {},
    ctx: { drawImage() {}, fillRect() {}, clearRect() {}, getImageData: () => ({ data: [255, 255, 255, 255] }) },
  })),
}));

const { lateJpegFlood } = await import('./support/floods.js');
const { decode, encode } = await import('../src/platform.js');
const { compress } = await import('../src/compress.js');

/** A JPEG whose header says 8064 × 6048 (48.8 MP, under the limit), 128 KB of segments ahead of it. */
const photo = () => lateJpegFlood(8064, 6048);
const JPEG_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...new Array(996).fill(0)]);

beforeEach(() => {
  decode.mockReset();
  encode.mockReset();
  encode.mockImplementation(async () => new Blob([JPEG_BYTES], { type: 'image/jpeg' }));
});

describe('compress() — a photo decoded smaller than its header (CMP-17)', () => {
  it('reports the header\'s size as the original, so the downscale shows', async () => {
    decode.mockResolvedValue({ image: {}, width: 6048, height: 4536 });
    const result = await compress(photo(), { format: 'jpeg' });
    expect([result.originalWidth, result.originalHeight]).toEqual([8064, 6048]);
    expect([result.width, result.height]).toEqual([6048, 4536]);
  });

  it('turns the header to an EXIF-rotated decode first', async () => {
    decode.mockResolvedValue({ image: {}, width: 4536, height: 6048 });
    const result = await compress(photo(), { format: 'jpeg' });
    expect([result.originalWidth, result.originalHeight]).toEqual([6048, 8064]);
  });

  it('reports the header\'s size for a source that comes back untouched, too', async () => {
    decode.mockResolvedValue({ image: {}, width: 6048, height: 4536 });
    encode.mockImplementation(async () => new Blob([new Uint8Array(1_000_000)], { type: 'image/jpeg' }));
    const result = await compress(photo(), { format: 'jpeg' });
    expect(result.kept).toBe(true);
    expect([result.width, result.height, result.originalWidth, result.originalHeight]).toEqual([8064, 6048, 8064, 6048]);
  });

  it('keeps the decoded size when it is the header\'s', async () => {
    decode.mockResolvedValue({ image: {}, width: 8064, height: 6048 });
    const result = await compress(photo(), { format: 'jpeg' });
    expect([result.originalWidth, result.originalHeight, result.width, result.height]).toEqual([8064, 6048, 8064, 6048]);
  });

  it('keeps the decoded size of a URL source, which has no header read', async () => {
    decode.mockResolvedValue({ image: {}, width: 6048, height: 4536 });
    const result = await compress('https://example.com/photo.jpg', { format: 'jpeg' });
    expect([result.originalWidth, result.originalHeight]).toEqual([6048, 4536]);
  });
});
