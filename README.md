<!--
  The repository's front page on GitHub. It is written to be read top to bottom
  in under three minutes: the problem, the fix in a few lines, the proof, the
  honest limits, then where the project came from. Full API and edge cases live
  in packages/compresso/README.md (the npm page), so this one stays short.
  Anchors that outside sites link to (comparison, batch--parallel-compression,
  browser-support, never-bigger-and-its-limits) are checked by
  packages/compresso/test/readmes.test.js: keep those headings as they are.
-->

<!-- Hero: a real result, not a mock-up. "Happy dog at Anjuna Beach" by Samantha Scholl (CC0, via
     Wikimedia Commons), the 11.3 MB original, through Compresso's upload setting with a 2 MB limit:
     268 KB. Measured by compresso-apps shorts/scripts/measure.mjs (src/measured.json, "deadline"). -->
<p align="center">
  <a href="https://compresso.izaias.xyz/image/">
    <img src=".github/assets/hero.jpg" alt="An 11.3 MB photo of a dog, refused by a 2 MB upload limit, compressed in the browser to 268 KB" width="800" />
  </a>
</p>

<h1 align="center">compresso.js</h1>

<p align="center">
  <strong>Compress, resize and convert images in the browser, before they upload.</strong><br />
  Under 7 KB gzipped. HEIC from iPhones. Never bigger by default. No server.
</p>

<!-- Badges come from the `badges` branch, refreshed daily by .github/workflows/badges.yml (its header says why). -->
<p align="center">
  <a href="https://www.npmjs.com/package/compresso.js"><img src="https://raw.githubusercontent.com/iziuqo/compresso/badges/npm.svg" alt="npm version" /></a>
  <a href="https://github.com/iziuqo/compresso/blob/main/packages/compresso/package.json"><img src="https://raw.githubusercontent.com/iziuqo/compresso/badges/size.svg" alt="min+gzip size" /></a>
  <a href="https://www.npmjs.com/package/compresso.js"><img src="https://raw.githubusercontent.com/iziuqo/compresso/badges/types.svg" alt="TypeScript types" /></a>
  <a href="https://github.com/iziuqo/compresso/blob/main/LICENSE"><img src="https://raw.githubusercontent.com/iziuqo/compresso/badges/license.svg" alt="MIT license" /></a>
</p>

<p align="center">
  <a href="https://compresso.izaias.xyz/image/"><strong>Try it on your own photos</strong></a> ·
  <a href="https://compresso.izaias.xyz/video/">Video (beta)</a> ·
  <a href="https://compresso.izaias.xyz/docs">Docs</a> ·
  <a href="#comparison">Compare</a> ·
  <a href="#why-this-exists">Why this exists</a>
</p>

<!-- Who this is: search engines and AI answers mix up the many products named Compresso. -->
<p align="center">
  From the maker of <strong>Compresso: Photo Compressor</strong>, the free app for
  <a href="https://apps.apple.com/app/id6829326032">iPhone</a> and
  <a href="https://play.google.com/store/apps/details?id=xyz.izaias.compresso">Android</a>.
  Its <a href="https://compresso.izaias.xyz/image/">web version</a> runs on this library.
</p>

---

The form takes 2 MB. The phone took 11.3 MB. So the form says **“File too large”**, and what
to do next is left to whoever is holding the phone.

That part is the form's job. compresso.js does it in the browser, in a few lines, before the
upload starts.

## Quick start

```bash
npm install compresso.js
```

The stable release on npm is 1.0.3. It already keeps the never-bigger rule. The `kept`,
`reason` and `missedTarget` fields used below, and the optional `heic-to` decoder, arrive in 1.1;
to use them today, `npm install compresso.js@next`.

```js
import { compress } from 'compresso.js';

const input = document.querySelector('input[type="file"]');

input.addEventListener('change', async () => {
  const result = await compress(input.files[0], {
    maxSizeMB: 2,   // the form's limit
    format: 'auto', // the best format this browser can really encode
  });

  const body = new FormData();
  body.append('photo', result.file);
  await fetch('/upload', { method: 'POST', body });
});
```

The server receives the smaller file; the work happens before the request. Compresso doesn't
assume a re-encode is smaller: it compares the result with the original and keeps the original
when that's the better file. `maxSizeMB` is a target: `result.missedTarget` says when a photo couldn't reach it.

<p align="center">
  <a href="https://compresso.izaias.xyz/image/">
    <img src=".github/assets/demo.gif" alt="Six photos dropped into the Compresso web app shrink by 59–82% in the browser, with a before/after slider" width="800" />
  </a>
  <br /><sub>Six sample photos in the live demo, 59–82% smaller. <a href="https://compresso.izaias.xyz/image/">Try yours.</a></sub>
</p>

## Why Compresso

- **Small.** Under 7 KB gzipped, no runtime dependencies in the core: just the browser's own
  Canvas API, no WASM, no bundled codecs.
- **Reads iPhone HEIC.** Safari 17+ decodes HEIC itself. Other browsers load the optional
  [`heic-to`](https://www.npmjs.com/package/heic-to) decoder (LGPL-3.0, about 0.8 MB gzipped) the
  first time a HEIC file appears, and never before.
- **Never bigger.** With the default `format: 'auto'`, a lossy result is never larger than the
  source. If no encode beats it, you get the original back and the result says so (`kept: true`).
- **Hits a size limit.** `maxSizeMB` finds the highest quality that fits, then steps the size down
  if it must. `missedTarget` tells you when even that wasn't enough.
- **Batches without freezing the page.** `compresso.js/pool` compresses in parallel on Web Workers and
  falls back to the same API on the main thread where workers aren't available.
- **Checks real output.** `'auto'` test-encodes each format instead of relying on what the
  browser says it supports: WebP in Chrome, Edge and Firefox, JPEG in Safari.
- **Nothing leaves the device.** No server, no API key, no third party ever sees the image.

## Comparison

Compresso next to three established browser-side image libraries, checked on 2026-11-15:

| | **compresso.js** | compressorjs | browser-image-compression | pica |
|---|:---:|:---:|:---:|:---:|
| Bundle, min+gzip <sup>1</sup> | **6.7 KB** | 5.2 KB | 20.8 KB | 16.3 KB |
| Runtime dependencies <sup>2</sup> | **0** in the core; `heic-to` optional, for HEIC | 2 | 1 | 2 |
| HEIC / HEIF input | **✅** (natively in Safari, `heic-to` elsewhere) | ❌ | ❌ | ❌ |
| Picks the best format the browser encodes | **✅** | ❌ | ❌ | ❌ |
| Returns the original when no encode is smaller | ✅ with `format: 'auto'` | ✅ (`strict`, on by default) | ❌ | not applicable (resizes only) |
| Target file size | ✅ `maxSizeMB`, a target; `missedTarget` says when it's missed | ❌ | ✅ `maxSizeMB` | ❌ |
| Keeps EXIF metadata | ❌ (an original that comes back keeps its own) | ✅ `retainExif` (JPEG) | ✅ `preserveExif` | ❌ |
| Non-blocking (Web Worker) | **✅** (`compresso.js/pool`) | ❌ | ✅ | ✅ |
| API style | Promise | Callbacks | Promise | Promise |
| TypeScript types | ✅ | ✅ | ✅ | ✅ |
| Latest release <sup>3</sup> | 1.0.3, 2026-11-08 | 1.4.0, 2026-10-01 | 2.0.2, 2023-03-06 | 10.0.3, 2026-08-15 |
| License | MIT | MIT | MIT | MIT |

<sup>1</sup> Each package's default export bundled with esbuild (`--bundle --minify --format=esm`, dependencies included) and gzipped at level 9. compresso.js is this repository's main entry as it heads for 1.1, every export included; `compress()` alone is 6.0 KB. <sup>2</sup> The `dependencies` of each package's latest version on npm. <sup>3</sup> The publish date of each package's `latest` on npm. Features are from each package's own documentation and source at those versions.

**When not to use Compresso:** on a server, use [sharp](https://github.com/lovell/sharp). For
pixel-level editing, use [Jimp](https://github.com/jimp-dev/jimp). If all you need is the finest
downscale, [pica](https://github.com/nodeca/pica) specializes in exactly that. Compresso is for
one job: making the images people pick lighter, in the browser, before upload.

## Batch & parallel compression

```js
import { createPool } from 'compresso.js/pool';

const input = document.querySelector('input[type="file"]');
const pool = createPool();

// Files run in parallel and finish in any order; one failure never sinks the batch.
const results = await pool.compressMany(input.files, { format: 'auto' }, (e) => {
  console.log(`${Math.round(e.overallProgress * 100)}% of ${e.totalFiles} files`);
});

const uploads = results.filter((r) => r.status === 'fulfilled').map((r) => r.value.file);
pool.destroy();
```

A worker that crashes or goes quiet (iOS backgrounding a tab, say) is replaced on its own, and
`pool.stats()` says when that happened. In headless Chromium 158 on a 4-core cloud machine, a
48 MP photo took about 2.8 s either way, but the page blocked for up to 0.3 s at a time without
the pool and never more than about 15 ms with it. Phones are slower, and Firefox and Safari
aren't measured yet. Cancelling, CSP and every
option are in the [package README](packages/compresso/README.md#batch--workers).

## Browser support

| | Chrome, Edge, Samsung Internet | Firefox | Safari (macOS) | Safari (iOS, iPadOS) |
|---|---|---|---|---|
| **Input:** JPEG, PNG, GIF, WebP, AVIF | ✅ | ✅ | ✅ (WebP 14+, AVIF 16.4+) | ✅ (WebP 14+, AVIF 16.4+) |
| **Input:** HEIC / HEIF | with `heic-to` | with `heic-to` | ✅ (17+) | ✅ (17+) |
| `format: 'auto'` gives | WebP | WebP | JPEG | JPEG |
| Oldest version for `compress()` | 81 (Samsung Internet 13) | 74 | 13.1 | 13.4 |

Output is what the browser really encodes, measured on every pull request in Chromium, Firefox and
WebKit, in the oldest and newest iOS simulators, and on real iPhones with iOS 17.6 and 26.6 through
BrowserStack. AVIF output isn't used anywhere yet because no browser tested truly encodes it (iOS
26 labels lossless bytes as AVIF; compresso.js checks the bytes). The full matrix, including the
pool and the planner, is in the [package README](packages/compresso/README.md).

## Video in the browser

**Beta, on the `next` channel** (`npm i compresso.js@next mediabunny`). `compresso.js/video`
makes a clip fit a size limit with WebCodecs, in two encodes at most (three on an encoder
with a bitrate floor, such as Safari 26's), never bigger than the source, with no server. Try it at [compresso.izaias.xyz/video](https://compresso.izaias.xyz/video/).

```js
import { canCompressVideo, compressVideo } from 'compresso.js/video';

if ((await canCompressVideo(clip)).supported) {
  const { file, missedTarget } = await compressVideo(clip, { maxSizeMB: 8 });
}
```

It is tested on real iPhones, Pixel and Galaxy phones, a Mac and a Windows PC through
BrowserStack. Safari on iOS 16.4 to 17.x gets a clear `'no-encoder'` answer from
`canCompressVideo()` rather than a broken file. Codecs, sound and phone clips are in
the [package README](packages/compresso/README.md#video-in-the-browser). The stable `latest`
release (1.0.3) is images only.

## Never bigger, and its limits

With `format: 'auto'`, or a format the source is already in, Compresso never returns a lossy file
larger than the source: when no encode is smaller, the source itself comes back with `kept: true`
and `reason: 'not-smaller'`. In Safari, which can only make JPEG here, `'auto'` caps a photo at a
2048 px long edge (never below a 720 px short edge) unless you set `maxWidth` or `maxHeight`, since a full-size JPEG can outgrow the
original.

The limits:

- An **explicit format is honoured** even when the file grows (`format: 'png'` from a JPEG can be
  ten times larger). A negative `savings` shows it.
- **PNG output** is lossless, so quality doesn't shrink it.
- A **URL source** reports `originalSize: 0`, and the server must allow CORS.
- A **re-encoded image has no metadata** (no EXIF, no GPS). A **kept original** is the original's
  bytes, GPS included, so check `kept` if location must go.

## FAQ

### How do I compress an image in the browser before uploading?
Pass the file from an `<input type="file">` to `compress(file, { maxSizeMB, format: 'auto' })` and
upload `result.file`. Everything runs on the device, so nothing leaves the browser until you upload
it. See [Quick start](#quick-start).

### How do I convert a HEIC image to JPEG or WebP in JavaScript?
Pass the `.heic` or `.heif` file straight to `compress(file, { format: 'auto' })`. Safari decodes it
natively; other browsers use the optional `heic-to` decoder. Output is always a web format. See
[HEIC/HEIF input](packages/compresso/README.md#heicheif-input), including how to leave the decoder out.

### Why did my compressed image get *bigger* than the original?
Re-encoding an already efficient file can inflate it. With `format: 'auto'` that never reaches you:
the original comes back with `kept: true`. An explicit `format` is a request to convert, so it is
honoured and a negative `savings` shows the growth. See
[Never bigger, and its limits](#never-bigger-and-its-limits).

### Does it keep EXIF and GPS data?
Not on a re-encode: the result has no metadata. An original that comes back untouched (`kept: true`)
keeps all of its own, GPS included.

### Does it need a server or backend?
No. It runs entirely in the browser on the Canvas API, with no API keys and no third party.

### Does it work with React, Vue, Svelte, Angular and Next.js?
Yes, it's framework-agnostic. There are small, copyable examples for each in
[`examples/`](examples/).

### How do I compress many images in parallel without blocking the UI?
Use `createPool()` from `compresso.js/pool`. It has the same API on Web Workers and falls back to
the main thread on its own. See [Batch & parallel compression](#batch--parallel-compression).

### My site has a strict CSP. Why does HEIC input fail?
The HEIC decoder needs `'unsafe-eval'` in `script-src` and `blob:` in `worker-src`; the pool needs
`worker-src 'self'`. The core needs nothing beyond `script-src 'self'`. Full policy in the
[package README](packages/compresso/README.md#content-security-policy).

### How do I compress a video in the browser before upload?
Install the beta (`npm i compresso.js@next mediabunny`) and call `compressVideo(clip, { maxSizeMB })`
from `compresso.js/video`. See [Video in the browser](#video-in-the-browser).

## Why this exists

Compresso began as a research question. [Izaias Cavalcanti](https://portfolio.izaias.xyz/work/compresso),
a product designer, studied why simple document uploads fail people on government, banking and
health portals. The same problem appeared across very different services: people were expected
to resize, convert or compress their documents themselves, often on a phone. His paper calls it
[externalized processing](https://github.com/iziuqo/compresso/blob/main/_articles/%5BIzaias%5D%20Cognitive%20Distance%20in%20Document%20Submission%20Systems.pdf).

compresso.js is the fix that came out of it: the form does that work itself, before the upload.
The same library now runs the free [iPhone](https://apps.apple.com/app/id6829326032) and
[Android](https://play.google.com/store/apps/details?id=xyz.izaias.compresso) apps and the
[web app](https://compresso.izaias.xyz/image/), so the photos in this 31-second film were made
lighter by the code in this repo.

<!-- GitHub can't embed YouTube, so the poster links to the film. -->
<p align="center">
  <a href="https://youtu.be/MeIz7RAZlbc">
    <img src=".github/assets/launch-film.jpg" alt="Watch the 31-second Compresso film on YouTube" width="800" />
  </a>
</p>

The longer story is in [the case study](https://portfolio.izaias.xyz/work/compresso) and the
[design file on Figma Community](https://www.figma.com/community/file/1711939185360317203).

## Contributing

Found a browser or a photo that behaves differently? An issue with a file that reproduces it is
the most useful thing you can send. Framework recipes and benchmark photos are welcome too. Start with
[CONTRIBUTING.md](CONTRIBUTING.md) and the
[good first issues](https://github.com/iziuqo/compresso/labels/good%20first%20issue).

## Support

compresso.js is free and MIT licensed. If you find it useful, a star helps other developers
discover it. You can also [sponsor Izaias on GitHub](https://github.com/sponsors/iziuqo).

## License

[MIT](LICENSE) © Izaias Cavalcanti
