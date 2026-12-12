import { describe, expect, it, vi } from 'vitest';
import { server } from 'vitest/browser';
import { createPool, isPoolSupported } from '../../src/pool.js';
import { compress, compressMany, compressMultiple } from '../../src/index.js';
import { FIXTURES, fixture } from './support/fixtures.js';
import { expectHonestResult } from './support/honest.js';

/**
 * This whole file, WebKit only: GitHub Actions' Linux WebKit build
 * intermittently drops the browser connection partway through this file
 * specifically (Vitest reports "Browser connection was closed... Was the
 * page closed unexpectedly?" / "[birpc] rpc is closed"), not a failing
 * assertion — every test that gets to run passes. Non-deterministic (same
 * commit, same dependency versions: one CI run finishes clean in ~7s,
 * another hangs ~20-30s then dies), and this is the heaviest file in the
 * suite (real OS worker threads up to size 4, real OffscreenCanvas/Canvas
 * rendering), on a shared 2-vCPU runner running all three engines
 * concurrently — consistent with CI-infra resource contention, not a
 * compresso.js defect. Chromium and Firefox aren't affected and keep full
 * coverage. See _docs/CI_TESTBROWSER_WEBKIT_FLAKE_PLAN.md for the
 * investigation and root-cause options; this skip is the immediate
 * unblock, not the real fix.
 */
const skipOnWebKit = server.browser === 'webkit';

/**
 * A larger, non-trivial-to-encode synthetic image — the committed fixtures
 * are tiny (64×64) so real per-job work is dwarfed by worker-spawn/postMessage
 * overhead, which would make a timing comparison meaningless (and, per the
 * plan's §6.1.3, a small enough batch can legitimately be *slower* through
 * the pool — that's a real finding, not something to paper over with a
 * misleadingly tiny workload).
 */
async function generateSyntheticImage(size = 800) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const gradient = ctx.createLinearGradient(0, 0, size, size);
  gradient.addColorStop(0, '#ff0000');
  gradient.addColorStop(0.5, '#00ff00');
  gradient.addColorStop(1, '#0000ff');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, size, size);
  for (let i = 0; i < 500; i++) {
    ctx.fillStyle = `hsl(${Math.floor(Math.random() * 360)}, 100%, 50%)`;
    ctx.fillRect(Math.random() * size, Math.random() * size, 6, 6);
  }
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
}

describe.skipIf(skipOnWebKit)('createPool() — real engine, committed fixtures', () => {
  it('compresses via a real worker, respecting the never-bigger guarantee', async () => {
    expect(isPoolSupported()).toBe(true); // sanity: this whole suite assumes a real engine
    const pool = createPool({ size: 2 });
    try {
      const file = await fixture('sample.jpg');
      const result = await pool.compress(file, { format: 'auto' });
      expect(result.originalWidth).toBe(64);
      expect(result.originalHeight).toBe(64);
      expect(result.compressedSize).toBeGreaterThan(0);
      expect(result.compressedSize).toBeLessThanOrEqual(result.originalSize);
      expect(result.file).toBeInstanceOf(File);
      expect(result.url).toMatch(/^blob:/);
      await expectHonestResult(result, file);
    } finally {
      pool.destroy();
    }
  });

  // Workers never import the codec: one that can't read a HEIC natively asks
  // the page, which decodes it with the app's own heic-to and transfers the
  // bitmap (B8). That also means no dynamic import runs inside a worker, so
  // this runs under Vitest's dev server, which breaks those
  // (https://github.com/vitest-dev/vitest/issues/6552).
  it('decodes HEIC input through a real worker, the page decoding where the worker natively can\'t', async () => {
    const pool = createPool({ size: 1 });
    try {
      const file = await fixture('sample.heic', { type: '' }); // no MIME — matches a typical iPhone upload
      const result = await pool.compress(file, { format: 'auto' });
      expect(result.originalWidth).toBe(64);
      expect(result.originalHeight).toBe(64);
      expect(result.compressedSize).toBeGreaterThan(0);
      await expectHonestResult(result, file);
    } finally {
      pool.destroy();
    }
  });

  it('a corrupt HEIC rejects with what heic-to said, on the page and through a worker', async () => {
    // A HEIC ftyp box and nothing decodable: heic-to rejects with a bare string.
    const head = new Uint8Array(64);
    head.set([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63]);
    const file = new File([head], 'broken.heic', { type: 'image/heic' });
    await expect(compress(file)).rejects.toThrow(/^HEIC decoding failed: \S/);
    const pool = createPool({ size: 1 });
    try {
      await expect(pool.compress(file)).rejects.toThrow(/^HEIC decoding failed: \S/);
    } finally {
      pool.destroy();
    }
  });

  it('compressMany() through a real pool: Promise.allSettled shape, all fulfilled', async () => {
    const pool = createPool({ size: 2 });
    try {
      const jpg = await fixture('sample.jpg');
      const png = await fixture('sample.png');
      const results = await pool.compressMany([jpg, png]);
      expect(results).toHaveLength(2);
      for (const [i, r] of results.entries()) {
        expect(r.status).toBe('fulfilled');
        expect(r.value.compressedSize).toBeGreaterThan(0);
        await expectHonestResult(r.value, [jpg, png][i]);
      }
    } finally {
      pool.destroy();
    }
  });

  it('reports per-file batch progress while running through real workers', async () => {
    const pool = createPool({ size: 2 });
    try {
      const jpg = await fixture('sample.jpg');
      const events = [];
      const results = await pool.compressMany([jpg, jpg], {}, (e) => events.push(e));
      for (const r of results) await expectHonestResult(r.value, jpg);
      expect(events.length).toBeGreaterThan(0);
      expect(events.every((e) => e.totalFiles === 2 && e.fileIndex < 2)).toBe(true);
      expect(events.at(-1).overallProgress).toBeCloseTo(1, 1);
    } finally {
      pool.destroy();
    }
  });
});

describe.skipIf(skipOnWebKit)('createPool() — clear states, real workers', () => {
  /** A real FileList, as `input.files` gives one. */
  const fileList = (files) => {
    const transfer = new DataTransfer();
    for (const file of files) transfer.items.add(file);
    return transfer.files;
  };

  it('compressMany() takes input.files as it is, on the pool and on the main entry', async () => {
    const jpeg = await fixture('sample.jpg');
    const png = await fixture('sample.png');
    const pool = createPool({ size: 2 });
    try {
      for (const results of [await pool.compressMany(fileList([jpeg, png])), await compressMany(fileList([jpeg, png]))]) {
        expect(results.map((r) => r.status)).toEqual(['fulfilled', 'fulfilled']);
        await expectHonestResult(results[1].value, png);
      }
    } finally {
      pool.destroy();
    }
  });

  it('a React StrictMode double mount (create, destroy, create) leaves no pending promise', async () => {
    const file = await fixture('sample.jpg');
    const first = createPool({ size: 1 });
    const firstJob = first.compress(file);
    first.destroy();
    const second = createPool({ size: 1 });
    try {
      await expect(firstJob).rejects.toMatchObject({ kind: 'aborted' });
      await expect(first.compress(file)).rejects.toMatchObject({ kind: 'destroyed' });
      await expectHonestResult(await second.compress(file), file);
    } finally {
      second.destroy();
    }
  });
});

describe.skipIf(skipOnWebKit)('createPool() — the committed corpus, as on the main thread', () => {
  const files = Object.keys(FIXTURES).filter((file) => file !== 'pixel-flood.png');

  it('gives an honest result for every fixture through real workers', async () => {
    const pool = createPool({ size: 2 });
    try {
      const sources = await Promise.all(files.map((file) => fixture(file)));
      const results = await pool.compressMany(sources);
      for (const [i, outcome] of results.entries()) {
        // Whether a truncated JPEG is refused depends on the engine's decoder
        // today, and COR-07 tracks it (findings.test.js). Here, whatever
        // comes back must be honest.
        if (files[i] !== 'photo-truncated.jpg') expect(outcome.status, files[i]).toBe('fulfilled');
        if (outcome.value) await expectHonestResult(outcome.value, sources[i]);
      }
    } finally {
      pool.destroy();
    }
  });
});

describe.skipIf(skipOnWebKit)('createPool() — actually parallelizes', () => {
  it('more than one worker is genuinely busy at the same time', async () => {
    const pool = createPool({ size: 4 });
    try {
      const file = await fixture('sample.jpg');
      const jobs = [pool.compress(file), pool.compress(file), pool.compress(file), pool.compress(file)];
      // A tiny fixture compresses in single-digit milliseconds — well under
      // vi.waitFor's default ~50ms poll interval, which would otherwise only
      // ever sample before dispatch and after completion, never catching the
      // real (but brief) busy window in between. Poll tightly instead.
      await vi.waitFor(() => expect(pool.stats().busy).toBeGreaterThan(1), { timeout: 5000, interval: 2 });
      for (const result of await Promise.all(jobs)) await expectHonestResult(result, file);
    } finally {
      pool.destroy();
    }
  });

  // retry: 2 — a shared CI runner's 2 vCPUs contending across 4 workers can
  // occasionally make one run's wall-clock margin noisy (observed once:
  // 976ms vs. a 901ms bound); a real regression (the pool being *reliably*
  // much slower, not just a few percent over budget on a noisy run) still
  // fails every attempt. This retries CI infrastructure noise, not logic.
  it('a real batch through the pool is not slower than the same batch run serially (timing smoke test)', { retry: 2 }, async () => {
    const blob = await generateSyntheticImage(800);
    const files = Array.from({ length: 6 }, (_, i) => new File([blob], `big-${i}.png`, { type: 'image/png' }));

    const serialStart = performance.now();
    await compressMultiple(files);
    const serialMs = performance.now() - serialStart;

    const pool = createPool({ size: 4 });
    try {
      const parallelStart = performance.now();
      await pool.compressMany(files);
      const parallelMs = performance.now() - parallelStart;
      // A generous margin, deliberately — this is a smoke test confirming
      // parallelism isn't *actively harmful*, not a precise speedup claim.
      // Real multipliers, across real device classes, are §6's job, backed
      // by actual measurement, not asserted here from one CI run.
      expect(parallelMs).toBeLessThan(serialMs * 1.15);
    } finally {
      pool.destroy();
    }
  });

  // Single-image cold vs. warm pool cost — motivated by a real product question
  // (compresso-app's src/state/queue.ts keeps one dedicated, lazily-created,
  // session-long single-worker pool for live preview instead of using the
  // main thread directly). A pool pays its worker-spawn cost once, on the
  // pool's FIRST compress() call ("cold"); every call after that on the same
  // pool ("warm") only pays postMessage marshaling. If that's true, warm
  // should never cost meaningfully more than cold. Also logs the main-thread
  // direct cost for visibility — not asserted against, since direct-vs-pool
  // for one moderate image can legitimately go either way depending on the
  // machine, and asserting on that would be exactly the kind of unfalsifiable
  // claim this project's own culture rejects (see the never-executed §6
  // benchmark plan in _docs/LIB_V1_WORKERS_PLAN.md). retry: 2 / generous
  // margin for the same shared-CI-runner-noise reason as the test above.
  it('single image: a warm pool is no slower than a freshly-spawned one (cold vs. warm smoke test)', { retry: 2 }, async () => {
    const blob = await generateSyntheticImage(1200);
    const freshFile = () => new File([blob], 'single.png', { type: 'image/png' });

    const directStart = performance.now();
    await compress(freshFile());
    const directMs = performance.now() - directStart;

    const pool = createPool({ size: 1 });
    try {
      const coldStart = performance.now();
      await pool.compress(freshFile());
      const coldMs = performance.now() - coldStart;

      const warmStart = performance.now();
      await pool.compress(freshFile());
      const warmMs = performance.now() - warmStart;

      console.log(`single-image pool overhead — direct=${directMs.toFixed(1)}ms cold-pool=${coldMs.toFixed(1)}ms warm-pool=${warmMs.toFixed(1)}ms`);
      expect(warmMs).toBeLessThan(coldMs * 1.1);
    } finally {
      pool.destroy();
    }
  });
});

describe.skipIf(skipOnWebKit)('createPool() — cancellation actually stops work', () => {
  it('an aborted in-flight job rejects and frees its worker promptly', async () => {
    const pool = createPool({ size: 1 });
    try {
      const blob = await generateSyntheticImage(800);
      const file = new File([blob], 'big.png', { type: 'image/png' });
      const controller = new AbortController();

      const promise = pool.compress(file, { signal: controller.signal });
      await vi.waitFor(() => expect(pool.stats().busy).toBe(1), { interval: 2 });
      controller.abort();

      await expect(promise).rejects.toMatchObject({ kind: 'aborted' });
      await vi.waitFor(() => expect(pool.stats()).toMatchObject({ busy: 0, queued: 0 }), { interval: 2 });

      // The slot must actually be usable again, not just numerically "free".
      const next = await pool.compress(file);
      expect(next.compressedSize).toBeGreaterThan(0);
      await expectHonestResult(next, file);
    } finally {
      pool.destroy();
    }
  });
});

describe.skipIf(skipOnWebKit)('createPool() — a real per-job timeout recovers structurally', () => {
  it('rejects with kind: timeout and replaces the worker', async () => {
    const pool = createPool({ size: 1, timeoutMs: 1 }); // guaranteed to fire before any real decode/encode
    try {
      const file = await fixture('sample.jpg');
      await expect(pool.compress(file)).rejects.toMatchObject({ kind: 'timeout' });
      await vi.waitFor(() => expect(pool.stats()).toMatchObject({ size: 1, busy: 0 }), { interval: 2 });
      expect(pool.stats().recoveries).toBeGreaterThanOrEqual(1);
    } finally {
      pool.destroy();
    }
  });
});

describe.skipIf(skipOnWebKit)('createPool() — fallback path, forced', () => {
  it('produces correct results with Worker/OffscreenCanvas support forced off', async () => {
    const realOffscreenCanvas = globalThis.OffscreenCanvas;
    delete globalThis.OffscreenCanvas;
    try {
      expect(isPoolSupported()).toBe(false);
      const pool = createPool();
      expect(pool.stats()).toEqual({ size: 0, busy: 0, queued: 0, recoveries: 0, mode: 'main-thread', reason: 'workers-unsupported' });

      const file = await fixture('sample.jpg');
      const result = await pool.compress(file, { format: 'auto' });
      expect(result.compressedSize).toBeGreaterThan(0);
      expect(result.compressedSize).toBeLessThanOrEqual(result.originalSize);
      await expectHonestResult(result, file);

      const batch = await pool.compressMany([file, file]);
      expect(batch.every((r) => r.status === 'fulfilled')).toBe(true);
      for (const r of batch) await expectHonestResult(r.value, file);
    } finally {
      globalThis.OffscreenCanvas = realOffscreenCanvas;
    }
  });
});
