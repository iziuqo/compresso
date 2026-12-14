/**
 * Cheap, header-only dimension sniff for JPEG/PNG/WebP/GIF/BMP — reads a small byte
 * prefix (for JPEG, its segment headers up to the frame header) and returns
 * declared dimensions without decoding a single pixel, so a crafted
 * file with a huge declared resolution can be rejected before the expensive full
 * decode (`createImageBitmap` / `new Image()`) even starts. A post-decode check
 * still exists as defense-in-depth and as the only guard for HEIC/AVIF/URL
 * sources, where header-only probing is materially harder (HEIC/AVIF) or the
 * bytes aren't available cheaply (a remote URL) — see compress.js.
 */

const MAX_PROBE_BYTES = 65536;
/**
 * A JPEG's frame header can sit past the first window, behind a large EXIF,
 * XMP or ICC segment (each up to 64 KB, an ICC profile split over several).
 * The walk reads a further window wherever a segment runs past the last one,
 * at most this many windows in all, however the file is crafted.
 */
const MAX_JPEG_WINDOWS = 64;

export async function probeDimensions(blob) {
  const head = await readBytes(blob, MAX_PROBE_BYTES);
  // BMP is probed, but otherwise unknown to the library, so `formatOf` leaves it out.
  const format = formatOf(head) ?? (head[0] === 0x42 && head[1] === 0x4d ? 'bmp' : null); // "BM"
  if (format === 'jpeg') return probeJpeg(blob, head);
  return { png: probePng, webp: probeWebp, gif: probeGif, bmp: probeBmp }[format]?.(head) ?? null;
}

/**
 * The canonical format a blob's bytes really are, from their signature, or
 * `null` when there is none to read (SVG is text). A canvas can label bytes
 * as a format it can't encode (COR-02, CMP-16), so results are named by this,
 * never by a label.
 */
export async function sniffFormat(blob) {
  return formatOf(await readBytes(blob, 64));
}

/**
 * Whether a GIF, PNG or WebP holds more than one frame: animated GIF, APNG or
 * animated WebP. A re-encode would keep the first frame only (COR-16), so
 * these come back untouched. Read from headers, never decoded: an APNG
 * declares its frames before its first image data, so its chunk headers are
 * read up to there, however large the chunks before it; an animated WebP sets
 * a flag in its first chunk; a GIF is walked block by block to its second
 * frame, so it is read whole.
 */
export async function isAnimated(blob, format) {
  if (format === 'png') {
    // Chunks: length, type, data, CRC. https://www.w3.org/TR/png/#acTL-chunk
    for (let o = 8, c; (c = await readBytes(blob.slice(o), 12)).length === 12; o += 12 + readUint32BE(c, 0)) {
      const type = fourCC(c, 4);
      if (type === 'acTL') return readUint32BE(c, 8) > 1;
      if (type === 'IDAT') break;
    }
  }
  const b = await readBytes(blob, format === 'gif' ? blob.size : 32);
  if (format === 'webp') return fourCC(b, 12) === 'VP8X' && (b[20] & 2) > 0;
  if (format === 'gif') {
    let frames = 0;
    return someGifFrame(b, () => ++frames > 1);
  }
  return false;
}

/**
 * Walks a GIF's blocks, calling `frame(offset)` at each frame's image
 * descriptor until it returns true, and says whether one did. After the
 * 13-byte header and the global colour table: extensions (0x21) and frames
 * (0x2C), each ending in data sub-blocks, until the trailer (0x3B).
 * https://www.w3.org/Graphics/GIF/spec-gif89a.txt
 */
function someGifFrame(b, frame) {
  // A colour table, when the flag (0x80) is set, of 2 ** (n + 1) RGB entries.
  const colours = (packed) => packed >> 7 && 6 << (packed & 7);
  for (let o = 13 + colours(b[10]); o < b.length && b[o] !== 0x3b; o++) {
    if (b[o] !== 0x2c) o += 2; // an extension: introducer, label
    else if (frame(o)) return true;
    else o += 11 + colours(b[o + 9]); // a frame: descriptor, colour table, LZW code size
    while (b[o]) o += b[o] + 1;
  }
  return false;
}

/**
 * The first `length` bytes of `blob`. Every read of blob bytes in src/ goes
 * through here: `Blob.arrayBuffer` arrived only in Safari 14, below the
 * documented floor of 13.1, where `Response` reads the same bytes.
 */
export async function readBytes(blob, length) {
  const head = blob.slice(0, length);
  return new Uint8Array(await (head.arrayBuffer ? head.arrayBuffer() : new Response(head).arrayBuffer()));
}

/**
 * Whether a JPEG, PNG or WebP stops before its end, as a broken download does
 * (COR-07). Firefox and Safari decode what arrived and leave the rest blank,
 * so this reads the bytes instead of trusting the decoder. A complete file's
 * end is found in its last 64 KB, so the common case costs a few small reads.
 *   • JPEG: an EOI (FF D9) after the first SOS, searched back from the end,
 *     so data after the EOI (a Motion Photo's video) still passes. Coded scan
 *     data never holds FF D9, and an EXIF thumbnail's EOI comes before the SOS.
 *   • PNG: an IEND chunk. • WebP: the size its RIFF header declares.
 * Segments it can't walk are left to the decoder, never refused here.
 */
export async function isTruncated(blob) {
  const head = await readBytes(blob, 64);
  const format = formatOf(head);
  if (format === 'webp') return readUint32LE(head, 4) + 8 > blob.size;
  if (format === 'png') return !(await foundAfter(blob, IEND, 8));
  if (format !== 'jpeg') return false;
  const scan = await startOfScan(blob);
  return scan >= 0 && !(await foundAfter(blob, EOI, scan));
}

const EOI = [0xff, 0xd9];
const IEND = [0x49, 0x45, 0x4e, 0x44];
const TAIL_BYTES = 65536;

/** Whether `needle` occurs at or after offset `from`, searched back from the end a chunk at a time. */
async function foundAfter(blob, needle, from) {
  for (let end = blob.size; end > from; end -= TAIL_BYTES) {
    // Chunks overlap by one needle, so a match across their border is found.
    const b = await readBytes(blob.slice(Math.max(from, end - TAIL_BYTES - needle.length + 1), end), TAIL_BYTES + needle.length);
    for (let i = b.length - needle.length; i >= 0 && (i = b.lastIndexOf(needle[0], i)) >= 0; i--) {
      if (needle.every((byte, j) => b[i + j] === byte)) return true;
    }
  }
  return false;
}

/**
 * The offset of a JPEG's first SOS (FF DA), walking segment headers through
 * 64 KB reads: `blob.size` when the file ends before one, -1 when the bytes
 * there aren't a segment (fill bytes, or not a JPEG at all).
 */
async function startOfScan(blob) {
  for (let offset = 2, base = 0, b = new Uint8Array(0); ; offset += 2 + readUint16BE(b, offset - base + 2)) {
    if (offset + 4 > base + b.length) {
      b = await readBytes(blob.slice((base = offset)), TAIL_BYTES);
      if (b.length < 4) return blob.size;
    }
    const marker = b[offset - base + 1];
    if (b[offset - base] !== 0xff || marker === 0xff) return -1;
    if (marker === 0xda) return offset;
  }
}

// An ISOBMFF file (`ftyp`, as MP4 also is) is AVIF when an AVIF brand
// appears in its ftyp box, else HEIC when a HEIF one does.
function formatOf(b) {
  const tag = fourCC(b, 0);
  const brands = fourCC(b, 4) === 'ftyp' ? String.fromCharCode(...b.subarray(8, readUint32BE(b, 0))) : '';
  return b[0] === 0xff && b[1] === 0xd8 ? 'jpeg'
    : tag === '\x89PNG' ? 'png'
    : tag === 'GIF8' ? 'gif'
    : tag === 'RIFF' && fourCC(b, 8) === 'WEBP' ? 'webp'
    : /avi[fos]/.test(brands) ? 'avif'
    : /he[iv][cxms]|m[is]f1/.test(brands) ? 'heic'
    : null;
}

// Each probe below runs only on bytes that `formatOf` named its format.

// PNG: an 8-byte signature, then the IHDR chunk's width/height at a fixed
// offset (big-endian uint32 each). https://www.w3.org/TR/png/#11IHDR
function probePng(b) {
  if (b.length < 24 || fourCC(b, 12) !== 'IHDR') return null;
  return { width: readUint32BE(b, 16), height: readUint32BE(b, 20) };
}

// JPEG: walk marker segments from the SOI (0xFFD8) looking for a Start-Of-Frame
// marker (0xFFC0-0xFFCF, excluding the non-frame markers 0xC4/0xC8/0xCC), whose
// payload starts with 1 byte precision, then height/width as big-endian uint16.
// `b` starts as the file's first window; past it, the walk reads a window
// from wherever it has got to, up to MAX_JPEG_WINDOWS.
async function probeJpeg(blob, b) {
  // `start`: where the window `b` starts in the file.
  for (let offset = 2, start = 0, windows = 1; ; ) {
    const i = offset - start;
    // A marker, its length and, for a frame header, the size after them: 9 bytes.
    if (i + 9 > b.length) {
      // The file's end (a truncated one, too), or the bound.
      if (start + b.length >= blob.size || windows++ >= MAX_JPEG_WINDOWS) return null;
      b = await readBytes(blob.slice((start = offset)), MAX_PROBE_BYTES);
      continue;
    }
    const marker = b[i + 1];
    if (b[i] !== 0xff || marker === 0xff) { offset++; continue; } // a stray or fill byte

    // Markers with no length field: SOI/EOI, restart markers, TEM, stuffed 0xFF00.
    if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || marker === 0x00 ||
        (marker >= 0xd0 && marker <= 0xd7)) {
      offset += 2;
      continue;
    }

    const isSOF = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isSOF) return { height: readUint16BE(b, i + 5), width: readUint16BE(b, i + 7) };

    if (marker === 0xda) return null; // Start of Scan — no SOF found before pixel data

    offset += 2 + readUint16BE(b, i + 2); // the length includes its own 2 bytes
  }
}

// GIF: the logical screen's width and height (little-endian uint16) at offset 6,
// widened to the first frame's extent: browsers grow the image to fit a frame
// that overflows the screen, so a tiny screen can't hide a huge frame.
// Bytes past a truncated file's end read as 0, so need no bounds check.
function probeGif(b) {
  const size = { width: readUint16LE(b, 6), height: readUint16LE(b, 8) };
  someGifFrame(b, (o) => {
    // The descriptor: separator, then left, top, width, height.
    size.width = Math.max(size.width, readUint16LE(b, o + 1) + readUint16LE(b, o + 5));
    size.height = Math.max(size.height, readUint16LE(b, o + 3) + readUint16LE(b, o + 7));
    return true;
  });
  return size;
}

// BMP: a 14-byte file header, then the DIB header, whose own size gives its
// layout: 12 bytes (OS/2's BITMAPCOREHEADER) holds uint16 width and height,
// every later layout int32s, where a negative height means rows run top-down.
// https://learn.microsoft.com/windows/win32/gdi/bitmap-header-types
function probeBmp(b) {
  if (b.length < 26) return null;
  if (readUint32LE(b, 14) === 12) return { width: readUint16LE(b, 18), height: readUint16LE(b, 20) };
  return { width: Math.abs(readUint32LE(b, 18) | 0), height: Math.abs(readUint32LE(b, 22) | 0) };
}

// WebP: a RIFF/"WEBP" container, then one of three chunk layouts, each encoding
// dimensions differently. https://developers.google.com/speed/webp/docs/riff_container
function probeWebp(b) {
  if (b.length < 30) return null;

  switch (fourCC(b, 12)) {
    case 'VP8 ': // lossy: 14-bit width/height (+2-bit scale, ignored) at a fixed offset
      return { width: readUint16LE(b, 26) & 0x3fff, height: readUint16LE(b, 28) & 0x3fff };
    case 'VP8L': { // lossless: width-1/height-1 bit-packed into 4 little-endian bytes
      const bits = readUint32LE(b, 21);
      return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
    }
    case 'VP8X': // extended (alpha/animation/metadata): 24-bit width-1/height-1, little-endian
      return {
        width: 1 + (b[24] | (b[25] << 8) | (b[26] << 16)),
        height: 1 + (b[27] | (b[28] << 8) | (b[29] << 16)),
      };
    default:
      return null;
  }
}

function fourCC(b, offset) {
  return String.fromCharCode(b[offset], b[offset + 1], b[offset + 2], b[offset + 3]);
}
function readUint16BE(b, offset) { return (b[offset] << 8) | b[offset + 1]; }
function readUint16LE(b, offset) { return b[offset] | (b[offset + 1] << 8); }
function readUint32BE(b, offset) {
  return ((b[offset] << 24) | (b[offset + 1] << 16) | (b[offset + 2] << 8) | b[offset + 3]) >>> 0;
}
function readUint32LE(b, offset) {
  return (b[offset] | (b[offset + 1] << 8) | (b[offset + 2] << 16) | (b[offset + 3] << 24)) >>> 0;
}
