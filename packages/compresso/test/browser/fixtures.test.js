import { describe, expect, it } from 'vitest';
import { compress } from '../../src/compress.js';
import { FIXTURES, fixture, generatedImage } from './support/fixtures.js';
import { expectHonestResult, expectUpright } from './support/honest.js';
import { itTracked } from './support/known-bugs.js';
import { bmpFlood, gifFlood, lateJpegFlood } from '../support/floods.js';

/** Every committed fixture except the two that must be refused (below): the pixel flood and the truncated JPEG. */
const DECODABLE = Object.keys(FIXTURES).filter((file) => file !== 'pixel-flood.png' && file !== 'photo-truncated.jpg');

describe('the committed corpus through compress(), every engine', () => {
  for (const file of DECODABLE) {
    itTracked(`corpus/${file}`, `${file} (${FIXTURES[file].stresses}) gives an honest result`, async () => {
      const source = await fixture(file);
      const result = await compress(source);
      expect([result.originalWidth, result.originalHeight]).toEqual([FIXTURES[file].width, FIXTURES[file].height]);
      await expectHonestResult(result, source);
    });
  }

  for (const file of DECODABLE.filter((name) => FIXTURES[name].orientation)) {
    it(`${file} comes out upright, not rotated or mirrored`, async () => {
      await expectUpright(await compress(await fixture(file)));
    });
  }

  it('pixel-flood.png is refused before decode', async () => {
    await expect(compress(await fixture('pixel-flood.png'))).rejects.toMatchObject({ kind: 'too-large' });
  });

  it('photo-truncated.jpg is refused, not drawn half blank (COR-07)', async () => {
    await expect(compress(await fixture('photo-truncated.jpg'))).rejects.toMatchObject({ kind: 'decode' });
  });

  // Header-only files a real decode can't read: a `too-large` rejection, not a
  // decode error, shows the header check refused them first (D6).
  const floods = {
    GIF: () => gifFlood(60000, 60000),
    'GIF with a 1 × 1 screen': () => gifFlood(60000, 60000, { screen: [1, 1] }),
    BMP: () => bmpFlood(20000, 20000),
    'top-down BMP': () => bmpFlood(20000, -20000),
    'JPEG with its frame header past 64 KB': () => lateJpegFlood(20000, 20000),
  };
  for (const [name, flood] of Object.entries(floods)) {
    it(`a ${name} flood is refused before decode`, async () => {
      await expect(compress(flood())).rejects.toMatchObject({ kind: 'too-large', message: expect.stringContaining('maxInputPixels') });
    });
  }
});

describe('generated large images', () => {
  it('draws the requested size, so large cases need no committed bytes', async () => {
    const image = await generatedImage(4000, 3000);
    const result = await compress(image);
    expect([result.originalWidth, result.originalHeight]).toEqual([4000, 3000]);
    await expectHonestResult(result, image);
  });
});
