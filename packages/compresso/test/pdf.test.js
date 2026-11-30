/**
 * The PDF writer behind `imagesToPdf()` (src/pdf-file.js), in plain Node:
 * what it reads from a JPEG's headers, where it places a photo, and that the
 * file it writes is one a PDF reader can seek through. The whole job, with
 * the browser compressing, is in test/browser/pdf.test.js.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { layout, readJpeg, writePdf } from '../src/pdf-file.js';

const fixture = (name) => new Blob([readFileSync(new URL(`./fixtures/${name}`, import.meta.url))], { type: 'image/jpeg' });
const ORIENTATIONS = [1, 2, 3, 4, 5, 6, 7, 8];

/** A PDF's bytes as text, one character per byte, so offsets are byte offsets. */
const latin1 = async (blob) => Buffer.from(await blob.arrayBuffer()).toString('latin1');

/** pdftoppm (poppler) renders pages where it is installed; CI's Node job skips that check. */
const hasPdftoppm = (() => {
  try {
    execFileSync('pdftoppm', ['-v'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();

describe('readJpeg', () => {
  it('reads the stored size, colour channels and EXIF orientation of every orientation fixture', async () => {
    for (const orientation of ORIENTATIONS) {
      const jpeg = await readJpeg(fixture(`orientation-${orientation}.jpg`));
      // Stored sideways for 5-8, so they display 48 × 32 like the rest.
      const stored = orientation >= 5 ? [32, 48] : [48, 32];
      expect([jpeg.width, jpeg.height, jpeg.orientation, jpeg.colorSpace], `orientation-${orientation}`).toEqual([...stored, orientation, 'DeviceRGB']);
    }
  });

  it('reads a JPEG with no EXIF as upright', async () => {
    expect((await readJpeg(fixture('sample.jpg'))).orientation).toBe(1);
  });

  it('refuses bytes that are not a JPEG', async () => {
    await expect(readJpeg(new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0])]))).rejects.toThrow(TypeError);
  });
});

describe('layout', () => {
  const photo = (width, height, orientation = 1) => ({ width, height, orientation });

  it('fits a photo inside the margins of an A4 page, centred', () => {
    const { page, box } = layout(photo(2480, 3508), 'a4', 36);
    expect(page).toEqual([595.28, 841.89]);
    const [x, y, width, height] = box;
    // A4 paper is a touch taller than this photo, so the width binds.
    expect(width).toBeCloseTo(595.28 - 72);
    expect(x).toBeCloseTo(36);
    expect(y).toBeCloseTo((841.89 - height) / 2);
  });

  it('turns the page landscape for a wide photo, counting EXIF rotation', () => {
    expect(layout(photo(4000, 3000), 'letter', 0).page).toEqual([792, 612]);
    // Stored wide, displayed tall: a portrait page.
    expect(layout(photo(4000, 3000, 6), 'letter', 0).page).toEqual([612, 792]);
  });

  it('never draws a small photo past 96 dpi', () => {
    expect(layout(photo(200, 100), 'a4', 36).box.slice(2)).toEqual([150, 75]);
  });

  it("sizes an 'image' page to the photo itself", () => {
    expect(layout(photo(800, 600), 'image', 0)).toMatchObject({ page: [600, 450], box: [0, 0, 600, 450] });
  });
});

describe('writePdf', () => {
  async function pdfOf(names, pageSize = 'a4') {
    const pages = [];
    for (const name of names) pages.push(layout(await readJpeg(fixture(name)), pageSize, 36));
    return writePdf(pages);
  }

  it('writes a cross-reference table whose every offset lands on its object', async () => {
    const text = await latin1(await pdfOf(['sample.jpg', 'orientation-6.jpg']));
    expect(text.startsWith('%PDF-1.4\n')).toBe(true);
    const xref = Number(text.match(/startxref\n(\d+)\n%%EOF\n$/)[1]);
    expect(text.slice(xref, xref + 5)).toBe('xref\n');
    const [, count] = text.slice(xref).match(/^xref\n0 (\d+)\n/);
    // Catalog, page tree, and three objects a page.
    expect(Number(count)).toBe(1 + 2 + 3 * 2);
    const entries = text.slice(xref).split('\n').slice(3, 3 + Number(count) - 1);
    entries.forEach((entry, i) => {
      expect(entry).toMatch(/^\d{10} 00000 n $/);
      const offset = Number(entry.slice(0, 10));
      expect(text.startsWith(`${i + 1} 0 obj\n`, offset), `object ${i + 1}`).toBe(true);
    });
  });

  it('embeds each JPEG byte for byte, with its length declared', async () => {
    const jpeg = fixture('sample.jpg');
    const text = await latin1(await pdfOf(['sample.jpg']));
    const bytes = Buffer.from(await jpeg.arrayBuffer()).toString('latin1');
    expect(text).toContain(`/Filter /DCTDecode /Length ${jpeg.size} >>\nstream\n${bytes}\nendstream`);
    expect(text).toContain('/Count 1');
  });

  it.skipIf(!hasPdftoppm)('draws every EXIF orientation upright (rendered with pdftoppm)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'compresso-pdf-'));
    const names = ORIENTATIONS.map((orientation) => `orientation-${orientation}.jpg`);
    writeFileSync(join(dir, 'all.pdf'), Buffer.from(await (await pdfOf(names, 'image')).arrayBuffer()));
    execFileSync('pdftoppm', ['-r', '96', join(dir, 'all.pdf'), join(dir, 'page')]);
    // TL red, TR green, BL blue, BR white, as test/browser/fixtures.test.js checks.
    const UPRIGHT = [[220, 20, 20], [20, 200, 20], [20, 20, 220], [240, 240, 240]];
    for (const orientation of ORIENTATIONS) {
      const ppm = readFileSync(join(dir, `page-${orientation}.ppm`));
      const [header, ...size] = ppm.toString('latin1').match(/^P6\s+(\d+)\s+(\d+)\s+255\s/);
      const [width, height] = size.map(Number);
      expect([width, height], `page ${orientation}`).toEqual([48, 32]);
      const pixel = (x, y) => [...ppm.subarray(header.length + 3 * (y * width + x)).subarray(0, 3)];
      [[12, 8], [36, 8], [12, 24], [36, 24]].forEach(([x, y], corner) => {
        pixel(x, y).forEach((channel, c) => expect(Math.abs(channel - UPRIGHT[corner][c]), `page ${orientation}, corner ${corner}`).toBeLessThan(48));
      });
    }
  });
});
