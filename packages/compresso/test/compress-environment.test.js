import { afterEach, describe, expect, it, vi } from 'vitest';
import { compress } from '../src/compress.js';
import { decodeHeic } from '../src/heic.js';

const NEEDS_A_BROWSER = /requires a browser or Web Worker environment/;

afterEach(() => {
  vi.unstubAllGlobals();
});

// Deliberately no stubs, no mocks: this is what a plain Node.js process (or a
// framework's SSR pass) actually looks like — neither `Image` nor
// `OffscreenCanvas` exists as a global.
describe('compress() — non-browser environment guard', () => {
  it('throws a clear, actionable error instead of failing deep in the pipeline', async () => {
    await expect(compress(new Blob([new Uint8Array([1, 2, 3])]))).rejects.toThrow(NEEDS_A_BROWSER);
  });
});

describe('decodeHeic() — the same guard (PKG-12)', () => {
  it('rejects with the same error, before loading the codec, which in Node throws "Worker is not defined"', async () => {
    await expect(decodeHeic(new Blob([new Uint8Array([1, 2, 3])]))).rejects.toThrow(NEEDS_A_BROWSER);
  });
});

/**
 * A DOM emulation's globals, as tests see them without installing it: jsdom
 * and happy-dom both define `Image`, `document` and `<canvas>`, but with no
 * canvas backend `getContext('2d')` gives nothing (jsdom: `undefined` after a
 * "Not implemented" message; happy-dom: `null`). Neither package is a
 * dependency, so their globals are simulated (CMP-11).
 */
function emulateDom(context) {
  vi.stubGlobal('Image', class {});
  vi.stubGlobal('window', globalThis);
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => context }) });
}

describe('compress() — DOM emulations without a canvas (CMP-11)', () => {
  it('jsdom gets the clear "needs a browser" error', async () => {
    emulateDom(undefined);
    await expect(compress(new Blob([new Uint8Array([1, 2, 3])]))).rejects.toThrow(/jsdom or happy-dom/);
  });

  it('happy-dom gets it too, an OffscreenCanvas with no context included', async () => {
    emulateDom(null);
    vi.stubGlobal('OffscreenCanvas', class { getContext() { return null; } });
    await expect(compress(new Blob([new Uint8Array([1, 2, 3])]))).rejects.toThrow(NEEDS_A_BROWSER);
  });
});

describe('assertBrowserEnvironment() — a working canvas passes, once', () => {
  it('passes in a Web Worker, which has an OffscreenCanvas and no document', async () => {
    vi.resetModules();
    const { assertBrowserEnvironment } = await import('../src/environment.js');
    const getContext = vi.fn(() => ({}));
    vi.stubGlobal('OffscreenCanvas', class { getContext(type) { return getContext(type); } });
    expect(() => assertBrowserEnvironment()).not.toThrow();
    expect(() => assertBrowserEnvironment()).not.toThrow();
    // Remembered: the second call made no canvas.
    expect(getContext).toHaveBeenCalledTimes(1);
    expect(getContext).toHaveBeenCalledWith('2d');
  });

  it('passes on a main thread with a real 2D context', async () => {
    vi.resetModules();
    const { assertBrowserEnvironment } = await import('../src/environment.js');
    vi.stubGlobal('document', { createElement: () => ({ getContext: () => ({}) }) });
    expect(() => assertBrowserEnvironment()).not.toThrow();
  });
});
