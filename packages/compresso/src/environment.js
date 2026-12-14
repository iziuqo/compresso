import { fail } from './errors.js';

let canDraw = false;

/**
 * Fails clearly, once, up front, rather than deep inside the pipeline on a
 * confusing "X is not a function", when called somewhere that is neither a
 * browser main thread nor a Web Worker, such as Node.js or a framework's SSR
 * pass. Guard call sites with `typeof window !== 'undefined'` instead.
 *
 * The test is a canvas with a 2D context, not the mere presence of `Image`:
 * jsdom and happy-dom define `Image` and `<canvas>`, yet give no 2D context
 * (CMP-11). A Web Worker has no `document`, so it asks an `OffscreenCanvas`,
 * as platform.js draws there. Only a pass is remembered, so a page or
 * worker pays for one canvas, which allocates no pixels until drawn on.
 */
export function assertBrowserEnvironment() {
  try {
    if (!canDraw) {
      const canvas = typeof document === 'undefined' ? new OffscreenCanvas(1, 1) : document.createElement('canvas');
      canDraw = !!canvas.getContext('2d');
      // Zero-sized, so the check leaves no canvas holding pixels (D7).
      canvas.width = 0;
    }
  } catch {
    // Node.js: no `OffscreenCanvas` at all.
  }
  if (!canDraw) {
    throw fail('unsupported-environment', 'compresso.js requires a browser or Web Worker environment with a canvas, not Node.js, server-side rendering, jsdom or happy-dom');
  }
}
