/**
 * The PDF file format, as little of it as photo pages need: reading what a
 * JPEG's headers say (size, colour channels, orientation), placing it on a
 * page, and writing the file around the JPEG bytes as they are. Used by
 * `imagesToPdf()` (pdf.js); kept apart from it so it can be tested in Node,
 * with no browser to compress in.
 */

/** Page sizes in PDF points (1/72 inch), portrait. */
const PAGE_SIZES = { a4: [595.28, 841.89], letter: [612, 792] };
/** Points per pixel when a photo is drawn at 96 dpi, the most it is ever enlarged. */
const POINTS_PER_PIXEL = 0.75;

/**
 * Where a photo goes: its page size and the box it is drawn in, both in
 * points, centred, scaled to fit inside the margins and never past 96 dpi,
 * so a small screenshot stays sharp. A wide photo turns a paper page
 * landscape; an 'image' page is the photo's own size, with no margin.
 */
export function layout(jpeg, pageSize, margin) {
  const turned = jpeg.orientation >= 5; // EXIF 5-8 swap width and height
  const width = turned ? jpeg.height : jpeg.width;
  const height = turned ? jpeg.width : jpeg.height;
  const paper = PAGE_SIZES[pageSize];
  let [pageWidth, pageHeight] = paper ?? [width * POINTS_PER_PIXEL, height * POINTS_PER_PIXEL];
  if (paper && width > height) [pageWidth, pageHeight] = [pageHeight, pageWidth];
  const inset = paper ? margin : 0;
  const scale = Math.min(POINTS_PER_PIXEL, (pageWidth - 2 * inset) / width, (pageHeight - 2 * inset) / height);
  const box = [(pageWidth - width * scale) / 2, (pageHeight - height * scale) / 2, width * scale, height * scale];
  return { jpeg, page: [pageWidth, pageHeight], box };
}

/**
 * How each EXIF orientation maps the stored image onto the upright box, as
 * [x from u, x from v, x offset, y from u, y from v, y offset], where u and v
 * run 0-1 across the stored image (v up, as PDF draws images) and x and y
 * across the box. Only a kept source carries an orientation: the core
 * engine's own encodes are already upright (orientation 1).
 */
const ORIENTATIONS = [
  null,
  [1, 0, 0, 0, 1, 0], // 1: upright
  [-1, 0, 1, 0, 1, 0], // 2: mirrored
  [-1, 0, 1, 0, -1, 1], // 3: upside down
  [1, 0, 0, 0, -1, 1], // 4: mirrored upside down
  [0, -1, 1, -1, 0, 1], // 5: mirrored, turned
  [0, 1, 0, -1, 0, 1], // 6: turned a quarter clockwise (most portrait phone photos)
  [0, 1, 0, 1, 0, 0], // 7: mirrored, turned back
  [0, -1, 1, 1, 0, 0], // 8: turned a quarter anticlockwise
];

/**
 * Write the PDF: a catalog, a page tree, and for each page a page object, a
 * content stream that draws the photo and the photo itself, then the
 * cross-reference table PDF readers seek with. The photos' bytes go into the
 * Blob as they are, never copied into one big buffer. PDF 1.4, which every
 * reader opens. https://opensource.adobe.com/dc-acrobat-sdk-docs/pdfstandards/PDF32000_2008.pdf
 */
export function writePdf(pages) {
  const parts = [];
  const offsets = [];
  let length = 0;
  const push = (part) => {
    parts.push(part);
    length += typeof part === 'string' ? part.length : part.size ?? part.length;
  };
  const object = (id, dictionary, stream) => {
    offsets[id] = length;
    push(`${id} 0 obj\n${dictionary}\n`);
    if (stream) {
      push('stream\n');
      push(stream);
      push('\nendstream\n');
    }
    push('endobj\n');
  };
  const number = (value) => String(+value.toFixed(3));
  // The header, then a comment of bytes over 127 that marks the file as binary.
  push('%PDF-1.4\n');
  push(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

  // Page i is objects 3i+3 (page), 3i+4 (its content) and 3i+5 (its photo).
  const kids = pages.map((_, i) => `${3 * i + 3} 0 R`).join(' ');
  object(1, '<< /Type /Catalog /Pages 2 0 R >>');
  object(2, `<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`);
  pages.forEach(({ jpeg, page, box }, i) => {
    const id = 3 * i + 3;
    const [x, y, width, height] = box;
    const [xu, xv, x0, yu, yv, y0] = ORIENTATIONS[jpeg.orientation] ?? ORIENTATIONS[1];
    const matrix = [width * xu, height * yu, width * xv, height * yv, x + width * x0, y + height * y0];
    const draw = `q ${matrix.map(number).join(' ')} cm /Photo Do Q`;
    object(id, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${page.map(number).join(' ')}] /Resources << /XObject << /Photo ${id + 2} 0 R >> >> /Contents ${id + 1} 0 R >>`);
    object(id + 1, `<< /Length ${draw.length} >>`, draw);
    object(id + 2, `<< /Type /XObject /Subtype /Image /Width ${jpeg.width} /Height ${jpeg.height} /ColorSpace /${jpeg.colorSpace} /BitsPerComponent 8 /Filter /DCTDecode${jpeg.decode} /Length ${jpeg.blob.size} >>`, jpeg.blob);
  });

  const count = offsets.length;
  const xref = length;
  // Each entry is exactly 20 bytes: offset, generation, in use, end of line.
  const entries = offsets.slice(1).map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('');
  push(`xref\n0 ${count}\n0000000000 65535 f \n${entries}trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(parts, { type: 'application/pdf' });
}

const COLOR_SPACES = { 1: 'DeviceGray', 3: 'DeviceRGB', 4: 'DeviceCMYK' };

/**
 * What the PDF needs from a JPEG's headers, read segment by segment without
 * decoding: its stored size and colour channels (from the frame header), its
 * EXIF orientation, and whether Adobe software wrote it, since Adobe stores
 * CMYK inverted.
 */
export async function readJpeg(blob) {
  const read = async (offset, length) => new Uint8Array(await blob.slice(offset, offset + length).arrayBuffer());
  const u16 = (b, o) => (b[o] << 8) | b[o + 1];
  let orientation = 1;
  let adobe = false;
  for (let offset = 2; offset < blob.size; ) {
    const head = await read(offset, 4);
    if (head[0] !== 0xff) throw new TypeError('Not a JPEG');
    const marker = head[1];
    // Fill bytes and markers with no length field.
    if (marker === 0xff || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      offset += marker === 0xff ? 1 : 2;
      continue;
    }
    const size = u16(head, 2);
    if (marker === 0xe1) orientation = exifOrientation(await read(offset + 4, size - 2)) ?? orientation;
    if (marker === 0xee) adobe = String.fromCharCode(...(await read(offset + 4, 5))) === 'Adobe';
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      const frame = await read(offset + 4, 6);
      const channels = frame[5];
      if (!COLOR_SPACES[channels]) throw new TypeError(`A JPEG with ${channels} colour channels can't go in a PDF`);
      return {
        blob,
        width: u16(frame, 3),
        height: u16(frame, 1),
        colorSpace: COLOR_SPACES[channels],
        // Adobe's CMYK runs 1 to 0: tell the reader to flip it back.
        decode: channels === 4 && adobe ? ' /Decode [1 0 1 0 1 0 1 0]' : '',
        orientation,
      };
    }
    if (marker === 0xda) break; // pixel data, and no frame header before it
    offset += 2 + size;
  }
  throw new TypeError('Not a JPEG: no frame header');
}

/**
 * The orientation tag (0x0112) from an APP1 segment's EXIF, or null when it
 * has none. EXIF is a TIFF: a byte order mark, then the first directory's
 * offset, whose 12-byte entries hold the tags.
 */
function exifOrientation(b) {
  if (String.fromCharCode(...b.subarray(0, 4)) !== 'Exif') return null;
  const tiff = 6;
  const little = b[tiff] === 0x49;
  const u16 = (o) => (little ? b[o] | (b[o + 1] << 8) : (b[o] << 8) | b[o + 1]);
  const u32 = (o) => (little ? u16(o) + u16(o + 2) * 65536 : u16(o) * 65536 + u16(o + 2));
  const directory = tiff + u32(tiff + 4);
  for (let i = 0, count = u16(directory); i < count; i++) {
    const entry = directory + 2 + 12 * i;
    if (entry + 10 > b.length) break;
    if (u16(entry) === 0x0112) {
      const value = u16(entry + 8);
      return value >= 1 && value <= 8 ? value : null;
    }
  }
  return null;
}
