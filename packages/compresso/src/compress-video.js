/**
 * compresso.js/video — make a video fit, in the browser, with no server.
 *
 * The deciding is `planVideo` from compresso.js/plan, the same planner the
 * Compresso apps run on the phone: settings from the numbers, one encode,
 * and one correction pass when the encoder overshoots. This file is the
 * browser host it drives: WebCodecs does the encoding, through Mediabunny,
 * which reads the source (MP4, MOV, WebM, MKV and more) and writes MP4.
 * Stories E16.1 and E16.2 of the compresso.js roadmap.
 *
 * Mediabunny (MPL-2.0) is an optional peer: the app installs it, and it is
 * loaded on the first call, never bundled here, so the entry stays a few KB
 * and apps that never touch video never load it.
 *
 * Sound is copied as is when MP4 can hold it (AAC, Opus, MP3 and more), since
 * Chromium and Firefox have no AAC encoder and a copy costs no quality; the
 * planner is told its bitrate (`VideoSource.audioBitrate`) and budgets for
 * it. Sound MP4 can't hold is re-encoded at the bitrate the planner chose.
 */
import { throwIfAborted } from './host.js';
import { planVideo } from './plan.js';

const MB = 1024 * 1024;
/** Our codec names, best first among those planned for, and Mediabunny's for each. */
const CODECS = { h264: 'avc', hevc: 'hevc', vp9: 'vp9', av1: 'av1' };
/** The size `canCompressVideo()` checks an encoder at when given no source: 1080p. */
const PROBE_SIZE = { width: 1920, height: 1080 };
/** Packets read to estimate a track's frame rate and bitrate. */
const STATS_PACKETS = 300;

let mediabunny;
/** Mediabunny, loaded once, on first use, from the app's own install. */
async function loadMediabunny() {
  try {
    return (mediabunny ??= await import('mediabunny'));
  } catch (cause) {
    mediabunny = undefined;
    throw new Error(`compresso.js/video needs the 'mediabunny' package (npm i mediabunny): ${cause}`, { cause });
  }
}

/** Why this browser can't compress video, or null when it has WebCodecs. */
const missingWebCodecs = () =>
  typeof VideoEncoder === 'function' && typeof VideoDecoder === 'function' ? null : 'no-webcodecs';

/**
 * Whether this browser can compress video, and with which codecs, without
 * encoding anything. With a `source`, also whether it can decode that file
 * and encode at its size. See types/video.d.ts.
 */
export async function canCompressVideo(source, { codecs = Object.keys(CODECS) } = {}) {
  const no = (reason) => ({ supported: false, codecs: [], reason });
  const missing = missingWebCodecs();
  if (missing) return no(missing);
  let mb;
  try {
    mb = await loadMediabunny();
  } catch {
    return no('no-mediabunny');
  }
  let size = PROBE_SIZE;
  if (source) {
    const input = new mb.Input({ source: new mb.BlobSource(source), formats: mb.ALL_FORMATS });
    try {
      const track = await input.getPrimaryVideoTrack();
      if (!track) return no('no-video-track');
      if (!(await track.canDecode())) return no('undecodable');
      size = { width: track.displayWidth, height: track.displayHeight };
    } catch {
      return no('unreadable');
    } finally {
      input.dispose?.();
    }
  }
  const writable = [];
  for (const codec of codecs) {
    if (CODECS[codec] && (await mb.canEncodeVideo(CODECS[codec], size))) writable.push(codec);
  }
  return writable.length ? { supported: true, codecs: writable, reason: null } : no('no-encoder');
}

/**
 * Make `source` fit: at or under `maxSizeMB` when given, never bigger than
 * the source, as MP4. See types/video.d.ts for the options and the result.
 */
export async function compressVideo(source, options = {}) {
  const { maxSizeMB, quality, maxLongEdge, maxFps, audio = true, codecs = ['h264'], signal, onProgress } = options;
  const missing = missingWebCodecs();
  if (missing) throw new Error('compresso.js/video needs WebCodecs, which this browser does not have');
  throwIfAborted(signal);
  const mb = await loadMediabunny();
  const input = new mb.Input({ source: new mb.BlobSource(source), formats: mb.ALL_FORMATS });
  try {
    const host = await browserHost(mb, input, source, codecs, audio);
    const recipe = { codecs, quality, maxLongEdge, maxFps, audio, targetBytes: maxSizeMB > 0 ? Math.floor(maxSizeMB * MB) : null };
    const { result, settings, kept, missedTarget } = await planVideo(host, recipe, { signal, onProgress });
    const { width, height, durationMs } = host.source;
    return {
      file: result,
      size: result.size,
      originalSize: source.size,
      width: settings?.width ?? width,
      height: settings?.height ?? height,
      durationMs,
      settings,
      kept,
      missedTarget,
    };
  } finally {
    input.dispose?.();
  }
}

/**
 * The `VideoHost` for one source: what it is (size, frame rate, length,
 * sound), and an `encode` that runs one Mediabunny conversion to MP4 at the
 * planner's settings.
 */
async function browserHost(mb, input, source, preferred, withAudio) {
  const video = await input.getPrimaryVideoTrack();
  if (!video) throw new TypeError('compressVideo: the file has no video track');
  const sound = withAudio ? await input.getPrimaryAudioTrack() : null;
  const format = new mb.Mp4OutputFormat({ fastStart: 'in-memory' });
  // A track MP4 holds is copied as is, so the plan budgets its own bitrate.
  const copiesSound = !!sound && format.getSupportedAudioCodecs().includes(sound.codec);
  const { averagePacketRate: fps } = await video.computePacketStats(STATS_PACKETS);
  const facts = {
    width: video.displayWidth,
    height: video.displayHeight,
    fps: Number.isFinite(fps) && fps > 0 ? fps : 30,
    durationMs: (await input.computeDuration()) * 1000,
    hasAudio: !!sound,
    originalSize: source.size,
    audioBitrate: copiesSound ? Math.ceil((await sound.computePacketStats(STATS_PACKETS)).averageBitrate) : undefined,
  };
  const codecs = (await canCompressVideo(null, { codecs: preferred })).codecs;
  if (!codecs.length) throw new Error('compressVideo: this browser has no encoder for the codecs asked for');

  return {
    source: facts,
    codecs,
    // Nothing smaller was possible: the source itself, as a File.
    keep: async () => (source instanceof File ? source : new File([source], 'video', { type: source.type })),
    async encode(settings, { signal, onProgress }) {
      const target = new mb.BufferTarget();
      const output = new mb.Output({ format, target });
      const conversion = await mb.Conversion.init({
        input,
        output,
        tracks: 'primary',
        video: {
          codec: CODECS[settings.codec],
          width: settings.width,
          height: settings.height,
          fit: 'contain',
          // Only a cap changes the frame rate: a variable one stays as it is.
          frameRate: settings.fps < facts.fps - 0.5 ? settings.fps : undefined,
          quality: new mb.Quality({ bitrate: settings.videoBitrate, bitrateMode: 'constant' }),
        },
        audio: !settings.audioBitrate
          ? { discard: true }
          : copiesSound ? {} : { quality: new mb.Quality({ bitrate: settings.audioBitrate }) },
        showWarnings: false,
      });
      const lost = conversion.discardedTracks.find(({ track, reason }) => track.type === 'video' && reason !== 'discarded_by_user');
      if (!conversion.isValid || lost) {
        throw new Error(`compressVideo: this browser can't convert this video (${lost?.reason ?? 'no output tracks'})`);
      }
      conversion.onProgress = (fraction) => onProgress?.(fraction);
      const cancel = () => conversion.cancel();
      signal?.addEventListener('abort', cancel, { once: true });
      try {
        await conversion.execute();
      } catch (error) {
        throwIfAborted(signal);
        throw error;
      } finally {
        signal?.removeEventListener('abort', cancel);
      }
      const name = `${(source.name ?? 'video').replace(/\.[^.]+$/, '')}.mp4`;
      const file = new File([target.buffer], name, { type: 'video/mp4' });
      return { result: file, bytes: file.size };
    },
  };
}
