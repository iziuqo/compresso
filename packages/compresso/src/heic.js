import { assertBrowserEnvironment } from './environment.js';
import { fail } from './errors.js';
import { sniffFormat } from './probe.js';
import { blobOf, isWorker, urlPath } from './source.js';

const HEIC_MIME = /^image\/hei[cf]$/;
const HEIC_EXT = /\.(heic|heif)$/i;

/**
 * Whether a source says it is HEIC/HEIF, by its MIME type or its file or URL
 * extension, with no bytes read. iPhone files frequently arrive with an empty
 * MIME type, so the name counts too. A Blob with neither says nothing, so it
 * isn't matched: the pipeline reads its bytes instead (platform.js's `decode()`).
 */
export function isHeicSource(source) {
  if (source instanceof Blob) return HEIC_MIME.test(source.type) || HEIC_EXT.test(source.name || '');
  return typeof source === 'string' && HEIC_EXT.test(urlPath(source));
}


/**
 * The app's own `heic-to`, loaded on the first HEIC image that native
 * decoding can't read, so the core stays codec-free until then. It is an
 * optional dependency, LGPL-3.0, installed beside this package and never
 * bundled into it (SEC-01). One bare import, so every bundler emits one codec
 * chunk from the app's own copy (PKG-05). It decodes inside its own worker.
 */
async function heicTo(source, type) {
  let codec;
  try {
    codec = await import('heic-to');
  } catch (cause) {
    // Names the real cause, a blocked or failed chunk load included, not only a missing package.
    throw fail('heic-codec-missing', `HEIC input needs the optional 'heic-to' package (npm i heic-to): ${cause}`, cause);
  }
  const blob = await blobOf(source);
  try {
    return await codec.heicTo({ blob, type });
  } catch (err) {
    // heic-to rejects with its decoder's message as a string, or with
    // undefined when its own worker fails, a CSP that blocks it say: always
    // an Error here, naming what heic-to said. A page CSP that blocks its
    // WebAssembly shows as the browser's own CompileError message.
    throw fail('decode-failed', `HEIC decoding failed: ${err?.message ?? err}`, err);
  }
}

/**
 * Decode a HEIC/HEIF source to a displayable, lossless PNG Blob, for example
 * to preview a HEIC file in a browser that can't render it.
 */
export async function decodeHeic(source) {
  // As compress() does: in Node the codec throws "Worker is not defined", and in Bun it never settles (PKG-12).
  assertBrowserEnvironment();
  if (!isWorker) return heicTo(source, 'image/png');
  // In a worker: heic-to's own PNG output draws on a `document` canvas.
  const image = await heicTo(source, 'bitmap');
  const canvas = new OffscreenCanvas(image.width, image.height);
  try {
    canvas.getContext('2d').drawImage(image, 0, 0);
    return await canvas.convertToBlob({ type: 'image/png' });
  } finally {
    // Neither the bitmap nor the canvas outlives the call, an encode that fails included.
    image.close();
    canvas.width = canvas.height = 0;
  }
}

/**
 * Decode a HEIC/HEIF source straight to an `ImageBitmap`, as the pipeline
 * does: no PNG round trip (PERF-07). The pool's workers never import the
 * codec: they ask the page to run this and hand them the bitmap, so an app
 * that bundles the pool still carries one codec copy. heic-to decodes in one
 * worker of its own, so the page's decodes run one at a time.
 */
export const decodeHeicToBitmap = (source) => heicTo(source, 'bitmap');

/**
 * Whether a blob's bytes are HEIC/HEIF, by its ISOBMFF `ftyp` brand: what sends
 * an untyped source, whose label says nothing, to the decoder. See
 * platform.js's `decode()`, its sole caller.
 */
export async function sniffHeicMagic(blob) {
  return (await sniffFormat(blob)) === 'heic';
}
