/**
 * `imagesToPdf()` end to end, in every engine: real photos compressed by the
 * core engine and written into one PDF, under a size limit. The file format
 * itself (offsets, orientation, rendering) is checked in Node by
 * test/pdf.test.js.
 */
import { describe, expect, it } from 'vitest';
import { imagesToPdf } from '../../src/pdf.js';
import { fixture, generatedImage } from './support/fixtures.js';

const MB = 1024 * 1024;
const text = async (blob) => new TextDecoder('latin1').decode(await blob.arrayBuffer());

describe('imagesToPdf', () => {
  it('writes one page per photo, in order, whatever their format', async () => {
    const photos = [await fixture('photo.jpg'), await fixture('sample.png'), await fixture('photo-gps.webp')];
    const pdf = await imagesToPdf(photos, { name: 'claim.pdf' });
    expect(pdf).toMatchObject({ pages: 3, missedTarget: false, size: pdf.blob.size });
    expect([pdf.file.name, pdf.file.type]).toEqual(['claim.pdf', 'application/pdf']);
    const body = await text(pdf.blob);
    expect(body.startsWith('%PDF-1.4')).toBe(true);
    expect(body).toContain('/Count 3');
    expect(body.match(/\/Filter \/DCTDecode/g)).toHaveLength(3);
  });

  it('keeps the whole PDF under maxSizeMB, sharing it across the photos', async () => {
    const photos = await Promise.all([1, 2, 3].map((seed) => generatedImage(2400, 1800, { seed })));
    const total = photos.reduce((sum, photo) => sum + photo.size, 0);
    const maxSizeMB = total / 4 / MB;
    const pdf = await imagesToPdf(photos, { maxSizeMB });
    expect(pdf.missedTarget).toBe(false);
    expect(pdf.size).toBeLessThanOrEqual(maxSizeMB * MB);
    expect(pdf.pages).toBe(3);
  });

  it('says so when even the smallest photos miss maxSizeMB', async () => {
    const pdf = await imagesToPdf([await generatedImage(2400, 1800)], { maxSizeMB: 0.001 });
    expect(pdf.missedTarget).toBe(true);
    expect(pdf.pages).toBe(1);
  });

  it('reports progress that rises and ends at 1', async () => {
    const seen = [];
    await imagesToPdf([await fixture('sample.jpg'), await fixture('sample.png')], { onProgress: (p) => seen.push(p) });
    expect(seen.at(-1)).toBe(1);
    expect(seen).toEqual([...seen].sort((a, b) => a - b));
  });

  it('refuses an animation, which a page cannot hold as a still photo', async () => {
    await expect(imagesToPdf([await fixture('animated.gif')])).rejects.toThrow(/still photos: image 1 is animated/);
  });

  it('refuses bad input up front', async () => {
    await expect(imagesToPdf([])).rejects.toThrow(TypeError);
    await expect(imagesToPdf([await fixture('sample.jpg')], { pageSize: 'a3' })).rejects.toThrow(RangeError);
  });

  it('stops with an AbortError when cancelled', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(imagesToPdf([await fixture('sample.jpg')], { signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });
  });
});
