# Agent notes: compresso.js

Read this first, whatever tool you are (Claude Code, Codex, Cursor, Copilot).
`CLAUDE.md` points here so there is one copy. Humans: the same steps are in
[CONTRIBUTING.md](CONTRIBUTING.md).

## What this repo is

The open-source (MIT) library `compresso.js` in `packages/compresso`, plus
`examples/`, `benchmark/` and `rfcs/`. The apps built on it (iPhone, Android,
website, web app) live in a separate private repository and take the library
from npm, so nothing here may depend on them.

Everything runs on any Linux machine or GitHub Actions. No setup beyond Node 20
or 22 and, for browser tests, Playwright's browsers.

## Set up and check

```bash
npm ci
npm run build:lib
npm run test:lib          # unit tests, plain Node
npm run test:lib:browser  # needs: (cd packages/compresso && npx playwright install chromium firefox webkit)
npm run test:types
npm run size:lib
```

Run the part you touched; CI runs everything (Chromium, Firefox, WebKit, an
iPhone simulator, seven bundlers) on each pull request. A cloud sandbox
without Firefox or WebKit can leave those to CI.

## How changes land

- One branch and one pull request per change. It merges once the `ci-ok`
  check passes; `main` is protected, so nobody pushes to it directly.
- Ethan's Claude project (GitHub `ethanhartmann`) has the final say: other
  accounts and tools work on branches and PRs only and never push to `main`;
  it reviews their PRs and accepts, changes or rejects them. `CODEOWNERS`
  asks for that review on every PR. Shared progress is logged in the private
  repo's `_docs/handoff/STATUS.md`.
- A new CI job goes in `ci-ok`'s `needs` list, or `ci-ok` fails and names it.
- Add types for new API (`packages/compresso/types`), keep README snippets
  compiling (`npm run test:types`) and note the change under `[Unreleased]`
  in [CHANGELOG.md](CHANGELOG.md).
- Releases: follow the header of
  [`.github/workflows/release.yml`](.github/workflows/release.yml). A `vX.Y.Z`
  tag stages the version on npm through trusted publishing (no npm token
  anywhere); an npm maintainer approves it with 2FA before it goes live.
- The device lab page deploys to GitHub Pages from `lab-pages.yml`.

## House rules

- Lean, clear, DRY, well documented, and fast: the library runs on every
  upload, so bundle size has a budget (`size:lib`) and the main thread must
  never block.
- Follow the documentation standard in
  [CONTRIBUTING.md](CONTRIBUTING.md#4-the-documentation-standard): a header
  comment on new files, the reason inline in every comment, and every number
  sourced or labelled as an example.
- Plans and private notes live in the private repository, never here. No
  public file cites one: give the reason inline instead.
- Widest support: old Safari, Android WebView, every bundler, ESM, CJS and UMD.
- Names say exactly what things are (`jpeg`, not `jpg`).
- Keep README, FAQ and docs answers accurate and quotable: search engines and
  AI answers read them.
- Never add code from the private apps (including Plus) here.
