/**
 * The video half of compresso.js/plan: bitrate, resolution and frame rate,
 * without the pixels.
 *
 * Phones encode video on their hardware chip, so unlike a photo, a video
 * can't be test-encoded ten times in memory. The planner instead works out the
 * settings from the numbers (`fitVideo`, pure), the host encodes once, and
 * when the encoder overshoots (hardware lands within about 5–10% of the
 * bitrate it is asked for) one corrective pass runs with the overshoot priced
 * in (`planVideo`), and one more at a smaller frame when that correction
 * shows the encoder ignores a lower bitrate (rule 6). The host can be
 * Media3 on Android, AVFoundation on iOS, WebCodecs or a test fake.
 *
 * The rules:
 *   1. Never bigger: output is capped at the source's own size, and when
 *      nothing smaller is possible, the source itself is the answer.
 *   2. Without a size target, `quality` sets the bitrate at the source's
 *      resolution and frame rate. Bits grow slower than pixels and frames (a
 *      4K or 60 fps picture needs less per pixel than 1080p30), so the rate is
 *      anchored at 1080p30 and scaled by a power of each (`qualityBitrate`).
 *   3. A size target is a ceiling. Its byte budget becomes a bitrate, and the
 *      resolution steps down a ladder of standard heights until each pixel
 *      gets enough bits to look clean, rather than blocky at full size.
 *   4. Sound is budgeted first. The plan re-encodes it at 96 kbps, or 64
 *      kbps when tight. A host that would rather copy the track as is
 *      (`VideoSource.audioBitrate`) gets exactly that bitrate set aside,
 *      unless a target leaves sound less than its share and the host can
 *      re-encode (`VideoSource.canReencodeAudio`): then the copy would starve
 *      the picture, or miss the target outright, so the track is re-encoded.
 *   5. Never below the floor: the picture always gets at least 100 kbps, so
 *      a tiny clip is kept rather than encoded to mush.
 *   6. An encoder that ignores a lower bitrate has a floor of its own: the
 *      frame steps down instead. Safari 26's H.264 encoder writes at least a
 *      set number of bits per pixel per frame, whatever it is asked for
 *      (measured on a Mac and an iPhone, December 2026), so a correction that
 *      only lowers the bitrate writes the same file. `planVideo` then takes
 *      what the encoder wrote as that floor and runs one more pass at the
 *      largest frame it fits.
 */
import { resolveFormat, throwIfAborted } from './host.js';

/** Short-edge heights the resolution steps down through to meet a target. */
const LADDER = [2160, 1440, 1080, 720, 540, 480, 360];
/**
 * One rung under the ladder, only for an encoder with a floor: at 360p30
 * Safari 26 wrote at least 0.24–0.26 Mbps, more than a 6 minute clip's 10 MB
 * budget leaves the picture (about 0.15 Mbps). 426x240 is the usual rung
 * under 360p on streaming ladders (a choice, not a measurement).
 */
const FLOOR_RUNGS = [240];
/**
 * A floor measured at one frame is assumed this much higher per pixel at a
 * smaller one. Safari on a Mac wrote 7% more per pixel at 360p than at 720p
 * (0.034 against 0.032 bits); on iOS 26, 21% less. 10% covers the Mac.
 */
const FLOOR_ROOM = 1.1;
/**
 * Bits per pixel per frame below which H.264 starts to look blocky; a step
 * down the ladder looks better than going under it.
 */
const MIN_BITS_PER_PIXEL = 0.07;
/**
 * Bits per pixel per frame at quality 1 for a 1080p30 picture, in H.264
 * terms. The default quality 0.8 gives 0.1, about 6.2 Mbps at 1080p30: the
 * 6–7.8 Mbps that Apple's HLS Authoring Specification lists for its 1080p
 * H.264 rungs, at the low end, since a sent clip need not stream.
 */
const BITS_PER_PIXEL_AT_FULL = 0.125;
/** The picture `BITS_PER_PIXEL_AT_FULL` is set for: 1080p at 30 fps. */
const REFERENCE = { pixels: 1920 * 1080, fps: 30 };
/**
 * How bits grow with pixels and with frames, as powers. Pixels to the 0.75
 * (the common rule of thumb for bitrate ladders: 4K needs about 2.8x 1080p,
 * not 4x; the same HLS spec's 720p rungs, 3–4.5 Mbps, sit on it). Frames to
 * the 0.5, an estimate: at 60 fps each frame differs less from the last, so 60
 * fps costs about 1.4x 30 fps, not 2x.
 */
const PIXEL_POWER = 0.75;
const FPS_POWER = 0.5;
/** Bits each codec needs for the same picture, relative to H.264. */
const CODEC_COST = { h264: 1, vp9: 0.65, hevc: 0.6, av1: 0.55 };
/** Frame rate a target caps at: 60 fps costs bits a sent clip rarely needs. */
const TARGET_FRAME_RATE = 30;
/** AAC audio bitrate when the host re-encodes sound, and the lower one when a budget is tight. */
const AUDIO_BITRATE = 96_000;
const TIGHT_AUDIO_BITRATE = 64_000;
/** Audio may take at most this share of a target's bitrate before it drops to the tight rate. */
const AUDIO_SHARE = 1 / 8;
/** The lowest video bitrate worth encoding at; below it a target is out of reach. */
const MIN_VIDEO_BITRATE = 100_000;
/** Room left under a ceiling for MP4 overhead and a hardware encoder overshooting. */
const MARGIN = 0.92;
/**
 * Encodes an honest encoder gets: the first, and one correction. An encoder
 * found to have a floor gets one more, at a smaller frame (rule 6).
 */
const MAX_PASSES = 2;

/**
 * The encoder settings for `source`, or `null` when the source should be kept
 * because nothing smaller is possible. Pure: no host, no I/O.
 *
 * `overshoot` is how much bigger than estimated the encoder's output came out
 * (1 = spot on); `planVideo` passes it after a pass that missed, so the next
 * plan asks for proportionally fewer bits.
 *
 * `floor` is the bits per pixel per frame the encoder would not go under
 * (0 = none; `planVideo` measures it, rule 6). With a floor, estimates
 * count it, the 240p rung opens, and a plan the source's size binds steps
 * the frame down instead of keeping the source. With 0 the plan is the same
 * as without the argument.
 *
 * @param {object} source See `VideoSource` in types/plan.d.ts.
 * @param {object} recipe See `VideoRecipe`; its first codec is the one planned for.
 * @param {number} [overshoot]
 * @param {number} [floor]
 * @returns {object | null} See `VideoSettings`.
 */
export function fitVideo(source, recipe, overshoot = 1, floor = 0) {
  const { originalSize = 0, durationMs, hasAudio } = source;
  const codec = recipe.codecs[0] ?? 'h264';
  const cost = CODEC_COST[codec] ?? 1;
  const quality = Math.min(1, Math.max(0.01, recipe.quality ?? 0.8));
  const target = recipe.targetBytes ?? Infinity;
  const ceiling = Math.min(target, originalSize || Infinity);
  const seconds = durationMs / 1000;
  if (!(seconds > 0)) throw new RangeError('A video plan needs the duration');
  const audible = hasAudio && recipe.audio !== false;
  // A sound track the host copies as is costs exactly its own bitrate: it
  // can't step down to the tight rate, only be re-encoded instead.
  const copiedAudio = source.audioBitrate > 0 ? source.audioBitrate : 0;
  // The floor's bitrate at `size` and `rate`: real bits, so not priced by `overshoot`.
  const floorBitrate = ({ width, height }, rate) => floor * FLOOR_ROOM * width * height * rate;
  const bytesAt = (size, rate, videoBitrate, audioBitrate) =>
    Math.ceil(((Math.max(videoBitrate, floorBitrate(size, rate) / overshoot) + audioBitrate) * seconds * overshoot) / 8);
  const fits = (plan) => plan.bytes <= ceiling * MARGIN;

  const full = scaled(source, recipe.maxLongEdge);
  const fps = Math.min(source.fps, recipe.maxFps ?? Infinity);
  const audioBitrate = audible ? copiedAudio || AUDIO_BITRATE : 0;
  const copyAudio = audible && copiedAudio > 0;
  const settings = (size, rate, video, audio, copy) => ({
    codec,
    ...size,
    fps: rate,
    videoBitrate: video,
    audioBitrate: audio,
    copyAudio: copy,
    bytes: bytesAt(size, rate, video, audio),
  });
  // The quality plan at `size`, at `quality`'s bits. An encoder that
  // overshot is asked for proportionally fewer bits, so what it really
  // writes lands on the look `quality` asks for. (Chrome on Android wrote 60
  // fps phone clips at about twice the bitrate asked, on real Pixels and
  // Galaxys: without this the correction pass priced itself out and kept
  // the source.)
  const byQuality = (size) =>
    settings(size, fps, Math.max(MIN_VIDEO_BITRATE, Math.round(qualityBitrate(size, fps, quality * cost) / overshoot)), audioBitrate, copyAudio);

  // The frames a smaller plan may step down to: the source's own short edge, then the ladder.
  const shortEdge = Math.min(full.width, full.height);
  const rungs = [shortEdge, ...LADDER.concat(floor ? FLOOR_RUNGS : []).filter((rung) => rung < shortEdge)];
  const sizes = rungs.map((rung) => scaled(full, Infinity, rung));

  const plan = byQuality(full);
  if (fits(plan)) return plan;

  // Only the source's own size binds: the source is the smallest honest
  // answer, unless a floor kept the frame from getting any lighter (then
  // the same look at the largest smaller frame that fits).
  if (target >= (originalSize || Infinity)) return (floor && sizes.slice(1).map(byQuality).find(fits)) || null;

  // The target binds: turn its bytes into bits per second, audio first.
  const targetFps = Math.min(fps, TARGET_FRAME_RATE);
  const total = (target * MARGIN * 8) / seconds / overshoot;
  const share = total * AUDIO_SHARE;
  const reencodedAudio = AUDIO_BITRATE <= share ? AUDIO_BITRATE : TIGHT_AUDIO_BITRATE;
  // Copy a track that fits its share, one no bigger than its re-encode would
  // be (re-encoding it would only lose quality), or one the host can't re-encode.
  const copy = copyAudio && (copiedAudio <= Math.max(share, reencodedAudio) || !source.canReencodeAudio);
  const audio = !audible ? 0 : copy ? copiedAudio : reencodedAudio;
  const video = Math.max(MIN_VIDEO_BITRATE, Math.round(total - audio));

  // The largest rung that still gets enough bits per pixel, and whose floor
  // (if any) fits the picture's budget; the smallest otherwise.
  const clean = (size) =>
    video / (size.width * size.height * targetFps) >= MIN_BITS_PER_PIXEL * cost &&
    floorBitrate(size, targetFps) <= video * overshoot;
  const size = sizes.find(clean) ?? sizes[sizes.length - 1]; // not `.at()`: Chrome 92+
  return settings(size, targetFps, video, audio, copy);
}

/**
 * Plan and encode one video through `host`. See types/plan.d.ts for the
 * `VideoHost` contract and the shape of the returned decision.
 */
export async function planVideo(host, recipe, { signal, onProgress } = {}) {
  const { source } = host;
  const codec = resolveFormat(recipe.codecs, host.codecs, 'h264');
  const planned = { ...recipe, codecs: [codec] };
  const original = source.originalSize || Infinity;
  const ceiling = Math.min(recipe.targetBytes ?? Infinity, original);
  const finish = (decision) => {
    onProgress?.(1);
    return decision;
  };
  const keep = async (missedTarget) =>
    finish({ result: await host.keep(), settings: null, kept: true, missedTarget });

  throwIfAborted(signal);
  let settings = fitVideo(source, planned);
  if (!settings) return keep(false);
  let overshoot = 1;
  /** Bits per pixel per frame the pass before asked for and wrote. */
  let before;
  for (let pass = 1; ; pass++) {
    throwIfAborted(signal);
    // Each pass fills half of what is left (0–.5, .5–.75, .75–.875): never stalls or goes back.
    const onPass = (fraction) => onProgress?.(1 - (2 - fraction) / 2 ** pass);
    const { result, bytes } = await host.encode(settings, { signal, onProgress: onPass });
    const fits = bytes <= ceiling;
    const pixels = settings.width * settings.height * settings.fps;
    const asked = settings.videoBitrate / pixels;
    const wrote = ((bytes * 8000) / source.durationMs - settings.audioBitrate) / pixels;
    // The correction asked for fewer bits per pixel, and the encoder wrote
    // nearer what it wrote before than what an honest one would have: a
    // floor (rule 6). One more pass at a smaller frame, if there is one.
    const floored = !fits && pass === MAX_PASSES && asked < before.asked &&
      wrote > (before.wrote + (asked * before.wrote) / before.asked) / 2;
    const smaller = floored ? fitVideo(source, planned, overshoot, wrote) : null;
    const again = smaller && smaller.width * smaller.height * smaller.fps < pixels ? smaller : null;
    // No more passes, or none would help: the plan itself (at the floor
    // bitrate) already expected to miss.
    const last = !again && (pass >= MAX_PASSES || settings.bytes > ceiling);
    // A last miss that still beats the source is the smallest file there is:
    // give it, and say so, rather than nothing.
    if (fits || (last && bytes < original)) {
      return finish({ result, settings, kept: false, missedTarget: !fits });
    }
    await host.discard?.(result);
    if (last) return keep(ceiling < original);
    before = { asked, wrote };
    // The floor pass keeps the overshoot from before: pass 2's miss was the floor, not an overshoot.
    settings = again ?? fitVideo(source, planned, (overshoot *= bytes / settings.bytes));
    if (!settings) return keep(false);
  }
}

/**
 * The video bitrate that gives `size` at `fps` the look `weight` (quality
 * times the codec's cost) asks for: the 1080p30 rate, scaled by
 * `PIXEL_POWER` and `FPS_POWER`.
 */
function qualityBitrate({ width, height }, fps, weight) {
  const atReference = BITS_PER_PIXEL_AT_FULL * weight * REFERENCE.pixels * REFERENCE.fps;
  return Math.round(atReference * ((width * height) / REFERENCE.pixels) ** PIXEL_POWER * (fps / REFERENCE.fps) ** FPS_POWER);
}

/**
 * `size` scaled down (never up) so its long edge is at most `maxLongEdge` and
 * its short edge at most `maxShortEdge`, in even pixels, which video encoders
 * need.
 */
function scaled({ width, height }, maxLongEdge, maxShortEdge = Infinity) {
  const long = Math.max(width, height);
  const short = Math.min(width, height);
  const scale = Math.min(1, (maxLongEdge ?? Infinity) / long, maxShortEdge / short);
  // Rounded down, so a cap is never passed; the epsilon absorbs float error.
  const even = (edge) => Math.max(2, 2 * Math.floor((edge * scale) / 2 + 1e-9));
  return { width: even(width), height: even(height) };
}
