# Contributing to compresso.js

Thank you for helping! compresso.js makes image uploads easier for people who
shouldn't have to think about file formats and compression. This page is
everything you need for a first pull request. Using an AI coding agent? Point it
at [AGENTS.md](AGENTS.md), which says the same in fewer words.

## 1. Set up

You need Node 20 or 22. Fork the repository, clone your fork, then:

```bash
npm ci                    # install exactly what the lockfile says
npm run build:lib         # build the library once
npm run test:lib          # unit tests, plain Node, a few seconds
```

`npm run dev` rebuilds on every save. Browser tests need Playwright's browsers
once per machine: `cd packages/compresso && npx playwright install chromium firefox webkit`.

## 2. Find your way around

```
packages/compresso/
├── src/       the library (plain JavaScript)
├── types/     the TypeScript declarations, written by hand
├── test/      unit tests (Node) and test/browser/ (real browsers)
└── dist/      the build (generated, never edit)
examples/      framework examples
benchmark/     the public image corpus
rfcs/          design proposals for bigger changes
```

Unit tests cover pure logic (byte parsing, sizes, format tables). Anything that
decodes or encodes an image needs a real browser, because Node has no `Image`,
`createImageBitmap` or `OffscreenCanvas`; see
[test/browser/README.md](packages/compresso/test/browser/README.md).

## 3. Make the change

1. For anything bigger than a small fix, open an issue first so we can agree on
   the approach. A change to the public API or its behaviour starts as an RFC
   in [`rfcs/`](rfcs/).
2. Make one branch per change, from `main`.
3. Add a test for every behaviour you change.
4. Follow the documentation standard below.
5. Run the checks for the part you touched:

```bash
npm run test:lib          # unit tests
npm run test:lib:browser  # Chromium, Firefox and WebKit
npm run test:types        # the declarations and every README snippet compile
npm run size:lib          # the build stays inside its size budget
```

Always run checks through these scripts. Others exist for the build, the
bundlers and the device lab (`npm run` lists them); CI runs all of them.

## 4. The documentation standard

Code is read far more often than it is written, by people and by AI answers
quoting the README. Every pull request meets these rules:

- **A new file starts with a short comment** saying what it does and why it
  exists. Add one to an older file when you change it.
- **Comments explain why, not what.** Give the reason inline, in plain words. A
  reference must be one any reader can open: a public issue, pull request, RFC,
  spec or browser bug. Never cite private notes or internal plans.
- **Names say exactly what things are.** `jpeg`, not `jpg`; `maxInputPixels`,
  not `limit`.
- **Public API is documented in three places:** the JSDoc in `types/`, the
  README section for it, and a line in [CHANGELOG.md](CHANGELOG.md) under
  `[Unreleased]`, written for users ("Added", "Changed", "Fixed").
- **Every number has a source.** A size, a speed or a percentage in the docs
  comes from a test, the benchmark or a linked source. If it is an example, say
  so.
- **Answers come first.** A README or FAQ section opens with the direct
  answer, then the detail, so it stays accurate when quoted on its own.
- **Remove what is no longer true.** Dead code, stale comments and outdated docs
  go in the same pull request.

## 5. Open the pull request

- Fill in the template: what, why, how to test.
- Keep it to one change. It is squash-merged, so the title becomes the commit
  message: write it as plain words ("Keep EXIF orientation in workers").
- It merges once the `ci-ok` check passes and a code owner approves. `ci-ok`
  waits for every job in `.github/workflows/ci.yml`; a new job goes in its
  `needs` list.

## Reporting bugs

Use the issue templates. Include the compresso.js version, browser and OS, and
the smallest file or code that shows the problem. Security problems go by
email instead: see [SECURITY.md](SECURITY.md).

## License

By contributing, you agree that your contributions are licensed under the
[MIT License](LICENSE).
