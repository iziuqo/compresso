/**
 * The conformance suite (C9, story E14.3): the seven promises every way of
 * compressing a photo keeps, written once and run unchanged on every path.
 *
 *   never bigger   a photo never comes back larger than it went in
 *   never broken   what comes back decodes, at the size it says, same shape
 *   honest         every field describes the bytes it carries
 *   clean cancel   an abort rejects as a cancel, and the next job still works
 *   bounded memory a photo over `maxInputPixels` is refused, not decoded
 *   same plan      the same photo and options give the same answer everywhere
 *   fails closed   a file that isn't an image is refused, never "compressed"
 *
 * The paths are `compress()` on the main thread, the pool's workers, and a
 * page's own canvas host through `compresso.js/plan` (the planner on its own,
 * as the README shows it). The library comes in as an argument, so the same
 * file runs against `src/` in test/browser/conformance.test.js, against
 * `dist/` in the dist project, and on the device lab page (lab/checks.mjs).
 * It imports no test framework: each check returns the problems it found, as
 * sentences, and an empty list is a pass. Images are drawn on the device, so
 * it needs no fixtures.
 */
import { FORMATS, normal, sniffFormat } from '../support/formats.js';

/** The promises, in the order they run. */
export const INVARIANTS = ['never-bigger', 'never-broken', 'honest', 'clean-cancel', 'bounded-memory', 'same-plan', 'fails-closed'];
/** The ways to compress a photo. */
export const PATHS = ['main', 'pool', 'planner'];
/**
 * Which paths each promise applies to: all, except that `maxInputPixels` is
 * an option of `compress()` and the pool. The planner never decodes; its
 * host does, so bounding memory is the host's job there.
 */
export const APPLIES = Object.fromEntries(INVARIANTS.map((name) => [name, name === 'bounded-memory' ? ['main', 'pool'] : PATHS]));

/* ------------------------------------------------------------ images */

/** A seeded photo-like picture (gradient and blocks), the same pixels in every engine for a seed. */
function draw(width, height, seed) {
  const canvas = Object.assign(document.createElement('canvas'), { width, height });
  const ctx = canvas.getContext('2d');
  const gradient = ctx.createLinearGradient(0, 0, width, height);
  gradient.addColorStop(0, '#2b5876');
  gradient.addColorStop(1, '#e0c3a0');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, width, height);
  let state = seed;
  const random = () => ((state = (state * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  for (let i = 0; i < 600; i++) {
    ctx.fillStyle = `hsl(${Math.floor(random() * 360)}, 60%, ${30 + Math.floor(random() * 40)}%)`;
    ctx.fillRect(random() * width, random() * height, 4 + random() * 24, 4 + random() * 24);
  }
  return canvas;
}

/** A drawn photo as an upload: `File` named and typed as its bytes. */
async function photo(width, height, { type = 'image/jpeg', quality = 0.92, seed = 7 } = {}) {
  const canvas = draw(width, height, seed);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, type, quality));
  canvas.width = canvas.height = 0;
  return new File([blob], `photo-${width}x${height}.${FORMATS[type.split('/')[1]]?.extension ?? 'bin'}`, { type });
}

/* ------------------------------------------------------------ reading results */

const bytesOf = async (blob) => new Uint8Array(await blob.arrayBuffer());

/** The displayed size of an image Blob, or `null` when no engine decoder reads it. */
async function decodedSize(blob) {
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return [img.naturalWidth, img.naturalHeight];
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * What a result says against what its bytes are, field by field, for the
 * fields this path claims. A problem names each field that is wrong.
 */
async function lies(result) {
  const bytes = await bytesOf(result.blob);
  const format = sniffFormat(bytes);
  const actual = { format, mimeType: FORMATS[format]?.mime ?? null, compressedSize: bytes.length, size: await decodedSize(result.blob) };
  const claimed = { format: result.format, mimeType: result.mimeType && normal(result.mimeType), compressedSize: result.compressedSize, size: [result.width, result.height] };
  if (result.blob.type) {
    claimed.blobType = normal(result.blob.type);
    actual.blobType = actual.mimeType;
  }
  if (result.file) {
    Object.assign(claimed, { fileType: normal(result.file.type), fileBytes: (await bytesOf(result.file)).join() === bytes.join() });
    Object.assign(actual, { fileType: actual.mimeType, fileBytes: true });
  }
  if (result.url) {
    claimed.urlBytes = (await bytesOf(await (await fetch(result.url)).blob())).join() === bytes.join();
    actual.urlBytes = true;
  }
  return Object.keys(claimed)
    .filter((key) => claimed[key] !== undefined && JSON.stringify(claimed[key]) !== JSON.stringify(actual[key]))
    .map((key) => `${key} says ${JSON.stringify(claimed[key])} but the bytes are ${JSON.stringify(actual[key])}`);
}

/** Frees a result's object URL, if it has one. */
const done = (result) => result?.url && URL.revokeObjectURL(result.url);

/** True for a rejection that means "cancelled": a DOM AbortError, or the pool's `kind: 'aborted'`. */
const isCancel = (error) => error?.name === 'AbortError' || error?.kind === 'aborted';

/** The value or the error a promise settles with. */
const settle = (promise) => promise.then((value) => ({ value }), (error) => ({ error }));

/* ------------------------------------------------------------ the paths */

/**
 * A page's own canvas host for `planPhoto`, the README's "bring your own
 * encoder" shape, returning what a host would report: the bytes it wrote,
 * the format the planner chose, and the size it drew. Options are
 * `compress()`'s, so every path takes the same ones.
 */
const encode = (canvas, format, q) => new Promise((resolve) => canvas.toBlob(resolve, FORMATS[format].mime, q));

function plannerPath(planPhoto) {
  return {
    async compress(file, { format = 'jpeg', quality = 0.8, maxWidth, maxSizeMB, signal } = {}) {
      const bitmap = await createImageBitmap(file);
      const source = sniffFormat(await bytesOf(file.slice(0, 64)));
      let canvas;
      const host = {
        formats: ['jpeg', 'png'],
        async prepare(maxLongEdge = Infinity) {
          const scale = Math.min(1, (maxWidth ?? Infinity) / bitmap.width, maxLongEdge / Math.max(bitmap.width, bitmap.height));
          canvas = Object.assign(document.createElement('canvas'), { width: Math.round(bitmap.width * scale), height: Math.round(bitmap.height * scale) });
          canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
          return { width: canvas.width, height: canvas.height, originalSize: file.size, transformed: scale < 1 || source !== format };
        },
        measure: async (chosen, q) => (await encode(canvas, chosen, q)).size,
        write: (chosen, q) => encode(canvas, chosen, q),
        keep: async () => file,
      };
      const recipe = { formats: [format], quality, targetBytes: maxSizeMB ? maxSizeMB * 1024 * 1024 : undefined };
      const decision = await planPhoto(host, recipe, { signal });
      const width = decision.kept ? bitmap.width : canvas.width;
      const height = decision.kept ? bitmap.height : canvas.height;
      bitmap.close();
      canvas.width = canvas.height = 0;
      return { blob: decision.result, format: decision.kept ? source : decision.format, width, height, compressedSize: decision.result.size, originalSize: file.size, kept: decision.kept };
    },
  };
}

/**
 * Opens one path on `lib` ({ compress, createPool, planPhoto }): an object
 * with `compress(file, options)` and `close()`.
 */
export function openPath(name, lib) {
  if (name === 'main') return { compress: lib.compress, close() {} };
  if (name === 'pool') {
    const pool = lib.createPool({ size: 1 });
    return { compress: (file, options) => pool.compress(file, options), close: () => pool.destroy() };
  }
  if (name === 'planner') return { ...plannerPath(lib.planPhoto), close() {} };
  throw new Error(`No path ${name}`);
}

/* ------------------------------------------------------------ the checks */

/** Each promise as `check(path, ctx) → problems[]`; `ctx` opens the other paths for same-plan. */
const CHECKS = {
  async 'never-bigger'(path) {
    const problems = [];
    // A photo already well compressed is the hard case: a re-encode at 0.8
    // can come out bigger, and must not be what comes back.
    for (const [file, options] of [
      [await photo(800, 600, { quality: 0.5 }), { format: 'jpeg', quality: 0.9 }],
      [await photo(1200, 900), { format: 'jpeg' }],
      [await photo(1200, 900), { format: 'jpeg', maxSizeMB: 0.05 }],
    ]) {
      const result = await path.compress(file, options);
      if (result.compressedSize > file.size || result.blob.size > file.size) {
        problems.push(`${file.name} with ${JSON.stringify(options)} came back ${result.blob.size} B, bigger than its ${file.size} B`);
      }
      done(result);
    }
    return problems;
  },

  async 'never-broken'(path) {
    const file = await photo(1200, 900);
    const result = await path.compress(file, { format: 'jpeg', maxWidth: 400 });
    const size = await decodedSize(result.blob);
    done(result);
    if (!size) return ['the result does not decode'];
    const problems = [];
    if (size[0] !== 400 || size[1] !== 300) problems.push(`asked for 400 px wide from 1200x900, got ${size.join('x')}`);
    if (size[0] !== result.width || size[1] !== result.height) problems.push(`says ${result.width}x${result.height}, decodes as ${size.join('x')}`);
    return problems;
  },

  async honest(path) {
    const problems = [];
    for (const options of [{ format: 'jpeg' }, { format: 'jpeg', maxWidth: 320 }, { format: 'png' }]) {
      const result = await path.compress(await photo(640, 480), options);
      problems.push(...(await lies(result)).map((lie) => `${JSON.stringify(options)}: ${lie}`));
      done(result);
    }
    return problems;
  },

  async 'clean-cancel'(path) {
    const problems = [];
    const file = await photo(1600, 1200);
    const before = await settle(path.compress(file, { format: 'jpeg', signal: AbortSignal.abort() }));
    if (!isCancel(before.error)) problems.push(`an already-aborted signal ${before.error ? `rejected with ${before.error.name}: ${before.error.message}` : 'still gave a result'}`);
    done(before.value);
    const controller = new AbortController();
    const job = settle(path.compress(file, { format: 'jpeg', maxSizeMB: 0.02, signal: controller.signal }));
    controller.abort();
    const during = await job;
    if (!isCancel(during.error)) problems.push(`aborting a running job ${during.error ? `rejected with ${during.error.name}: ${during.error.message}` : 'still gave a result'}`);
    done(during.value);
    const after = await settle(path.compress(file, { format: 'jpeg' }));
    if (after.error) problems.push(`the next job failed: ${after.error.message}`);
    done(after.value);
    return problems;
  },

  async 'bounded-memory'(path) {
    const file = await photo(1200, 900);
    const { value, error } = await settle(path.compress(file, { format: 'jpeg', maxInputPixels: 1_000_000 }));
    done(value);
    if (value) return ['a 1.08 MP photo was decoded under maxInputPixels: 1,000,000'];
    return error.kind === 'too-large' ? [] : [`refused, but as ${error.name}: ${error.message} (kind ${error.kind}), not kind 'too-large'`];
  },

  async 'same-plan'(path, { name, open }) {
    // The main thread is the reference; it is compared with itself too, so a
    // second run giving another answer is caught there.
    const reference = open('main');
    const problems = [];
    for (const options of [{ format: 'jpeg', maxWidth: 500 }, { format: 'jpeg', maxSizeMB: 0.03 }]) {
      const file = await photo(1000, 750, { seed: 11 });
      const mine = await path.compress(file, options);
      const theirs = await reference.compress(file, options);
      const answer = (r) => ({ format: r.format, width: r.width, height: r.height, kept: r.kept, underTarget: !options.maxSizeMB || r.blob.size <= options.maxSizeMB * 1024 * 1024 });
      if (JSON.stringify(answer(mine)) !== JSON.stringify(answer(theirs))) {
        problems.push(`${JSON.stringify(options)}: ${name} answered ${JSON.stringify(answer(mine))}, main ${JSON.stringify(answer(theirs))}`);
      }
      done(mine);
      done(theirs);
    }
    reference.close();
    return problems;
  },

  async 'fails-closed'(path) {
    const problems = [];
    const cases = [
      new File([new TextEncoder().encode('not an image at all')], 'notes.jpg', { type: 'image/jpeg' }),
      new File([], 'empty.png', { type: 'image/png' }),
    ];
    for (const file of cases) {
      const { value } = await settle(path.compress(file, { format: 'jpeg' }));
      if (value) problems.push(`${file.name} (${file.size} B, not an image) came back as a result`);
      done(value);
    }
    return problems;
  },
};

/**
 * Checks one promise on one path of `lib`; resolves to the problems found
 * (none is a pass). A check that throws counts as one problem, its error.
 */
export async function check(invariant, pathName, lib) {
  const opened = [];
  const open = (name) => {
    const path = openPath(name, lib);
    opened.push(path);
    return path;
  };
  try {
    return await CHECKS[invariant](open(pathName), { name: pathName, open });
  } catch (error) {
    return [`threw ${error?.name ?? 'an error'}: ${error?.message ?? error}`];
  } finally {
    for (const path of opened) await path.close();
  }
}
