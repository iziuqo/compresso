# The framework examples, built and used

`examples.test.js` copies each framework example in the repository's
`examples/` folder (listed in `apps.js`) into a small Vite app with that
framework's plugin, builds it against this package's `dist/`, and opens it in
Chromium. The vanilla page loads the UMD build its script tag names, served
from `dist/`. Each example must:

- pass axe-core's WCAG 2.2 A and AA rules, before and after a result shows;
- compress a picked photo, show its preview and say "Done." in its
  `role="status"` line;
- say why in that line when the file isn't an image, with no page error.

So every example has a labelled file input, a live status line, error
handling, and frees each result's object URL when it's replaced.

The Next.js example is built as an App Router app with `next build` (its form
on the home page, its route at `/api/upload`) and served by `next start`, so
the upload runs end to end. The Angular example is built with `ng build`
(`@angular/build:application`, zoneless). Both get a copy of this package in
their `node_modules`, the way npm installs it.

## Running it

```bash
npm ci --prefix test/examples   # once: Vite, Next.js, Angular, the frameworks and axe-core, pinned
npm run build
npm run test:examples
```
