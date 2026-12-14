import { fail } from './errors.js';
import { isHeicSource, sniffHeicMagic } from './heic.js';
import { isTruncated, readBytes, sniffFormat } from './probe.js';
import { blobOf, isWorker } from './source.js';

/**
 * Platform seam — the ONLY module that touches host I/O. The pipeline
 * (compress/resize/utils) depends on these primitives, never on `document`,
 * `Image`, or `canvas.toBlob` directly.
 *
 * Both paths decode with `createImageBitmap`, so the same file gives the same
 * pixels, and the same bytes, on the page and in a pool worker. They differ
 * only in where they draw and encode:
 *   • main thread — `<canvas>` + `toBlob`
 *   • worker      — `OffscreenCanvas` + `convertToBlob`
 *
 * The worker backend is what lets a host run many compressions in parallel, off
 * the main thread. Nothing else in the library knows which backend is active.
 */

/* ------------------------------------------------------------------ decode */

/** `<img>` decode: SVG on the page, and the page's fallback where `createImageBitmap` can't orient. */
function loadElement(blob) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(blob);
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = (event) => { URL.revokeObjectURL(url); reject(event); };
    img.src = url;
  });
}

/**
 * Whether `createImageBitmap` can decode here with EXIF orientation applied.
 * Learned once: an engine without it (older Safari), or one that doesn't know
 * `imageOrientation: 'from-image'` and rejects it with a TypeError, sends the
 * page to `<img>` from then on, which applies EXIF itself.
 */
let bitmaps = typeof createImageBitmap === 'function';

/**
 * What the page still hands to `<img>` when a bitmap decode fails, by sniffed
 * format: bytes with no raster signature (SVG), which only a document can
 * draw, and HEIC, which Safari's `<img>` decodes natively, sparing the WASM
 * decoder.
 */
const ELEMENT_FORMATS = [null, 'heic'];

/**
 * Decode to an `ImageBitmap`, or on the page an `<img>` where bitmaps can't be
 * oriented. A worker has no `<img>`, so there an engine that rejects the
 * option gets a plain `createImageBitmap`, whose default is already
 * equivalent. For every other format a bitmap's decode error is final:
 * `<img>` would draw a broken file half blank (COR-07).
 */
async function loadBitmap(blob) {
  if (!isWorker && !bitmaps) return loadElement(blob);
  try {
    return await createImageBitmap(blob, { imageOrientation: 'from-image' });
  } catch (err) {
    if (err instanceof TypeError) {
      if (isWorker) return createImageBitmap(blob);
      bitmaps = false;
    } else if (isWorker || !ELEMENT_FORMATS.includes(await sniffFormat(blob))) throw err;
    return loadElement(blob);
  }
}

/**
 * Whether a source native decoding failed on goes to the HEIC decoder: its
 * type or name says HEIC, or it has no type and its bytes do (a `ftyp` box
 * with a HEIC brand). Windows and Android often hand over HEIC with an empty
 * type and no telling name; any other untyped bytes stay out of the WASM
 * decoder.
 */
async function shouldDecodeHeic(source) {
  return isHeicSource(source) || (source instanceof Blob && !source.type && sniffHeicMagic(source));
}

/**
 * Decode a source to a drawable and its intrinsic pixel size. Native decode first
 * (free on Safari/iOS, the common path everywhere); only HEIC/HEIF sources fall
 * back to `decodeHeic`, which resolves to an `ImageBitmap`. Dimensions are
 * returned explicitly so the rest of the pipeline never reads `.naturalWidth`.
 * A URL is fetched first on both paths, so a 404 says so on both (COR-17).
 */
export async function decode(source, decodeHeic) {
  const blob = await blobOf(source);
  // Checked from the bytes on both paths: Firefox and Safari decode a cut-off file half blank (COR-07).
  if (await isTruncated(blob)) throw fail('decode-failed', 'Failed to decode image: the file is truncated');
  let image;
  try {
    image = await loadBitmap(blob);
  } catch (err) {
    if (!(await shouldDecodeHeic(blob))) {
      throw fail('decode-failed', 'Failed to load image', err);
    }
    image = await decodeHeic(blob);
  }
  return { image, width: image.naturalWidth ?? image.width, height: image.naturalHeight ?? image.height };
}

/* ------------------------------------------------------------------ canvas */

/** A target canvas + its high-quality 2D context. */
export function createCanvas(width, height) {
  const canvas = isWorker
    ? new OffscreenCanvas(width, height)
    : Object.assign(document.createElement('canvas'), { width, height });
  const ctx = canvas.getContext('2d');
  // No context: the browser is out of canvas memory (see `accepted` in resize.js).
  if (ctx) ctx.imageSmoothingQuality = 'high';
  return { canvas, ctx };
}

/**
 * Encode a canvas to a Blob. Handles both `HTMLCanvasElement` and
 * `OffscreenCanvas`, and fails the same way on both: a throw, or `toBlob`'s
 * `null`, is `'encode-failed'`.
 */
export function encode(canvas, mimeType, quality) {
  return (canvas.convertToBlob
    ? canvas.convertToBlob({ type: mimeType, quality })
    : new Promise((resolve) => canvas.toBlob(resolve, mimeType, quality))
  ).then((blob) => blob || Promise.reject()).catch((err) => {
    throw fail('encode-failed', `Failed to encode image as ${mimeType}`, err);
  });
}

/* ------------------------------------------------------------ capabilities */

let caps;

/**
 * A format counts as encodable only when an encoder proves it, not when its
 * output is merely labelled so: iOS 26 Safari labels lossless bytes
 * `image/avif` and ignores quality (CMP-16). A pseudo-random square is encoded
 * at two qualities; both results must carry the format's signature, and the
 * lower quality must give the smaller file. Anything else, an encode that
 * throws or returns nothing included, leaves the format out.
 */
const PROOF_EDGE = 32;
const PROOF_QUALITIES = [0.3, 0.9];
/** Leading bytes, as Latin-1 text: AVIF is an ISO-BMFF `ftyp` box naming an AVIF brand, WebP a RIFF `WEBP` file. */
const SIGNATURES = { avif: /^[^]{4}ftyp[^]{0,24}avi[fs]/, webp: /^RIFF[^]{4}WEBP/ };
/** Leading bytes the signatures can need (4 + 4 + 24 + 4), read as 48 base64 characters. */
const HEAD_BYTES = 36;

/** Paints a fixed, opaque pseudo-random pattern, so a lossy encoder's output size has to follow its quality. */
function paintProof(canvas) {
  const ctx = canvas.getContext('2d');
  const pixels = ctx.createImageData(PROOF_EDGE, PROOF_EDGE);
  for (let i = 0; i < pixels.data.length; i++) pixels.data[i] = i % 4 > 2 ? 255 : Math.imul(i, 2654435761) >>> 24;
  ctx.putImageData(pixels, 0, 0);
  return canvas;
}

/** `[low, high]`: one `{ head, size }` per quality in `PROOF_QUALITIES`. */
const proves = (format, [low, high]) =>
  low.size < high.size && SIGNATURES[format].test(low.head) && SIGNATURES[format].test(high.head);

/** Main thread: `toDataURL` is synchronous, so `capabilities()` can stay so too. */
function canEncodeSync(format) {
  try {
    const canvas = paintProof(Object.assign(document.createElement('canvas'), { width: PROOF_EDGE, height: PROOF_EDGE }));
    const results = PROOF_QUALITIES.map((quality) => {
      const url = canvas.toDataURL(`image/${format}`, quality);
      const data = url.indexOf(',') + 1;
      return { head: atob(url.slice(data, data + (HEAD_BYTES / 3) * 4)), size: url.length };
    });
    // A zero-width canvas holds no pixels: nothing a probe draws outlives it.
    canvas.width = 0;
    return proves(format, results);
  } catch {
    return false;
  }
}

/** Worker: `OffscreenCanvas` has no `toDataURL`, so the proof encodes asynchronously. */
async function canEncodeAsync(format) {
  try {
    const canvas = paintProof(new OffscreenCanvas(PROOF_EDGE, PROOF_EDGE));
    const results = await Promise.all(PROOF_QUALITIES.map(async (quality) => {
      const blob = await canvas.convertToBlob({ type: `image/${format}`, quality });
      return { head: String.fromCharCode(...await readBytes(blob, HEAD_BYTES)), size: blob.size };
    }));
    canvas.width = 0;
    return proves(format, results);
  } catch {
    return false;
  }
}

/** Which modern output formats this environment can *encode* (memoized per session). */
export function capabilities() {
  if (caps) return caps;
  // In a worker with nothing probed yet, assume nothing modern rather than guess
  // wrong — `ensureCapabilities()` (awaited by the pipeline) fills this in, and a
  // host can skip probing entirely with `__setCapabilities`.
  if (isWorker) return { avif: false, webp: false };
  return (caps = { avif: canEncodeSync('avif'), webp: canEncodeSync('webp') });
}

/**
 * Resolve capabilities, probing asynchronously where that is the only option
 * (worker). Awaited once by the pipeline before format selection.
 */
export async function ensureCapabilities() {
  if (caps) return caps;
  if (!isWorker) return capabilities();
  return (caps = {
    avif: await canEncodeAsync('avif'),
    webp: await canEncodeAsync('webp'),
  });
}

/**
 * Inject a known capability set instead of probing. Internal, never public
 * API: the worker (worker.js) and the tests import these from this file; the
 * package's entries don't export them.
 */
export function __setCapabilities(value) { caps = value; }
/** Clear injected/memoized capabilities so the next call re-probes. */
export function __resetCapabilities() { caps = undefined; }
