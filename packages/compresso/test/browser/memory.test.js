/**
 * Nothing held after a job (D7, CMP-07): every bitmap the pipeline decodes is
 * closed and every canvas it draws on is emptied, when the job succeeds,
 * fails or is aborted, on the main thread and in pool workers. Left to the
 * garbage collector, a batch's bitmaps and canvases pile up past what iOS
 * Safari lets a page hold, and it reloads the page. In Chromium the heap is
 * also measured before and after a 40-photo batch.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cdp, server } from 'vitest/browser';
import { compress } from '../../src/compress.js';
import { createPool } from '../../src/pool.js';
import { fixture, generatedImage } from './support/fixtures.js';

const BATCH = 40;
let photos;

beforeAll(async () => {
  // Mixed sizes, so some photos step down by halves (resize.js) and some don't.
  photos = await Promise.all(Array.from({ length: BATCH }, (_, i) =>
    generatedImage(i % 4 ? 640 : 1600, i % 4 ? 480 : 1200, { seed: i + 1 })));
});

afterEach(() => vi.restoreAllMocks());

/** Every `<canvas>` the page makes from here on. */
function watchCanvases() {
  const canvases = [];
  const createElement = document.createElement;
  vi.spyOn(document, 'createElement').mockImplementation(function (name, ...rest) {
    const element = createElement.call(this, name, ...rest);
    if (String(name).toLowerCase() === 'canvas') canvases.push(element);
    return element;
  });
  return () => canvases.filter((canvas) => canvas.width * canvas.height > 0);
}

/** Awaits `job`, swallowing the failure it may be meant to hit: the result, or null. */
async function settle(job) {
  try {
    const result = await job;
    URL.revokeObjectURL(result.url);
    return result;
  } catch {
    return null;
  }
}

describe('compress() on the main thread frees what it drew', () => {
  it('leaves no canvas holding pixels after a batch, the format check\'s included', async () => {
    // The first compression in this file, so the format check runs inside
    // the watch too: each test file gets fresh modules, `src/` and `dist/` alike.
    const holdingPixels = watchCanvases();
    for (const [i, photo] of photos.entries()) {
      await settle(compress(photo, { maxWidth: i % 2 ? 320 : undefined, maxSizeMB: i % 3 ? undefined : 0.02 }));
    }
    expect(holdingPixels()).toEqual([]);
  // 40 photos take 6–11 s alone in CI's WebKit, and up to 18 s while
  // video.test.js runs its test encodes in the same engine at the same time.
  }, 30_000);

  it('frees them when a job fails after decoding, or is aborted', async () => {
    const holdingPixels = watchCanvases();
    // AVIF's header isn't probed, so the pixel cap trips only after decode.
    await expect(compress(await fixture('sample.avif'), { maxInputPixels: 100 })).rejects.toMatchObject({ kind: 'too-large' });
    const controller = new AbortController();
    const job = compress(photos[0], { signal: controller.signal, maxSizeMB: 0.01 });
    controller.abort();
    await expect(job).rejects.toMatchObject({ name: 'AbortError' });
    expect(holdingPixels()).toEqual([]);
  });

  it('closes the bitmap a HEIC decode hands it', async () => {
    const close = vi.spyOn(ImageBitmap.prototype, 'close');
    const result = await settle(compress(await fixture('sample.heic', { type: '' })));
    // Engines that decode HEIC natively (WebKit) make no bitmap on the page.
    if (result && server.browser !== 'webkit') expect(close).toHaveBeenCalled();
  });

  // 40 photos, each re-encoded down to its size target: past the default 15 s on CI's runners.
  it.runIf(server.browser === 'chromium')('returns the heap to within 10% of where it started after a 40-photo batch', { timeout: 90_000 }, async () => {
    const session = cdp();
    const heap = async () => {
      await session.send('HeapProfiler.collectGarbage');
      return (await session.send('Runtime.getHeapUsage')).usedSize;
    };
    // Warm up once, so the first-use costs (the codecs, the format check) aren't counted as held.
    await settle(compress(photos[0]));
    const before = await heap();
    for (const photo of photos) await settle(compress(photo, { maxSizeMB: 0.05 }));
    const after = await heap();
    console.log(`JS heap: ${(before / 1e6).toFixed(2)} MB before, ${(after / 1e6).toFixed(2)} MB after ${BATCH} photos`);
    expect(after).toBeLessThanOrEqual(before * 1.1);
  });
});

// Not on WebKit, as test/browser/pool.test.js: CI's Linux WebKit drops the
// browser connection under real pool load (_docs/CI_TESTBROWSER_WEBKIT_FLAKE_PLAN.md).
describe.skipIf(server.browser === 'webkit')('pool workers close every bitmap and empty every canvas', () => {
  const SIZE = 2;
  /** What each of the pool's workers still holds, as test/browser/support/memory-worker.js counts it. */
  async function held() {
    const channel = new BroadcastChannel('compresso-memory');
    const reports = [];
    const all = new Promise((resolve) => {
      channel.onmessage = ({ data }) => reports.push(data) === SIZE && resolve();
    });
    channel.postMessage('report');
    await all;
    channel.close();
    return reports.reduce((sum, report) => {
      for (const key in report) sum[key] = (sum[key] || 0) + report[key];
      return sum;
    }, {});
  }

  it('after a batch, a failure and an abort', async () => {
    const pool = createPool({ size: SIZE, workerUrl: new URL('./support/memory-worker.js', import.meta.url) });
    try {
      const results = await pool.compressMany(photos, { maxSizeMB: 0.05 });
      expect(results.filter((result) => result.status === 'rejected')).toEqual([]);
      await expect(pool.compress(await fixture('sample.avif'), { maxInputPixels: 100 })).rejects.toThrow();
      const controller = new AbortController();
      const job = pool.compress(photos[1], { signal: controller.signal, maxSizeMB: 0.01 });
      setTimeout(() => controller.abort(), 5);
      await settle(job);
      // The aborted job's worker finishes on its own; one more job per worker runs after it.
      await pool.compressMany(photos.slice(0, SIZE));

      const { bitmapsMade, bitmapsOpen, canvasesMade, canvasesHoldingPixels } = await held();
      expect(bitmapsMade).toBeGreaterThanOrEqual(BATCH + 1 + SIZE);
      expect(canvasesMade).toBeGreaterThanOrEqual(BATCH);
      expect({ bitmapsOpen, canvasesHoldingPixels }).toEqual({ bitmapsOpen: 0, canvasesHoldingPixels: 0 });
    } finally {
      pool.destroy();
    }
  });
});
