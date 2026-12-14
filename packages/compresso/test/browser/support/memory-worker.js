/**
 * The pool's own worker, with every ImageBitmap and OffscreenCanvas it makes
 * counted, for test/browser/memory.test.js (D7, CMP-07): a page can't see
 * inside a worker, so this one answers a question on a BroadcastChannel with
 * what it still holds. The counting wraps the globals that worker.js reaches
 * at call time, so the pipeline under test is the shipped one, unchanged.
 */
import '../../../src/worker.js';

const bitmaps = new Set();
let bitmapsMade = 0;
const canvases = [];

const createBitmap = self.createImageBitmap;
self.createImageBitmap = async (...args) => {
  const bitmap = await createBitmap.apply(self, args);
  bitmaps.add(bitmap);
  bitmapsMade++;
  return bitmap;
};
const close = ImageBitmap.prototype.close;
ImageBitmap.prototype.close = function () {
  bitmaps.delete(this);
  return close.call(this);
};
self.OffscreenCanvas = class extends OffscreenCanvas {
  constructor(width, height) {
    super(width, height);
    canvases.push(this);
  }
};

const channel = new BroadcastChannel('compresso-memory');
channel.onmessage = () => channel.postMessage({
  bitmapsMade,
  bitmapsOpen: bitmaps.size,
  canvasesMade: canvases.length,
  canvasesHoldingPixels: canvases.filter((canvas) => canvas.width * canvas.height > 0).length,
});
