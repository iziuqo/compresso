/**
 * compresso.js/pdf: photos into one PDF, one photo per page, under a size
 * limit, in the browser. Each photo is compressed to JPEG by the core engine
 * and embedded as is, so no PDF library is needed.
 */

export interface ImagesToPdfOptions {
  /**
   * The whole PDF must be at or under this many MB. The photos share it in
   * proportion to their size, each meeting its share by quality first, then
   * size, as `compress()` does. Default: none
   */
  maxSizeMB?: number;
  /**
   * Paper for every page: `'a4'` or `'letter'`, turned landscape for a wide
   * photo, or `'image'` for a page exactly the photo's size at 96 dpi.
   * Default: 'a4'
   */
  pageSize?: 'a4' | 'letter' | 'image';
  /** Blank border around each photo on paper pages, in points (1/72 inch). Default: 36 (half an inch) */
  margin?: number;
  /** JPEG quality, 0–1, the most each photo is encoded at. Default: 0.8 */
  quality?: number;
  /** Cap on each photo's long edge, in pixels. Default: 2480 (an A4 page at 300 dpi) */
  maxLongEdge?: number;
  /** The PDF's file name. Default: 'photos.pdf' */
  name?: string;
  /** Cancels the job; it then rejects with an `AbortError`. */
  signal?: AbortSignal;
  /** Overall progress, 0–1, across all photos; it ends at 1. */
  onProgress?: (progress: number) => void;
}

export interface PdfResult {
  /** The PDF, named `name`, of type `application/pdf`. */
  file: File;
  /** The same bytes as a Blob. */
  blob: Blob;
  /** Size of the PDF in bytes. */
  size: number;
  /** Number of pages: one per photo, in the order given. */
  pages: number;
  /**
   * `true` when `maxSizeMB` could not be met even with every photo at the
   * smallest size the search tried; the PDF is then the smallest it made.
   * `false` with no `maxSizeMB`.
   */
  missedTarget: boolean;
}

/**
 * Turn photos (any format `compress()` reads, HEIC included) into one PDF,
 * one per page, in order, under `maxSizeMB` when given. Rejects with a
 * `TypeError` for an animated image or an SVG, which a page can't hold as a
 * still photo.
 */
export function imagesToPdf(
  sources: readonly (File | Blob | string)[],
  options?: ImagesToPdfOptions,
): Promise<PdfResult>;
