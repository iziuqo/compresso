# RFC 0002: One place that reads options

- Status: proposed, implemented for 1.2.0
- Findings: COR-03, API-03, DOC-16

## Problem

`compress()` and the pool read the same options two ways. `compress()`
spread them over its defaults, `{ ...DEFAULTS, ...options }`, so an explicit
`undefined` replaced a default. The pool copied only the keys that weren't
`undefined`, so the same call gave a different answer there. Tested on
1.1.0 with each option set to `undefined`:

| Option | `compress()` | Pool worker |
| --- | --- | --- |
| `format` | threw `TypeError: …toLowerCase is not a function` | as omitted |
| `backgroundColor` | JPEG transparency came out black, not white | as omitted |
| `maxInputPixels` | **pixel-flood guard off**: a 10-gigapixel header reached decode | as omitted |
| `quality`, `maxSizeMB`, `maxWidth` | as omitted, by luck further down | as omitted |

`null` was worse in the pool, which posted it: `{ maxInputPixels: null }`
refused every file as too large. And `createCompressor()` let a call's
`undefined` replace its preset. Values that broke the output were taken
silently too: `maxWidth: 0` gave a 1 × 1 image, `quality: 'high'` made a
size target never fit. The type docs gave defaults for some options and no
unit or range for others.

## The contract

One function, `normalizeOptions()` in `src/options.js`, reads options for
`compress()`, the pool (before a job is queued) and `createCompressor()`.

1. **`undefined` and `null` mean "use the default"**, for every option, on
   every path. A `createCompressor()` call's `undefined` keeps the preset.
   `maxWidth` and `maxHeight` have no default, so unset still differs from
   `Infinity` (the JPEG fallback cap applies only when both are unset).
   Only an explicit `maxInputPixels: Infinity` turns the pixel guard off.
2. **A value that breaks the output throws a `TypeError`** naming the
   option, the value and what it accepts, before any work (a rejected
   promise, as every error from these functions is):

   | Option | Throws for | Message |
   | --- | --- | --- |
   | `maxWidth`, `maxHeight` | 0, below 0, NaN, not a number | `maxWidth must be above 0, got 0` |
   | `maxInputPixels` | 0, below 0, NaN, not a number | `maxInputPixels must be above 0, got NaN` |
   | `quality` | NaN, not a number | `quality must be from 0 to 1, got high` |
   | `format` | not a string | `format must be 'auto' or a format name, got 42` |

   A numeric string (`'800'`) is a number here, as it always worked.
3. **A value merely ignored or clamped today keeps working in 1.x**, and
   joins the 2.0 list below.
4. Options it doesn't read (the no-op `preserveAspectRatio`, anything
   unknown) are left out of the copy, so the pool can post the rest.

## The 2.0 list

Each of these works in 1.x and may throw in 2.0:

- `quality` outside 0 to 1 (`80`, `-1`, `0`): clamped to 0.01 to 1.
- A numeric string for any number (`quality: '0.5'`, `maxWidth: '800'`).
- `maxWidth` or `maxHeight` below 1 (`0.5`): gives a 1 px edge.
- `maxSizeMB` of 0, below 0 or NaN: means no size target.
- `format` naming something this library can't encode (`'gif'`, `'bmp'`):
  falls back to the best format, with `reason: 'unsupported-format'`.
- `backgroundColor` that isn't a CSS color, or isn't a string: the canvas
  ignores it, so transparency comes out black.
- `preserveAspectRatio`: a no-op since 1.0.

## Compatibility

A fix, not a break: every call that worked keeps its output, except that an
explicit `undefined` or `null` now gets the default it should always have
had. Calls that throw now produced a broken file or a confusing error
before. The pool now sends its worker the filled-in options, not only the
ones the caller set.
