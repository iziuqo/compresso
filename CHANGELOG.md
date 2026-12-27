# Changelog

All notable changes to `compresso.js` are documented here. The format is based on
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Fixed
- **The `EncodingError` retry in `compressVideo` runs on software codecs.**
  Firefox 162 on Windows also failed once in its video encoder (4K60 to
  2560x1440), and a retry on the same settings failed the same way. The
  retry now asks for `hardwareAcceleration: 'prefer-software'`; if that
  fails too, the first error rejects.

### Documentation

- Both READMEs say compresso.js comes from the maker of Compresso: Photo
  Compressor, the free iPhone and Android app, whose web version runs on it.
  npm gains the `compresso` and `photo-compressor` keywords, so searches for
  the app find the library too.

## [1.1.0-beta.7] — 2026-12-26

### Fixed

- **`maxSizeMB` is met on Safari 26.** Its H.264 encoder has a bitrate floor
  that grows with the frame and ignores a lower ask, so the correction pass
  wrote the same file: a 6 minute 720p clip aimed at 10 MB came out at 13 to
  14 MB (measured on a Mac and an iPhone, December 2026). When a correction
  changes nothing, `planVideo` now takes what the encoder wrote as its floor
  and runs one more pass at the largest frame that fits (down to 240p).
  Without a target, a clip the floor would make bigger than its source is
  stepped down a rung instead of kept.
  For planner hosts: up to three `encode` calls; `fitVideo` takes the floor
  as a fourth argument; progress is spread over every pass.
- **`compressVideo` tries a conversion once more after an `EncodingError`.**
  Firefox 162 on Windows failed 2 of 15 real-device jobs midway with
  "The given encoding is not supported" (from its video decoder), and the
  same job passed when run again. A second failure still rejects.

## [1.1.0-beta.6] — 2026-12-22

### Fixed
- **A copied sound track no longer eats a tight `maxSizeMB`.** `compressVideo`
  copies AAC as is, at its own bitrate; a long clip with a small target could
  spend most of the budget, or more, on sound and miss. Now a copy that takes
  more than its share (an eighth of the target's bitrate), and more than a
  re-encode would, is re-encoded at 96 or 64 kbps where the browser can.
  For planner hosts: `VideoSource` gains `canReencodeAudio`, and
  `VideoSettings` gains `copyAudio`, which says whether to copy the track or
  encode it at `audioBitrate`.
- **`fitVideo` never plans the picture under 100 kbps without a target.** A
  tiny clip (say, 2x2 pixels) planned almost 0 bps; now it is kept when the
  floor can't beat its size.

## [1.1.0-beta.5] — 2026-12-22

### Added
- **`minQuality` in `planPhoto`'s recipe**, and a `floor` argument to
  `findQuality`: the lowest quality the search may write (default 0.01, as
  before). A photo that would only meet `targetBytes` below it is resized
  instead. With no target, a conversion that can't beat its source above it
  keeps the source, rather than being re-encoded at a crushing quality (say,
  0.05) to save a few bytes. Capped at the starting quality.

### Documentation
- **A shorter repository README.** It opens on a real result and the problem it
  solves, then the code, the proof and the limits; the full API stays in the
  package README. The anchors other sites link to are kept and now tested.

## [1.1.0-beta.4] — 2026-12-21

### Fixed
- **`compresso.js/video` never returns a broken file.** Real-device tests
  found Safari on iOS 16.4 writing an MP4 with sound and no picture (reported
  as a 99% saving), and Safari on iOS 16.4–17.x landing at 21–74 times the
  bitrate asked, so every clip came back unchanged or missed its target.
  `canCompressVideo` now runs a two-second test encode once a page and says
  `'no-encoder'` for such a browser, and every encode is read back: one with
  no picture is deleted and the job rejects, as a damaged file. One that is
  only bigger than planned is corrected, or the source is kept. The video
  entry grows by about
  0.7 KB gzipped for the test encode and the read-back (budget 3.2 KB).
- **Sound plays everywhere.** Opus and other non-AAC sound is re-encoded to
  AAC where the browser has an AAC encoder (Safari, Chrome on Windows, macOS
  and Android), instead of copied into the MP4, where iOS before 18 can't
  play it. Browsers without one still copy it, and so does any browser for
  sound it can't decode (AC-3 in most).
- `canCompressVideo()` checks H.264 by default, as `compressVideo` writes it;
  before, a browser with only a VP9 encoder was told "supported" and the job
  then failed. A kept source File from another window (an iframe) keeps its
  name, instead of being called `video`.

### Changed
- **Video without a size target: phone clips shrink.** The quality bitrate
  is anchored at 1080p30 (about 6.2 Mbps at the default quality, the low end
  of Apple's HLS 1080p H.264 rungs) and grows with pixels to the 0.75 and
  frame rate to the 0.5, instead of linearly. A typical iPhone 1080p60 HEVC
  clip at 14 Mbps came back unchanged; it now shrinks by about 40%. This
  changes `fitVideo` for every host, the Compresso apps included.
- **An encoder that overshoots no longer makes Auto keep the source.** The
  correction pass now asks for proportionally fewer bits without a target
  too. Chrome on Android wrote 60 fps phone clips at about twice the bitrate
  asked, so the second plan priced itself above the source and gave it back.

## [1.1.0-beta.3] — 2026-12-16

### Added
- **`compresso.js/video`: make a video fit, in the browser.**
  `compressVideo(file, { maxSizeMB, quality, maxLongEdge, maxFps, audio, codecs })`
  makes an MP4 with WebCodecs, planned by `planVideo` (at most two encodes,
  never bigger than the source, `missedTarget` when out of reach), and
  `canCompressVideo(file?)` says without encoding whether this browser can,
  with which codecs, or why not. It reads MP4, MOV, WebM, MKV and more
  through Mediabunny, a new optional peer dependency (`npm i mediabunny`)
  loaded on the first call. Sound MP4 holds is copied as is and budgeted at
  its own bitrate. Big clips stream their output to the origin private file
  system (OPFS) instead of memory (`storage: 'auto' | 'memory' | 'disk'`;
  `'auto'` picks disk over 128 MB), still with fast start. The entry is
  2.3 KB of its own code.
- **`VideoSource.audioBitrate` in `compresso.js/plan`.** A host that copies
  the sound track as is (browsers without an AAC encoder do) now tells the
  video planner its bitrate, and `fitVideo` sets exactly that aside for sound
  instead of planning a 96 or 64 kbps re-encode. A 1080p clip with a 241 KB
  copied sound track now fits under 0.5 MB in one pass; before, it missed by
  7% and needed the correction pass.

- **`compressMany()` on the main entry too.** `import { compressMany } from
  'compresso.js'` takes the same files, options and `onProgress` as the
  pool's, and resolves with one `Promise.allSettled`-shaped outcome per file,
  running them one at a time on the main thread. `createCompressor()` has it
  too.
- **Every error has a stable `code`**, the same from `compress()` and from
  the pool: `'decode-failed'`, `'fetch-failed'`, `'too-large'`,
  `'invalid-option'` and eight more, in a table in the README and in the
  types (`ErrorCode`). Each failure is a `CompressoError`, exported from both
  entries, whose short message names the cause and links the code's
  docs page, which gives the fix, with the browser's own error as `cause`. `kind` keeps its 1.x
  values. Option `TypeError`s stay `TypeError`s, with `code:
  'invalid-option'`.

### Changed

- **Size budget: under 7 KB gzipped.** Error codes, one options reader, device
  limits, truncation checks, clear pool states and freeing memory after each job
  take the main entry from 5.2 KB to 6.7 KB (`compress()` alone: 6.0 KB), the
  pool entry to 8.05 KB and the worker to 6.1 KB. A lean pass over the combined
  code found no safe cut, so each `size-limit` entry now sits just above its
  measured size. The READMEs and the package description say so.

- **Size budgets measure what an app really imports.** Each `size-limit`
  entry now says what it measures: `import { compress }`, `import { createPool }`,
  `import { planPhoto }` and `import { planVideo }` are bundled the way an app
  bundles them (with `@size-limit/esbuild`, a new dev dependency), and the
  whole built files keep their own entries and budgets.
- **A nightly job holds the speed of the benchmark corpus.** Each case runs five
  times in Chromium, Firefox and WebKit, and the night fails when its median is
  more than 25% over the committed baseline for that browser. It never blocks a
  pull request; how to record baselines is in `test/browser/README.md`.
- **The READMEs send photos above a few megapixels to the pool**, with what a
  48 MP WebP costs on the main thread and in the pool, measured in Chromium.

- **A value that would break the output rejects with a `TypeError`** naming
  the option, the value and what it accepts, before any work:
  `maxWidth`, `maxHeight` or `maxInputPixels` of 0, below 0 or not a number
  (it gave a 1 × 1 image, refused every file, or turned the guard off), a
  `quality` that isn't a number, a `format` that isn't a string. Values merely
  clamped or ignored today, such as `quality: 80`, keep working in 1.x; the
  RFC lists them for 2.0. Every option's type docs now give its unit, range
  and default.
- **`compressMany()` takes `input.files` as it is.** Both entries accept a
  `FileList`, an array or any other iterable; a single file, a string or
  anything else that isn't a list of files still rejects with a `TypeError`.
- **A destroyed pool says so at once.** `compress()` and `compressMany()`
  after `pool.destroy()` reject straight away with `kind: 'destroyed'`. A job
  still waiting for the pool's first format check when `destroy()` came used
  to wait forever; it now rejects with `kind: 'aborted'`, as queued jobs do,
  so a React StrictMode double mount (create, destroy, create) leaves no
  promise pending. Jobs waiting their turn on a main-thread pool are
  cancelled by `destroy()` too.
- **A cancel rejects with the signal's `reason`**, as `fetch()` does, when
  you abort with one (`controller.abort(reason)`); otherwise with an
  `AbortError`, which keeps `kind: 'aborted'`. Messages now end with the
  docs link: match on `code`, not on the text.
- **A URL source is fetched first on the main thread too**, as in the pool,
  so both paths read the same bytes and report the same error.

- **`isHeicSource()` no longer matches every untyped Blob.** A Blob with
  neither a type nor a name now gives `false`, since nothing about it says
  HEIC. `compress()` still decodes HEIC that arrives untyped, and now also
  when its name doesn't say HEIC either, as Windows and Android can hand it
  over: when native decoding fails, an untyped source's bytes are checked for
  a HEIC `ftyp` brand.
- **`__setCapabilities` and `__resetCapabilities` are gone from the main
  entry.** They were internal hooks for the pool's worker and the tests,
  never public API: no typings or docs named them. Both now live only inside
  the library.
- One home each for the worker check, the cancellation error and fetching a
  URL source, so the main entry, the pool and the worker are a little smaller.
- **Nothing is held after a job.** Every decoded bitmap is closed when its
  job ends, whether it succeeds, fails or is aborted, and every working
  canvas (the halving steps, a canvas a draw failed on, the format checks'
  small canvases, and `decodeHeic()`'s in a worker) is emptied as soon as
  it is done with, instead of waiting for the garbage collector. A long
  batch on an iPhone no longer piles up memory until Safari reloads the page.
- **Fewer pool workers on phones that don't report their memory.**
  `defaultPoolSize()` now gives 2 on a touch-first device where
  `navigator.deviceMemory` is missing (iOS Safari, Firefox on Android), found
  from its touch points and coarse pointer rather than its user agent.
  Devices that report their memory are sized as before.

- **One decoder on the page and in the pool.** The main thread now decodes with
  `createImageBitmap`, EXIF orientation applied, as pool workers always did, so
  the same photo gives the same bytes on both paths: a 12 MP photo resized to
  2048px came out about 3% larger on the page before (363 KB against 353 KB in
  Chromium), because the page drew from an `<img>`. An `<img>` is still used
  for SVG, and in browsers whose `createImageBitmap` is missing or can't apply
  EXIF orientation, where it applies the orientation itself.
- **A truncated or corrupt file now fails instead of coming back half blank.**
  An `<img>` on the page, and Firefox's and Safari's decoders on both paths,
  drew whatever part of a broken download arrived and left the rest blank, and
  `compress()` returned that as a success. A JPEG, PNG or WebP that stops
  before its end (no EOI after its image data, no IEND chunk, fewer bytes than
  its RIFF header declares) now rejects with `kind: 'decode'` on the page and
  in the pool, in every browser (COR-07). The check reads a few small pieces
  of the file, about 2 ms for a 12 MP JPEG, and data after the end, like a
  Motion Photo's video, still passes. If you relied on a cut-off file still
  producing an image, catch the error and ask for the file again.
- **More pixel floods are refused before decode.** The header check now reads
  GIF and BMP files too (a top-down BMP's negative height included), and
  follows a JPEG's segments past its first 64 KB, so a large EXIF, XMP or
  colour-profile segment ahead of the frame header no longer hides its size.
  The error now names `maxInputPixels` and says to raise it. The main entry's
  size budget rises to 5.6 kB gzipped for the new header readers.
- **jsdom and happy-dom get the clear "needs a browser" error.** They define
  `Image` but give no 2D canvas, so `compress()` used to fail deep inside the
  pipeline there; it now checks for a canvas with a 2D context, once per page
  or worker.
- **A photo the browser decodes smaller reports its real size.** A low-memory
  Android phone can decode an 8064 × 6048 photo at 6048 × 4536; the result's
  `originalWidth` and `originalHeight` now give the file's own size, so the
  downscale shows.

### Deprecated

- `pool.cancel(id)`: the pool never hands out a job's id. Pass an
  `AbortSignal` as `signal`, which also stops a main-thread job.
- `compressMultiple()`: use `compressMany()`. It still works as before,
  rejecting at the first failure.

### Fixed

- **The package resolves, with its types, everywhere.** The exports map lists
  `types` first in every condition and ends each with `default`, so
  TypeScript reads the declarations instead of falling back to the built
  JavaScript, and esbuild no longer warns about the order. `require()`
  gets its own CommonJS declarations (`index.d.cts`, `plan.d.cts`, copied
  from the `.d.ts` files at build time), `typesVersions` serves the
  subpaths' types under the old `node10` resolution, and `pool.d.ts`
  imports `./index.js` with its extension. publint and attw now pass under
  `node10`, `node16` and `bundler`. The one exception is by design:
  `compresso.js/pool` is ESM-only, and the README now says so.
- **`require('compresso.js/package.json')` works.** The manifest is exported.
  The package also states `engines` and `funding`.
- **The built files parse in the oldest browsers the README lists.** The pool
  used `??=` (Chrome 85+) and the video planner `.at()` (Chrome 92+, Safari
  15.4+), both below the documented floor; they are now plain checks with the
  same behaviour. Reading a file's first bytes no longer needs
  `Blob.arrayBuffer`, which Safari added only in 14: where it is missing, the
  bytes are read through `Response`. CI now parses every file in `dist/` as
  ES2020, so newer syntax fails the build instead of a page in an old browser.

- **An option set to `undefined` or `null` gets its default, on every path**
  ([RFC 0002](rfcs/0002-one-place-that-reads-options.md)). `compress()` and
  the pool now read options in one place. Before, `{ maxInputPixels: undefined }`
  turned the pixel-flood guard off on the main thread, `{ format: undefined }`
  threw, `{ backgroundColor: undefined }` gave JPEG a black background, and
  in the pool `{ maxInputPixels: null }` refused every file. A
  `createCompressor()` call's `undefined` now keeps the preset, too. Only an
  explicit `maxInputPixels: Infinity` turns the guard off.
- **A pool cancel is an `AbortError`**, as from `compress()`; it was a plain
  `Error`. And the pool no longer guesses an error's `kind` from its message
  text: the worker sends the error itself, so an undecodable file has the
  same `kind` on both paths (it had none on the main thread), and an encode
  failure is no longer reported as `kind: 'decode'`.
- **A URL that 404s reports a fetch failure** (`code: 'fetch-failed'`), not
  an undecodable image. Every fetch now checks the response, the HEIC
  codec's included.
- **Importing `compresso.js/pool` does nothing until you create a pool.** The
  worker's URL used to be resolved as the module loaded, against
  `import.meta.url`, so a bundle without it (an esbuild IIFE) crashed the page
  on load. It is now resolved inside `createPool()`; where it can't be, the
  pool runs on the main thread with `reason: 'worker-blocked'`, and passing
  `workerUrl` gives it real workers.
- **`formatBytes()` reads right for every number.** It used to print
  `undefined` past GB, `NaN` for a negative or a fraction of a byte, and
  `1024.0 KB` just under a megabyte. It now goes up to TB, keeps a negative's
  sign (`-1.5 KB`), rounds to whole bytes, moves up a unit rather than show
  1,024 of one (`1.0 MB`), and gives `0 B` for anything that isn't a finite
  number. Its base is documented: 1024, so `KB` means 1,024 bytes, as before.
- **A URL with a query string or a hash is read by its path.**
  `detectFormat('photo.jpg?w=200#x')` is `'jpeg'`, and `isHeicSource()` no
  longer counts `.heic` in a query or hash as the file's extension.

### Docs

- The 100 MP default is described as it is: about twice a 45 MP camera photo,
  so 108 and 200 MP phone photos are refused unless `maxInputPixels` is
  raised. Output being sRGB, with Display P3 colours flattened, is documented.

- **The changelog's links work.** Each version links to its diff from the one
  before, or to its npm page where no git tag exists; 0.4.0 says it was never
  published, and 0.1.1 has an entry.
- **CONTRIBUTING is a short guide with a documentation standard**, and
  SECURITY.md lists the supported versions and what happens after a report.
- The README's "Why This Exists" figures are a labelled worked example, not
  measurements.

## [1.1.0-beta.2] — 2026-11-15

Beta on the `next` tag (`npm i compresso.js@next`); `latest` stays 1.0.3.
It carries the fixes for the eight most serious findings of the library's quality review.

### Fixed
- **Output stays inside what the format and the browser can really hold.**
  WebP stores at most 16,383px per edge: past it Chromium cut the image while
  reporting the full size, and Firefox and Safari refused the encode. Output
  past a format's edge limit is now scaled to fit, and every format stays
  within 32,767px per edge, the most every engine's canvas holds (Firefox's
  limit). And past its canvas limit,
  iOS Safari 17 gives a canvas that draws nothing and encodes to nothing (24 MP
  on an iPhone 15), so a canvas over 16.7 MP is checked with one pixel and,
  when the browser didn't really give it, the size steps down until it does.
  `width` and `height` report the size really encoded, and a source that comes
  back untouched reports its own size, not the size it was scaled to.
- **A long pool job that keeps working is no longer timed out.** `timeoutMs`
  is now the longest a job may go without reporting progress, not the longest
  it may run: the clock restarts on every progress message, and it scales with
  the photo (a 48 MP photo gets four times the 12 MP allowance). A 48 MP photo
  with `maxSizeMB` now finishes in the pool instead of failing at 30 s. A
  worker that truly hangs is still stopped and replaced, and the pool carries
  on with the next job.
- **A format is used only when the browser proves it can encode it.** The
  check used to believe the label on the encoder's output, and Safari on iOS 26
  labels lossless bytes `image/avif` while ignoring quality, so the default
  path picked AVIF there and returned every photo unchanged. The check now
  encodes a small noise image at two qualities and accepts AVIF or WebP only
  when both results carry the format's signature and the lower quality is the
  smaller file; otherwise `auto` moves on to the next format, down to JPEG. It
  still runs once per session, and the pool still hands its answer to the
  workers.
- **The JPEG fallback's 2048px cap no longer turns long images into slivers.**
  It still sets the long edge, but never takes the short edge below 720px: an
  800 × 20000 screenshot now comes back 720 × 18000 instead of 82 × 2048.
  Shapes up to about 2.8 to 1 keep exactly the size they had; past 32 to 1
  the long edge stops at 23040px, inside iOS Safari's canvas limit.
- **The pool can no longer respawn workers forever.** A worker now says it is
  ready once its script has loaded. One that fails before that, such as a
  `workerUrl` that 404s, stops the pool spawning workers. A worker that
  crashes mid-job is replaced at most twice in a row; the third crash in a row
  rejects that job and stops the spawning too. Either way the pool carries on
  with the other running and queued jobs on the main thread, one at a time.
  With the Rollup and esbuild ESM defaults, which don't emit the worker file,
  batches now compress on the main thread instead of failing.
- **The pool copies a job's options when `compress()` is called**, so a
  caller that reuses one options object can't change a job still waiting.
- **A size target costs four encodes at most, and is met.** The quality
  search interpolates instead of bisecting and stops within 10% under the
  target: a 12 MP photo meets 1, 0.5 or 0.2 MB in four encodes at most (it
  took eight or nine). When quality alone can't reach the target, the image
  steps down in size, down to a 480px long edge, instead of returning an
  oversized file: a 48 MP photo now meets "under 0.2 MB". This applies to PNG
  output too, which can't lower its quality, so a PNG with `maxSizeMB` now
  comes back smaller in size where it used to ignore the target.
- **A source no encode can beat comes back after one encode.** With no
  `maxSizeMB`, no resize and no change of format, only the asked quality is
  tried, and when it can't beat the source the source comes back; quality is
  no longer pushed near zero for a saving under 1%.
- **`maxSizeMB: undefined`, `null`, `0`, a negative number or `NaN` means no
  target**, as when it is left out. `undefined` used to override the default.
- **Every result describes its own bytes.** `format` and `mimeType` are read
  from the output's signature, so a browser that labels PNG bytes as WebP or
  AVIF no longer passes the wrong label on, and `blob.type`, `file.type` and
  the file's extension always agree with them. A source that comes back
  untouched keeps its own name and type, an untyped one (an iPhone HEIC often
  has none) included. Format names are canonical everywhere: `'jpeg'`, never
  `'jpg'`, in results and from `detectFormat()`.
- **An explicit `format` the browser can't encode falls back to the best one
  it can**, instead of returning the untouched source or mislabelled PNG
  bytes: `format: 'webp'` in iPhone Safari now gives a real JPEG.
- **SVG comes back untouched and labelled**, with `kept: true` and
  `reason: 'vector'`, on the main thread and in the pool alike. The main
  thread drew it to pixels under the SVG label, and the pool rejected it as
  undecodable; the pool now hands SVG to the main thread, where nothing is
  drawn, as its main-thread fallback does. A File or Blob is known as SVG by
  its type (exactly `image/svg+xml`) or, untyped, by its name; a URL source
  is drawn as before.
- **Animated GIF, APNG and animated WebP come back untouched**, on the main
  thread and in the pool, whatever format or size was asked, with
  `kept: true` and `reason: 'animated'`. A re-encode kept only the first
  frame, and Firefox did so even with `format: 'auto'`. Frames are counted
  from the file's headers, never decoded, so a still GIF is compressed as
  before. Only File and Blob sources are checked: pass a URL's fetched Blob
  to keep its animation.
- **The pool's main-thread fallback runs jobs one at a time, as documented**,
  separate `compress()` calls included, the same way a pool that gave up on
  its workers does.

- **Parcel builds an app that imports `compresso.js/pool` with its defaults.**
  Parcel ignores the exports map unless told otherwise, so `pool/` and
  `plan/` folders now point it, and Node's older resolution, at the builds.
  Pool HEIC works there too.
- **webpack and Rspack build the package without a warning.** The
  `Critical dependency: the request of a dependency is an expression`
  warning came from the worker's codec import, which is gone.
- **`decodeHeic()` fails clearly outside a browser**, with the same error as
  `compress()`; in Node it threw `Worker is not defined`, and in Bun it never
  settled. It also works inside a Web Worker. When `heic-to` fails to load,
  the error now says why, a blocked or failed chunk load included, and
  carries the original as `cause`.
- **A HEIC that fails to decode rejects with an Error that says why**
  (`HEIC decoding failed: …`), on the main thread and in the pool. `heic-to`
  rejects with a bare string, or with nothing when its own worker is blocked.
- **The Content-Security-Policy docs name what HEIC decoding really needs**:
  `'unsafe-eval'` in `script-src` and `blob:` in `worker-src`. The
  `'wasm-unsafe-eval'` they gave isn't enough for `heic-to`'s default build.

### Docs
- **The READMEs and examples say what the library really does.** `maxSizeMB`
  is a target, with `missedTarget` to check; never-bigger is explained with
  its limits (explicit conversions, PNG, URL sources); metadata is stated
  (re-encodes drop EXIF and GPS, a kept original keeps its own); one table
  shows what each browser decodes and encodes, as the device lab measured it,
  with the real version floors; "zero-dependency" became "no runtime
  dependencies in the core", with `heic-to`'s size, license and how to leave
  it out; Safari's larger files at the same `quality` are noted; the planner
  is marked "since 1.1"; and the comparison table is re-measured, dated and
  sourced. Every example uses `format: 'auto'`, and the batch snippets take
  an array, not a `FileList`. The npm description and keywords match.
- **Every README snippet type-checks** against the published declarations
  (`npm run test:types`), and a test keeps the anchors that outside links use.

### Security
- **The batch example no longer runs a file name as HTML.** It put file names
  into `innerHTML`, so a file named like an `<img onerror>` tag ran script; it
  now writes them as text, a browser test proves it, and it loads the current
  major release instead of a 1.0.0 release candidate. It also says that,
  loaded from a CDN, the pool runs on the main thread: browsers don't start a
  worker from another origin.

### Added
- **`pool.stats()` reports `mode` and `reason`**: whether the pool runs on
  workers or the main thread, and why (`workers-unsupported`,
  `worker-blocked`, `worker-failed-to-load` or `worker-crashed-repeatedly`).
- **`missedTarget` on every result**: `true` when `maxSizeMB` was out of reach
  even at the smallest size tried, so a missed target is never silent.
- **`kept` and `reason` on every result** (RFC 0001): `kept` is `true` when
  the source itself came back, and `reason` says why a result isn't exactly
  what was asked, `'not-smaller'`, `'unsupported-format'`, `'animated'` or
  `'vector'`, or is `null`.

### Changed
- **An explicit `format` is always honoured.** `format: 'auto'` still never
  returns a bigger file, and a source already in the asked format is still
  kept when re-encoding can't shrink it. A conversion to another format is
  written at the asked quality even when the file grows, and a negative
  `savings` shows it; it used to return the untouched source in its own
  format.
- **Shorter error messages** for a non-browser environment, HEIC's optional
  decoder and a source that won't load (one message, `Failed to load image`,
  for a URL and a Blob alike); the README's HEIC and Content-Security-Policy
  sections carry the detail.
- **`compress()` and `compresso.js/plan` share one engine.** `compress()` now
  runs the same `planPhoto` planner the apps use, through a canvas host, so
  the browser and the apps decide quality, size and never-bigger alike. The
  planner's `PhotoHost.prepare()` may report `transformed` (resized or in
  another format). Size budgets rise to
  match: main entry 5 kB, pool 6.25 kB, worker 5 kB (from 4, 5.25 and 4),
  and a quarter of a kB more each for the animation check (5.25, 6.5, 5.25).
- **The HEIC codec no longer ships inside compresso.js** (decision O1).
  `dist/heic-to.js` and its 3 MB source map are gone. HEIC that the browser
  can't decode natively goes through your app's own `heic-to`, the optional
  dependency npm installs beside compresso.js as its own LGPL-3.0 package
  (see `THIRD-PARTY-NOTICES.md`), straight to a bitmap with no PNG round trip.
  In the pool, a worker that can't decode a HEIC asks the page, which decodes
  it and hands the worker the bitmap. Workers never import the codec, so an
  app's bundler now emits one codec chunk, from its own `heic-to`, where
  Vite, webpack, Rspack and Parcel emitted three. Taking the decoded pixels
  on the page pauses it briefly: about 80 ms for a 12 MP photo in Chromium.
  `heic-to` decodes in one worker of its own, so the pool's HEIC decodes run
  one at a time, and a job's timeout allows for its wait. Safari decodes HEIC
  natively and skips all of this.
- **The package is 0.3 MB unpacked, from 7 MB.** Besides the codec, the
  source maps no longer embed the sources: they point at `src/`, which now
  ships once beside `dist/`, so devtools still show the original code.

### Deprecated
- **The pool's `heicToUrl` option does nothing.** Workers no longer load the
  HEIC codec. It is still accepted, so existing code keeps working.

## [1.1.0-beta.1] — 2026-11-12

Beta on the `next` tag (`npm i compresso.js@next`); `latest` stays 1.0.3.
(1.1.0-beta.0 was tagged but never reached npm.)

### Added
- **`compresso.js/plan`, the photo planner.** The decisions of `compress()`
  without the pixels, for hosts with their own encoder (the Compresso apps,
  React Native, Node). `planPhoto()` picks the format, searches quality under a
  size target, steps the long edge down by 20% when no quality fits, and keeps
  the never-bigger rule; `allocateBudget()` splits one budget across a batch;
  `findQuality()` and `resolveFormat()` are exported too. No DOM, ESM and
  CommonJS, under 1 KB gzipped, typed in `types/plan.d.ts`. It is its own
  entry, so `import { compress }` doesn't load it.
- **The video planner, in `compresso.js/plan`.** `planVideo()` turns a size
  target (or a quality) into encoder settings, the codec, resolution, frame
  rate, video and audio bitrate, for a host with its own hardware encoder
  (Media3, AVFoundation, WebCodecs). It encodes once, runs one correction
  pass when the encoder overshoots, steps the resolution down a ladder of
  standard heights rather than starving pixels of bits, and never returns a
  file bigger than the source. `fitVideo()` is the pure first step on its
  own. A photo-only import doesn't load it; the whole entry is under 2 KB
  gzipped.

### Changed
- `compress()` now runs the same quality search as the planner (one shared
  `findQuality`), so both always agree. Qualities tried are rounded to three
  decimals; results are otherwise unchanged. The core grows by about 30 bytes
  and stays 3.6 KB gzipped.

## [1.0.3] — 2026-11-08

### Fixed
- **Worker memory.** Each pool worker made an object URL for every result and
  never revoked it, so a long-lived worker kept every image it had produced
  alive until it was terminated. The worker now frees it before posting the
  result; the pool still creates the `url` callers receive.

### Docs
- The npm README now shows the demo GIF and a one-line ES module import from
  jsDelivr (`compresso.js@1/+esm`), which rewrites the optional HEIC decoder's
  import so HEIC works with no bundler.

## [1.0.2] — 2026-08-05

The first 1.x version with a git tag, so its diff also covers 1.0.0-rc.1, 1.0.0
and 1.0.1, which reached npm without one.

### Fixed
- **Never-bigger guarantee ([#6](https://github.com/iziuqo/compresso/issues/6)).**
  `shrinkToFit`'s final quality-floor fallback (`encode(canvas, mimeType, 0.1)`,
  used only when no quality in the binary search hits the byte ceiling) could
  itself return a blob bigger than the source, for a very small or already-
  incompressible input — a hole in the "never larger than input" promise. The
  fallback to the source's own bytes when nothing achievable in the target
  format fits (added while building out the first test suite) already closes this
  for real image inputs; this release adds a deterministic regression test
  (`test/compress-never-bigger.test.js`) that pins the behavior directly against
  `shrinkToFit`'s fallback path, rather than relying on it being incidentally
  exercised by format-specific fixtures.

## [1.0.1] — 2026-08-04

Docs and metadata only — no code changes.

### Changed
- READMEs (root and package) and website metadata updated to reflect 1.0.0's real
  measured bundle size (3.6 KB gzipped main entry, verified via `size-limit` and
  cross-checked against Bundlephobia) — the pre-launch estimate of ~2 KB had been
  carried over unchanged past 1.0.0's actual measured size.
- Root README and the npm-facing package README now document `compresso.js/pool`
  (shipped in 1.0.0, previously undocumented in both), including an updated
  comparison table and a new Batch & Workers FAQ entry.
- Added a social-share (OG) image for the website and GitHub repo; previously unset.

## [1.0.0-rc.1] — 2026-08-04

Published to npm's `next` dist-tag, not `latest`: a soak (a real `compresso-app`
migration plus an independent `examples/vanilla` batch sample) had to pass before
`1.0.0` was promoted.

### Added
- **Resource-exhaustion guard (`maxInputPixels`).** A crafted file can declare pixel
  dimensions that make the browser attempt an enormous allocation from a handful of
  bytes. `compress()` now rejects input above 100 MP by default (configurable,
  `Infinity` to disable) — checked twice: cheaply, from the file header alone
  before the expensive decode, for JPEG/PNG/WebP; and again after decode, for
  every format, as the only guard for HEIC/AVIF/URL sources and as
  defense-in-depth otherwise.
- **HEIC decode-path hardening.** The one Blob-source case `isHeicSource()` treats
  permissively (no MIME type, no filename) now requires a cheap magic-byte
  confirmation of the file's HEIC/HEIF `ftyp` box before it's handed to the WASM
  decoder, so an arbitrary untyped, unnamed blob can no longer reach it unconfirmed.
- **Clear error in non-browser environments.** Calling `compress()` where neither
  `Image` nor `OffscreenCanvas` exists (Node.js, or a framework's SSR pass) now
  throws immediately with an actionable message, instead of failing deep inside
  the pipeline.
- `decodeHeic()` surfaces a specific, actionable error when WASM compilation is
  blocked by a page's Content-Security-Policy (needs `'wasm-unsafe-eval'` in
  `script-src`), instead of an opaque WASM failure.
- **Worker pool (`pool.js` + `worker.js`).** New internal modules implementing
  a fixed-size worker pool for parallel, off-main-thread batch compression —
  `createPool()`, `isPoolSupported()`, `defaultPoolSize()`, and a
  `compressMany()` whose results are `Promise.allSettled`-shaped (a failure in
  one file never fails the batch). `createPool()` never throws for lack of
  Worker/OffscreenCanvas support, or when a page's CSP blocks worker
  construction — it falls back to a correct, serial, main-thread
  implementation with the exact same shape, so a host never branches on which
  one it got. Includes crash/timeout resilience: a worker that crashes
  natively, or is silently suspended by the OS (e.g. iOS backgrounding a tab),
  is detected and replaced automatically instead of hanging a batch forever —
  visible via `pool.stats()` (`{ size, busy, queued, recoveries }`). Generalized
  from `compresso-app`'s proven `engine/pool.ts`/`engine/worker.ts`.
- **`compresso.js/pool` is now a real, publicly importable subpath.** `rollup.config.mjs`
  gains two ESM-only build inputs: `src/pool.js` → `dist/compresso.pool.mjs`
  (**4.67 kB gzipped**, ceiling set to 5.25 kB) and `src/worker.js` →
  `dist/worker.js` (**3.50 kB gzipped**, ceiling set to 4 kB) — both new
  `size-limit` entries alongside the unaffected main entry (still 3.56 kB / 4
  kB). The worker is deliberately named `dist/worker.js`, not
  `dist/compresso.worker.mjs`: `pool.js`'s worker discovery is the literal
  string `new URL('./worker.js', import.meta.url)`, unchanged from `src/` so
  Vite's dev-mode resolution (what the unit/browser test suites exercise)
  keeps working — the built output has to match that literal name for the
  same relative resolution to hold at runtime, or the pool would silently try
  to fetch a worker file that doesn't exist. `package.json` gets a
  `"./pool"` entry in `exports` (`import` → `dist/compresso.pool.mjs`,
  `types` → `types/pool.d.ts`; no `require` condition — real module workers
  and `import.meta.url`-relative worker discovery are ESM-only concepts, and
  a CJS consumer needing this is already using a bundler that can consume the
  ESM build directly). Verified two ways, not just built: an `npm pack`
  tarball installed into a scratch project resolves `compresso.js/pool`
  through Node's real ESM resolver (the same exports-map algorithm a
  bundler uses) and exposes the correct fallback-pool shape; and a genuine
  `<script type="module">` page, served with no bundler at all (mimicking
  raw unpkg/jsdelivr CDN usage), imports `dist/compresso.pool.mjs` directly
  by URL, runs a real 4-file parallel batch through real spawned Web Workers
  in Chromium, and confirms every result is `fulfilled` with a real
  compressed `Blob` — network trace confirms `dist/worker.js` was actually
  fetched, not silently skipped by a caught error.

### Docs
- **README "Batch & Workers" section.** Documents `createPool()`/`isPoolSupported()`/
  `defaultPoolSize()`, the full pool API (`compress`, `compressMany`, `cancel`, `destroy`,
  `stats()`), the `size`/`workerUrl`/`heicToUrl`/`maxQueueLength`/`timeoutMs` options, the CSP
  requirements for worker construction (`worker-src`) and HEIC decoding (`'wasm-unsafe-eval'`),
  and a short migration pointer for anyone replacing a hand-rolled pool (`compresso-app`'s own
  migration follows this same shape).
- **`examples/vanilla/batch.html`**: a minimal, dependency-free
  `<script type="module">` example using `createPool()`/`compressMany()` against the published
  package via unpkg — the independent validation venue the migration soak calls for, separate
  from `compresso-app`'s own CI. Manually exercised against a real batch in Chromium and in
  real desktop Safari (a temporary, reverted-before-commit local build swap plus
  `osascript`-driven Safari, since the iOS Simulator wasn't available this session): a real
  `createPool()` spun up an actual Worker-backed pool (`pool.stats().size` reflected a real
  `defaultPoolSize()`, not the fallback path's `0`) and compressed two real JPEG fixtures through
  it with `compressMany()`, all fulfilled, zero crash/timeout recoveries.

### Fixed
- **Cancelling an in-flight pool job no longer strands its worker slot.** The
  reference implementation this was generalized from posts an abort message to
  the worker but otherwise leaves the slot marked busy until a response
  arrives — and a worker that observes its own abort deliberately sends
  nothing back, so that slot would stay marked busy forever after any
  in-flight cancellation. That was a rare, silently-absorbed timing window for
  the one narrow internal use the reference implementation had; it's a real
  defect for a public `cancel()`/`AbortSignal` API a host is expected to call
  by design (a live-updating batch preview is the obvious case). `pool.js` now
  settles the task and frees the slot locally the moment cancellation is
  requested, relying on the existing stale-message guard to safely discard any
  late response the aborted job's worker sends afterward.
- **The never-bigger guarantee could be violated on WebKit.** `format: 'auto'`
  falls back to JPEG there (WebKit can't encode AVIF/WebP from canvas —
  invariant #3), and `shrinkToFit()`'s quality search had no fallback for "even
  the lowest-quality re-encode still doesn't fit under the ceiling" — it
  silently returned that oversized result. This wasn't a search-precision bug:
  a source already encoded in a materially more efficient format (AVIF, or a
  well-compressed JPEG already near JPEG's own container-overhead floor) can
  have no achievable JPEG re-encode, at any quality, that beats it. `compress()`
  now falls back to the source's own bytes — honestly relabeled to the
  source's actual format rather than mislabeled as the originally-requested
  one — whenever nothing achievable in the target format fits under the
  source's size. PNG stays exempt, unaffected (unchanged, deliberate — PNG
  ignores quality, so a size search was never expected to help it). Found by
  the new browser test suite (below) on both a synthetic fixture and a real
  photo; both now pass with no test-side workaround.
- **HEIC input through `compresso.js/pool` was silently broken in bundled
  consumers (Vite confirmed), and unusable inside a worker at all regardless
  of bundler.** Found during the real migration (`compresso-app` onto the
  published package) — the exact scenario a plain dev-server test can't
  surface, since it only shows up after a real production build. Two
  independent problems, both fixed:
  1. `worker.js`'s lazy `import('heic-to')` shipped as a bare specifier the
     way it left `src/`; a consumer's bundler processes the worker file
     `pool.js` discovers via `new Worker(new URL(...))` differently from a
     normally-`import`-ed module and doesn't reliably re-resolve (or even
     discover a Rollup-resolved relative reference to) an import living
     inside it once it's inside `node_modules` — the browser's own loader
     then fails outright ("Failed to resolve module specifier 'heic-to'").
     Fixed by having `pool.js` resolve the codec chunk's URL itself (a file
     bundlers *do* process normally, the same mechanism that already makes
     `worker.js`'s own URL resolve everywhere) and hand the concrete,
     absolute URL to each worker at dispatch time.
  2. Once that URL genuinely resolved, `heic-to`'s *default* export turned
     out to reference `document` internally (Emscripten glue resolving its
     own script URL) and throws `ReferenceError: document is not defined`
     inside any worker — `document` doesn't exist there. `heic-to` ships a
     dedicated worker-safe variant for exactly this (`heic-to/next`, per its
     own README); `decodeHeic()` now picks it automatically whenever it
     detects no `document`, main-thread callers unaffected.

  Both are covered by a new browser test (`decodes HEIC input through a real
  worker` in `test/browser/pool.test.js`) and were verified by hand against
  `compresso-app`'s actual Vite production build, not just this suite. **Known,
  accepted residual**: the consuming app's bundler can end up shipping the
  HEIC codec more than once (once for the main-thread's own `import('heic-to')`,
  again for the worker's `heic-to/next`, and — in `compresso-app`'s build,
  specifically — a third, redundant copy) rather than sharing one; a real
  bundle-size cost for HEIC-capable apps, not a correctness issue, and not
  solved by this release. Untouched by any of this: HEIC through the
  *main-thread* `compress()` path, which never went through `worker.js` and
  was never affected.

### Changed
- Core grew from 2.50 KB to **3.61 KB gzipped (+1110 B, ~44%)** for everything
  above — measured, not estimated. This is a real, deliberate cost: four new
  defensive/correctness checks (header parsing for three input formats, a
  magic-byte confirmation, an environment guard, and the never-bigger fallback)
  against concerns named explicitly as priorities for this release, plus a
  few bytes from the HEIC worker-resolution fix above (the main-thread path
  it touches is a guard clause, not new logic). `README.md`'s headline figure
  is updated to `~3.6 KB` to match. Pool entry: **4.72 KB gzipped** (was 4.67
  KB before the HEIC fix). Worker script: **3.54 KB gzipped** (was 3.50/3.51
  KB) — still well under its own, unaffected-by-any-of-this 4 KB ceiling.

### Testing
- Added a real test suite for the first time: Vitest for pure-logic unit tests
  (byte parsing, dimension math, format tables — plain Node, no browser needed)
  and Playwright-backed browser integration tests across Chromium, Firefox, and
  WebKit for anything touching real decode/encode. `size-limit` gates the main
  entry's gzipped size in CI. See `packages/compresso/test/browser/README.md`.
- Added four tiny (64×64), synthetic, non-personal fixtures
  (`test/fixtures/sample.{png,jpg,heic,avif}`) so the browser suite has real
  coverage in CI independent of the personal-photo corpus at `_assets/`
  (gitignored, local-only, used as additional coverage on top of these). This
  suite is what found the never-bigger fix above — on a real device/engine
  matrix, not something Node-only testing could have caught.
- Added `test/pool.test.js` (35 unit tests, a dependency-injected mock
  `Worker`, plain Node) covering scheduling, queueing, cancellation — including
  the in-flight-cancel-frees-the-slot-immediately fix above —
  `maxQueueLength`, crash/timeout recovery, and `compressMany`'s
  partial-failure contract. Added `test/browser/pool.test.js`
  (Chromium/Firefox/WebKit) covering real concurrent dispatch, a real
  cancellation mid-flight, a real per-job timeout, and the fallback path
  forced on by removing `OffscreenCanvas`. This is what found that a tiny
  fixture's whole compression can complete in single-digit milliseconds —
  faster than a naively-polled assertion can reliably observe — informing how
  those specific tests poll for in-flight state.
- Added a real-worker HEIC regression test (`decodes HEIC input through a
  real worker` in `test/browser/pool.test.js`) covering the fix above.
  Skips cleanly on Chromium/Firefox — a confirmed, open upstream Vitest bug
  breaks dynamic `import()` calls made from inside a worker on those two
  engines specifically in browser-mode tests
  ([vitest-dev/vitest#6552](https://github.com/vitest-dev/vitest/issues/6552)),
  unrelated to this library. WebKit isn't affected and still runs it for
  real; the fix itself was additionally verified by hand against a real Vite
  production build. See `test/browser/README.md`.

## [1.0.0] — 2026-08-04

Promoted from `1.0.0-rc.1` to npm's `latest` dist-tag. No code changes from
`1.0.0-rc.1` — this release *is* the validated `rc.1` artifact; only the dist-tag moves. Every
soak step is complete: `compresso-app` fully migrated onto the real published package
(re-verified against the registry install, not just the local tarball used during migration) and
`examples/vanilla/batch.html` exercised across both Chromium and Safari.

**Validation scope, stated honestly:** battle-tested in production inside
`compresso-app`; validated independently against the `examples/vanilla` batch sample across
Chromium and Safari; broader third-party validation will come from real-world usage
post-release.

## 0.4.0 — 2026-07-31 (never published)

Never reached npm, and never tagged. Its changes first shipped in 1.0.0-rc.1,
the next version published after 0.3.2.

### Added
- **Web Worker support.** The platform seam now has a second backend
  (`createImageBitmap` + `OffscreenCanvas` + `convertToBlob`) selected automatically
  when the library runs without a DOM. Hosts can now compress many images in
  parallel, off the main thread, with no API change and no pipeline change — the
  0.3.2 refactor prepared exactly this. EXIF orientation is preserved on the worker
  path via `imageOrientation: 'from-image'`.
- `ensureCapabilities()` is awaited by the pipeline before format selection, so
  `format: 'auto'` resolves correctly in a worker (where `toDataURL` does not
  exist and the probe must be asynchronous). `__setCapabilities` still short-
  circuits it, so a host that already probed on the main thread pays nothing.

### Changed
- Core grew from 2.27 KB to 2.50 KB gzipped (+231 B) for the worker backend. Kept
  in the main entry rather than split behind a subpath export: parallel compression
  is core to what the library is for, and a second entry point would make it a
  second-class path for every consumer.

## [0.3.2] — 2026-07-24

### Changed
- **Internal worker-ready refactor** (no public API change). Host I/O (image decode,
  canvas, encode, format-capability detection) is now isolated behind a single
  `platform` seam, leaving the compression pipeline free of DOM APIs — so a Web
  Worker backend can be added later with no pipeline changes. Format-support
  detection is now memoized (was re-probed on every call).

### Improved
- Higher-quality image resampling (`imageSmoothingQuality: 'high'`) — downscaled
  output is now slightly smaller *and* higher quality. Verified byte-equivalent to
  0.3.1 on all non-downscaled paths across a 75-case image matrix.

### Deprecated
- `preserveAspectRatio` option — a no-op (aspect ratio is always preserved). Kept
  in the types for compatibility; will be removed in a future major version.

## [0.3.1] — 2026-07-11

### Changed
- **Relicensed to MIT.** Compresso is now fully open source under the MIT License
  (previously MIT + Commons Clause). No code changes.

## [0.3.0] — 2026-07-11

### Fixed
- **HEIC/photo compression could inflate files on Safari.** Safari cannot encode
  WebP/AVIF from a canvas, so `format: 'auto'` falls back to JPEG; re-encoding a
  full-resolution ~12 MP photo to JPEG could end up larger than the original.

### Added
- **Never-bigger guarantee.** Lossy output (JPEG/WebP/AVIF) is now never larger than
  the source, regardless of `maxSizeMB`.
- **Smart default resolution cap** on the WebP-less JPEG fallback path (e.g. Safari):
  caps to a 2048px long edge only when the caller sets no dimensions and no modern
  format is available. Browsers with WebP/AVIF keep full resolution; opt out with
  `maxWidth: Infinity`.

## [0.2.0] — 2026-07-10

### Added
- **HEIC/HEIF image input.** Decode iPhone photos and convert them to web formats in
  any browser — Safari/iOS decode natively; other browsers lazily load an optional
  WASM decoder (`heic-to`) only on the first HEIC file. The ~2 KB core stays
  codec-free and dependency-free for every other format.

## [0.1.1] — 2026-06-28

Published to npm without a git tag. No code changes: the package's homepage
URL and the npm README's links, license text and CDN install option were fixed.

## [0.1.0] — 2026-06-28

Initial release.

### Added
- Browser-native image compression, resizing, and format conversion via the Canvas API.
- `compress`, `compressMultiple`, `createCompressor`, and format/size utilities.
- `format: 'auto'` (AVIF → WebP → JPEG), `maxSizeMB` target via quality binary search,
  progress callbacks, `AbortSignal` support, and TypeScript types.

[Unreleased]: https://github.com/iziuqo/compresso/compare/v1.1.0-beta.7...HEAD
[1.1.0-beta.7]: https://github.com/iziuqo/compresso/compare/v1.1.0-beta.6...v1.1.0-beta.7
[1.1.0-beta.6]: https://github.com/iziuqo/compresso/compare/v1.1.0-beta.5...v1.1.0-beta.6
[1.1.0-beta.5]: https://github.com/iziuqo/compresso/compare/v1.1.0-beta.4...v1.1.0-beta.5
[1.1.0-beta.4]: https://github.com/iziuqo/compresso/compare/v1.1.0-beta.3...v1.1.0-beta.4
[1.1.0-beta.3]: https://github.com/iziuqo/compresso/compare/v1.1.0-beta.2...v1.1.0-beta.3
[1.1.0-beta.2]: https://github.com/iziuqo/compresso/compare/v1.1.0-beta.1...v1.1.0-beta.2
[1.1.0-beta.1]: https://github.com/iziuqo/compresso/compare/v1.0.3...v1.1.0-beta.1
[1.0.3]: https://github.com/iziuqo/compresso/compare/v1.0.2...v1.0.3
[1.0.2]: https://github.com/iziuqo/compresso/compare/v0.3.2...v1.0.2
[1.0.1]: https://www.npmjs.com/package/compresso.js/v/1.0.1
[1.0.0]: https://www.npmjs.com/package/compresso.js/v/1.0.0
[1.0.0-rc.1]: https://www.npmjs.com/package/compresso.js/v/1.0.0-rc.1
[0.3.2]: https://github.com/iziuqo/compresso/compare/v0.3.1...v0.3.2
[0.3.1]: https://github.com/iziuqo/compresso/compare/v0.3.0...v0.3.1
[0.3.0]: https://github.com/iziuqo/compresso/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/iziuqo/compresso/compare/v0.1.0...v0.2.0
[0.1.1]: https://www.npmjs.com/package/compresso.js/v/0.1.1
[0.1.0]: https://github.com/iziuqo/compresso/releases/tag/v0.1.0
