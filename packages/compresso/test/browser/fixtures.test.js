import { describe, expect, it } from 'vitest';
import { compress } from '../../src/compress.js';
import { FIXTURES, fixture, generatedImage } from './support/fixtures.js';
import { expectHonestResult, expectUpright } from './support/honest.js';
import { itTracked } from './support/known-bugs.js';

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
});

describe('generated large images', () => {
  it('draws the requested size, so large cases need no committed bytes', async () => {
    const image = await generatedImage(4000, 3000);
    const result = await compress(image);
    expect([result.originalWidth, result.originalHeight]).toEqual([4000, 3000]);
    await expectHonestResult(result, image);
  });
});
