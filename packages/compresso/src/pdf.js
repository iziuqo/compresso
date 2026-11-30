/**
 * compresso.js/pdf — photos into one PDF, under a size limit.
 *
 * Forms that take "one PDF, at most 10 MB" (visas, banks, schools, claims)
 * are where phone photos hit a wall. `imagesToPdf()` turns photos into one
 * page each and keeps the whole file under `maxSizeMB`, in the browser, with
 * no server and no PDF library: each photo is compressed to JPEG by the core
 * engine, and a JPEG is a format PDF embeds as is (the DCTDecode filter), so
 * the PDF is written around the JPEG bytes without decoding them again. This
 * is story E17.5 of the compresso.js roadmap; it ships whatever the PDF
 * compression spike (Gate P) decides.
 *
 * How the budget works: the PDF's own structure costs a few hundred bytes a
 * page, so that is set aside, and the rest is shared across the photos in
 * proportion to their size (`allocateBudget`, the same split the planners
 * use). Each photo then meets its share the way `compress()` meets any
 * `maxSizeMB`: quality first, then size.
 *
 * The core engine and the planner are imported, not bundled: this entry is
 * only the code below, and an app that also imports `compresso.js` loads the
 * engine once (see rollup.config.mjs).
 */
import { compress } from './index.js';
import { allocateBudget } from './plan.js';
import { throwIfAborted } from './host.js';
import { layout, readJpeg, writePdf } from './pdf-file.js';

const MB = 1024 * 1024;
/** Bytes the PDF's structure needs: a fixed part, and per page (objects, xref, content). */
const PDF_BYTES = 512;
const PAGE_BYTES = 640;

/**
 * Turn photos into one PDF, one photo per page, under `maxSizeMB` when given.
 * See types/pdf.d.ts for the options and the result.
 */
export async function imagesToPdf(sources, options = {}) {
  const { maxSizeMB, pageSize = 'a4', quality = 0.8, maxLongEdge = 2480, name = 'photos.pdf', signal, onProgress } = options;
  if (!sources?.length) throw new TypeError('imagesToPdf needs at least one image');
  if (!['a4', 'letter', 'image'].includes(pageSize)) throw new RangeError(`Unknown pageSize "${pageSize}": use 'a4', 'letter' or 'image'`);
  const margin = Math.max(0, options.margin ?? 36);
  const target = maxSizeMB > 0 ? maxSizeMB * MB : Infinity;
  const budgets = target === Infinity
    ? sources.map(() => undefined)
    : allocateBudget(target - PDF_BYTES - PAGE_BYTES * sources.length, sources.map((source) => source.size || 0));

  const pages = [];
  let missedTarget = false;
  for (const [index, source] of sources.entries()) {
    throwIfAborted(signal);
    const result = await compress(source, {
      format: 'jpeg',
      quality,
      maxWidth: maxLongEdge,
      maxHeight: maxLongEdge,
      maxSizeMB: budgets[index] === undefined ? undefined : Math.max(1, budgets[index]) / MB,
      signal,
      onProgress: ({ progress }) => onProgress?.(Math.min(0.99, (index + progress) / sources.length)),
    });
    URL.revokeObjectURL(result.url);
    // A kept animation or SVG isn't a JPEG: a page can't hold it as is.
    if (result.format !== 'jpeg') {
      throw new TypeError(`imagesToPdf takes still photos: image ${index + 1} is ${result.reason ?? result.format}`);
    }
    missedTarget ||= result.missedTarget;
    pages.push(layout(await readJpeg(result.blob), pageSize, margin));
  }

  const blob = writePdf(pages);
  onProgress?.(1);
  return {
    file: new File([blob], name, { type: 'application/pdf' }),
    blob,
    size: blob.size,
    pages: pages.length,
    missedTarget: missedTarget || blob.size > target,
  };
}
