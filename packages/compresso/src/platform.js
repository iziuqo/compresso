import { isHeicSource, sniffHeicMagic } from './heic.js';
import { blobOf, isWorker } from './source.js';

/**
 * Platform seam — the ONLY module that touches host I/O. The pipeline
 * (compress/resize/utils) depends on these primitives, never on `document`,
 * `Image`, or `canvas.toBlob` directly.
 *
 * Two backends, chosen by environment:
 *   • main thread — `new Image()` + `<canvas>` + `toBlob`
 *   • worker      — `createImageBitmap` + `OffscreenCanvas` + `convertToBlob`
 *
 * The worker backend is what lets a host run many compressions in parallel, off
 * the main thread. Nothing else in the library knows which backend is active.
 */

/* ------------------------------------------------------------------ decode */

function loadElement(source) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (typeof source === 'string') {
      img.crossOrigin = 'anonymous';
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('Failed to load image'));
      img.src = source;
    } else if (source instanceof Blob) {
      const url = URL.createObjectURL(source);
      img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Failed to load image')); };
      img.src = url;
    } else {
      reject(new Error('Invalid source: expected a File, Blob or URL'));
    }
  });
}

/**
 * Decode to an `ImageBitmap`. `imageOrientation: 'from-image'` is what keeps EXIF
 * rotation applied — `new Image()` does that for free, raw `createImageBitmap` on
 * older engines does not. Re-tried without the options bag on engines that reject
 * unknown members, where the default is already equivalent.
 */
async function loadBitmap(blob) {
  try {
    return await createImageBitmap(blob, { imageOrientation: 'from-image' });
  } catch (err) {
    if (err instanceof TypeError) return createImageBitmap(blob);
    throw err;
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
 */
export async function decode(source, decodeHeic) {
  const blob = isWorker ? await blobOf(source) : source;
  let image;
  try {
    image = await (isWorker ? loadBitmap(blob) : loadElement(blob));
  } catch (err) {
    if (!(await shouldDecodeHeic(blob))) throw err;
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

/** Encode a canvas to a Blob. Handles both `HTMLCanvasElement` and `OffscreenCanvas`. */
export function encode(canvas, mimeType, quality) {
  if (canvas.convertToBlob) return canvas.convertToBlob({ type: mimeType, quality });
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error(`Failed to encode image as ${mimeType}`))),
      mimeType,
      quality
    );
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
    return proves(format, PROOF_QUALITIES.map((quality) => {
      const url = canvas.toDataURL(`image/${format}`, quality);
      const data = url.indexOf(',') + 1;
      return { head: atob(url.slice(data, data + (HEAD_BYTES / 3) * 4)), size: url.length };
    }));
  } catch {
    return false;
  }
}

/** Worker: `OffscreenCanvas` has no `toDataURL`, so the proof encodes asynchronously. */
async function canEncodeAsync(format) {
  try {
    const canvas = paintProof(new OffscreenCanvas(PROOF_EDGE, PROOF_EDGE));
    return proves(format, await Promise.all(PROOF_QUALITIES.map(async (quality) => {
      const blob = await canvas.convertToBlob({ type: `image/${format}`, quality });
      return { head: String.fromCharCode(...new Uint8Array(await blob.slice(0, HEAD_BYTES).arrayBuffer())), size: blob.size };
    })));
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
