# Browser integration tests

These run inside real browser engines (Chromium, Firefox, WebKit) via Playwright,
not in Node — `compress()` ultimately calls real `Image`/`createImageBitmap`/
`OffscreenCanvas`/`convertToBlob` APIs that Node has no implementation of at all,
so nothing here can be faithfully tested outside an actual engine. Pure-logic
tests (byte parsing, dimension math, format tables) belong in `test/*.test.js`
(the `unit` project) instead — that's why the two are separate Vitest projects
rather than one suite: forcing everything through a real browser would make the
fast, no-decode-needed tests slow for no reason.

Run with `npm run test:browser`. `npm run test:dist` runs the same suite against
the build (`npm run build` first): the `dist` project points the tests' imports
of `src/` at `dist/`, so a build that breaks what the source does fails here.
The packed tarball and seven bundler apps are tested in `../bundlers/`.

## README snippets

`readme-snippets.test.js` runs every plain-JavaScript snippet of both READMEs
as people paste it, after `npm run test:types` has type-checked them. Imports
of `compresso.js`, its subpaths and the CDN build point at this suite's
modules; the page holds the file input, `#upload` and `#output` the READMEs
assume, and the planner snippets get small fakes for the host functions they
leave to the reader. A snippet that waits for `change` gets one and must
finish its work. Framework and server snippets are listed in `SKIPPED` with
the reason, so a new snippet runs unless someone says why it can't.

## The honesty check and the known-failure list

The corpus, compress, benchmark, pool and export tests pass each result they
inspect to `expectHonestResult(result, source)` (`support/honest.js`). It re-reads the output from scratch, its magic bytes, a
fresh decode, the `file` and the object URL, and compares every field the
result claims (format, MIME types, file name, contents, sizes, dimensions,
savings) with what the bytes really are, in one assertion that lists every
mismatch. The pool timing tests skip it, so it never sits inside a measured
span, and so do the finding cases, which each assert the one behaviour their
finding is about.

A case that exposes a confirmed finding is not skipped. It goes in
`KNOWN_FAILURES` (`test/support/known-failures.js`, shared with the unit
tests), keyed by case, with the environments where it reproduces (`chromium`,
`firefox`, `webkit`, or `node`) and how it fails. By default that is an
assertion whose message names the finding (`expect(value, 'COR-10 …')`); an
entry can give its own `failsWith` instead, for example `liesAbout('format')`.
`itTracked()` (`support/known-bugs.js` here) puts the finding ID in the title
and, in those environments, requires the case to fail that exact way; a
different error still fails the test. When a fix lands, the case stops
failing and the test fails with a message to delete the entry, so the fixing
pull request deletes it and the case must then pass for real.

`findings.test.js` holds one such case for each confirmed finding the
browser can show. Findings that show in one engine only (COR-18, CMP-16,
CMP-17) force the capability or fake the encoder or decoder, so their cases
fail in every engine. A case checks first that it reached the path its
finding is about, without the finding's ID, so a different failure is never
taken for the known one. A few cases still differ by engine, because the
engines take different paths; their entries say where.

Fixtures come from `support/fixtures.js`: `fixture(name)` loads anything in
`test/fixtures/` (see its README and manifest) and checks its checksum on arrival, and `generatedImage(w, h)`
draws large photo-like images on the device.

## Speed budgets (nightly)

The four benchmark cases that pass in every engine (`landscape.jpg`,
`transparent-graphic.png`, `screenshot.png`, `already-optimized.webp`) are
also speed budgets. `.github/workflows/nightly.yml` runs them every night with
`npm run test:lib:speed`: each case runs five times, and the night fails when
the median is more than 25% over that browser's baseline in
`speed-baselines/<browser>.json` (`chromium`, `firefox`, `webkit`), or when a
case has no baseline. The nightly is not part of `ci-ok`, so it never blocks a
pull request. `support/speed.js` holds the logic; without `COMPRESSO_SPEED` the
cases run once, untimed, as before.

Baselines are milliseconds on one kind of machine, so record them on the
runner the nightly uses, not on a laptop:

1. Actions → Nightly → Run workflow, with **record new speed baselines** ticked.
2. Download the run's `speed-baselines` artifact into `speed-baselines/` here.
3. Commit it in a pull request that says why the baselines moved (a slower
   case is a regression to fix first, not a baseline to raise).

`npm run test:lib:speed:record` writes the same files locally, for trying a
change; don't commit numbers from another machine.

## The files

- `findings.test.js` — a case per confirmed finding (above), plus the
  fallback-cap baseline that COR-18's fix must keep.
- `exports.test.js` — the main entry's convenience exports, run for real.
- `examples.test.js` — the repository's `examples/vanilla/batch.html`, run as it ships with its
  CDN import pointed at this suite's pool: a file name holding an HTML tag must show as text.
- `fixtures.test.js` runs every committed fixture through `compress()` and
  checks the result is honest and reports the manifest's size; the eight
  orientation fixtures must come out upright; the pixel flood must be refused.
- `memory.test.js` — nothing held after a job (CMP-07): after a 40-photo
  batch, a failure and an abort, no canvas the page made still holds pixels,
  and no bitmap or canvas in a pool worker either (counted by
  `support/memory-worker.js`, the pool's worker with its allocations
  counted). In Chromium it also checks the JS heap ends within 10% of where
  it started; that heap leaves out bitmap and canvas pixels, which the
  counts cover.
- `compress.test.js` — always runs; uses the small, committed, synthetic `sample.*`
  fixtures in `test/fixtures/` so CI has real coverage without depending on personal
  photos.
- `benchmark.test.js` — always runs; uses the public, committed corpus at
  `benchmark/corpus/` (see `benchmark/README.md`) — larger and more varied than
  `test/fixtures/`'s tiny 64×64 set, so it also doubles as the input for the
  comparison figures in the README and the public benchmark suite (issue #4).
- `corpus.test.js` — additional coverage against the full local `_assets/`
  corpus (gitignored, real photos, not committed) — skips cleanly wherever that
  directory isn't present, which is every CI run today. This is where the wider
  format/EXIF sweep lives; treat a pass here as a stronger signal than
  `compress.test.js` alone, but never treat a *skip* as a failure.
- `pool.test.js`'s "decodes HEIC input through a real worker" case runs in
  every engine. It used to skip on Chromium and Firefox, because Vitest's
  browser-mode dev server breaks a dynamic `import()` made inside a worker
  ([vitest-dev/vitest#6552](https://github.com/vitest-dev/vitest/issues/6552)).
  Workers no longer import the HEIC codec: the page decodes for them.
