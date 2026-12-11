/**
 * Importing `compresso.js/pool` must do nothing (PKG-03): no throw and no
 * worker URL built, so it loads in Node, Bun, Deno and in bundles without
 * `import.meta.url` (an esbuild IIFE). The worker URL is resolved inside
 * createPool() instead. Runs the real module, unmocked, in plain Node.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

/**
 * Swaps the global URL for one that records each attempt to resolve the
 * worker and then throws, as `new URL('./worker.js', undefined)` does in an
 * IIFE. Every other URL (the test runner builds its own) works as usual.
 */
function failWorkerUrls() {
  const attempts = [];
  vi.stubGlobal('URL', class extends URL {
    constructor(url, base) {
      if (String(url) === './worker.js') {
        attempts.push(url);
        throw new TypeError("Failed to construct 'URL': Invalid URL");
      }
      super(url, base);
    }
  });
  return attempts;
}

describe("importing 'compresso.js/pool'", () => {
  it('throws nothing and resolves no worker URL', async () => {
    const attempts = failWorkerUrls();
    const pool = await import('../src/pool.js');
    expect(typeof pool.createPool).toBe('function');
    expect(attempts).toEqual([]);
  });

  it('resolves no worker URL for a pool that has no workers to start', async () => {
    const attempts = failWorkerUrls();
    const { createPool } = await import('../src/pool.js');
    expect(createPool().stats().reason).toBe('workers-unsupported');
    expect(attempts).toEqual([]);
  });

  it('resolves the worker beside the pool module once createPool() starts workers', async () => {
    const urls = [];
    vi.stubGlobal('Worker', class { constructor(url) { urls.push(String(url)); } terminate() {} });
    vi.stubGlobal('OffscreenCanvas', class {});
    const { createPool } = await import('../src/pool.js');
    createPool({ size: 1 });
    expect(urls).toEqual([new URL('../src/worker.js', import.meta.url).href]);
  });
});
