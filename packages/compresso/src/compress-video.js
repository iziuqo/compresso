/**
 * compresso.js/video — make a video fit, in the browser, with no server.
 *
 * The deciding is `planVideo` from compresso.js/plan, the same planner the
 * Compresso apps run on the phone: settings from the numbers, one encode,
 * and one correction pass when the encoder overshoots. This file is the
 * browser host it drives: WebCodecs does the encoding, through Mediabunny,
 * which reads the source (MP4, MOV, WebM, MKV and more) and writes MP4.
 *
 * Mediabunny (MPL-2.0) is an optional peer: the app installs it, and it is
 * loaded on the first call, never bundled here, so the entry stays a few KB
 * and apps that never touch video never load it.
 *
 * Sound is copied as is when MP4 can hold it (AAC, Opus, MP3 and more), since
 * Chromium and Firefox have no AAC encoder and a copy costs no quality; the
 * planner is told its bitrate (`VideoSource.audioBitrate`) and budgets for
 * it. Sound MP4 can't hold is re-encoded at the bitrate the planner chose.
 *
 * Big files: the source is read in place, a slice at a time, never
 * loaded whole. The output goes to memory for a small source, and for a big
 * one to the origin private file system (OPFS), so a 1 GB clip never holds
 * its MP4 in RAM. Both keep "fast start" (the index first, so a player can
 * begin before the end arrives): memory by writing the index last into the
 * front, disk by reserving room for it up front.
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
/** The output's MIME type. */
const MP4 = 'video/mp4';
/** With `storage: 'auto'`, a source bigger than this writes its output to disk, not memory. */
const DISK_THRESHOLD = 128 * MB;
/** The OPFS folder disk outputs are written to. */
const DISK_FOLDER = 'compresso.js-video';
/**
 * Disk outputs older than this are left over from earlier pages and are
 * deleted. A day, not "any not made here", so another open tab's file is
 * never deleted while that tab still uploads it.
 */
const DISK_LEFTOVER_AGE_MS = 24 * 60 * 60 * 1000;

let mediabunny;
/** Mediabunny, loaded once, on first use, from the app's own install. */
async function loadMediabunny() {
  try {
    return mediabunny ?? (mediabunny = await import('mediabunny'));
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
  const { maxSizeMB, quality, maxLongEdge, maxFps, audio = true, codecs = ['h264'], storage = 'auto', signal, onProgress } = options;
  const missing = missingWebCodecs();
  if (missing) throw new Error('compresso.js/video needs WebCodecs, which this browser does not have');
  throwIfAborted(signal);
  const mb = await loadMediabunny();
  const input = new mb.Input({ source: new mb.BlobSource(source), formats: mb.ALL_FORMATS });
  try {
    const host = await browserHost(mb, input, source, codecs, audio, storage);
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
 * sound), an `encode` that runs one Mediabunny conversion to MP4 at the
 * planner's settings, a `keep` for when nothing smaller is possible, and a
 * `discard` that deletes an encode the planner won't use.
 */
async function browserHost(mb, input, source, preferred, withAudio, storage) {
  const video = await input.getPrimaryVideoTrack();
  if (!video) throw new TypeError('compressVideo: the file has no video track');
  const track = await input.getPrimaryAudioTrack();
  const sound = withAudio ? track : null;
  // A track MP4 holds is copied as is, so the plan budgets its own bitrate.
  const copiesSound = !!sound && new mb.Mp4OutputFormat().getSupportedAudioCodecs().includes(sound.codec);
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
  const folder = await outputFolder(storage, source.size);
  const name = `${(source.name ?? 'video').replace(/\.[^.]+$/, '')}.mp4`;
  /** How to delete each disk output this host made, by its File. */
  const removers = new WeakMap();

  /**
   * One Mediabunny conversion of the source to MP4, with `video` and `audio`
   * as Mediabunny's track options, into memory or a new OPFS file.
   */
  async function convert(videoOptions, audioOptions, { signal, onProgress } = {}) {
    const sink = await openSink(mb, folder);
    const output = new mb.Output({ format: new mb.Mp4OutputFormat({ fastStart: sink.fastStart }), target: sink.target });
    const conversion = await mb.Conversion.init({
      input,
      output,
      tracks: 'primary',
      video: videoOptions,
      audio: audioOptions,
      showWarnings: false,
    });
    const cancel = () => conversion.cancel();
    signal?.addEventListener('abort', cancel, { once: true });
    try {
      const lost = conversion.discardedTracks.find(({ track, reason }) => track.type === 'video' && reason !== 'discarded_by_user');
      if (!conversion.isValid || lost) {
        throw new Error(`compressVideo: this browser can't convert this video (${lost?.reason ?? 'no output tracks'})`);
      }
      conversion.onProgress = (fraction) => onProgress?.(fraction);
      await conversion.execute();
    } catch (error) {
      // A failed or cancelled encode leaves nothing behind on disk. The
      // file can only be deleted once the output lets go of it: `cancel()`
      // returns the cancel already under way, or starts one.
      if (output.state !== 'finalized') await output.cancel().catch(() => {});
      await sink.remove();
      throwIfAborted(signal);
      throw error;
    } finally {
      signal?.removeEventListener('abort', cancel);
    }
    const file = await sink.file(name);
    removers.set(file, sink.remove);
    return file;
  }

  return {
    source: facts,
    codecs,
    // Nothing smaller was possible: the source itself, as a File. Without
    // the sound asked for, its picture is copied as is (no re-encode) into an
    // MP4 with no sound, which is smaller still: `audio: false` always holds.
    keep: async () =>
      withAudio || !track
        ? source instanceof File ? source : new File([source], 'video', { type: source.type })
        : convert({}, { discard: true }),
    async encode(settings, options) {
      const file = await convert(
        {
          codec: CODECS[settings.codec],
          width: settings.width,
          height: settings.height,
          fit: 'contain',
          // Only a cap changes the frame rate: a variable one stays as it is.
          frameRate: settings.fps < facts.fps - 0.5 ? settings.fps : undefined,
          quality: new mb.Quality({ bitrate: settings.videoBitrate, bitrateMode: 'constant' }),
        },
        !settings.audioBitrate
          ? { discard: true }
          : copiesSound ? {} : { quality: new mb.Quality({ bitrate: settings.audioBitrate }) },
        options,
      );
      return { result: file, bytes: file.size };
    },
    discard: (file) => removers.get(file)?.(),
  };
}

/**
 * The OPFS folder this job writes to, or null to write to memory. `'auto'`
 * goes to disk only for a source over `DISK_THRESHOLD` and where the browser
 * can write OPFS files from here (Chrome 86+, Firefox 111+, Safari 26+);
 * `'disk'` insists, and rejects where it can't.
 */
let diskFolder; // The promise of `openDiskFolder()`, shared by every job on the page.
async function outputFolder(storage, sourceSize) {
  if (storage === 'memory' || (storage !== 'disk' && !(sourceSize > DISK_THRESHOLD))) return null;
  // Plain `??` rather than `??=`: built files stay ES2020 (old Safari, WebViews).
  const folder = await (diskFolder ?? (diskFolder = openDiskFolder()));
  if (!folder && storage === 'disk') {
    throw new Error("compressVideo: storage 'disk' needs the origin private file system, which this browser can't write to here");
  }
  return folder;
}

/** This library's OPFS folder, or null where it can't be written: opened once a page. */
async function openDiskFolder() {
  try {
    if (typeof FileSystemFileHandle !== 'function' || !('createWritable' in FileSystemFileHandle.prototype)) return null;
    const root = await navigator.storage.getDirectory();
    const folder = await root.getDirectoryHandle(DISK_FOLDER, { create: true });
    // Having the API is not enough: some contexts (private windows, test
    // browsers) refuse the write itself, so try one.
    const probe = await folder.getFileHandle('.probe', { create: true });
    await (await probe.createWritable()).close();
    await folder.removeEntry('.probe');
    // Outputs an earlier page made and never cleared: the app has long
    // finished with them, and OPFS keeps files until they are deleted.
    for await (const handle of folder.values()) {
      const { lastModified } = await handle.getFile();
      if (Date.now() - lastModified > DISK_LEFTOVER_AGE_MS) await folder.removeEntry(handle.name).catch(() => {});
    }
    return folder;
  } catch {
    return null;
  }
}

/**
 * Where one encode writes: a Mediabunny target, the fast-start mode that
 * suits it, the finished File, and how to delete it. In memory, the whole
 * MP4 is built in RAM and its index written in front at the end. On disk,
 * chunks stream to a new OPFS file and room for the index is reserved up
 * front (Mediabunny's conversion estimates how much).
 */
async function openSink(mb, folder) {
  if (!folder) {
    const target = new mb.BufferTarget();
    return {
      target,
      fastStart: 'in-memory',
      file: async (name) => new File([target.buffer], name, { type: MP4 }),
      remove: async () => {},
    };
  }
  const entry = `${crypto.randomUUID()}.mp4`;
  const handle = await folder.getFileHandle(entry, { create: true });
  return {
    target: new mb.StreamTarget(await handle.createWritable(), { chunked: true }),
    fastStart: 'reserve',
    // The File reads from disk; wrapping it only renames it, without copying.
    file: async (name) => new File([await handle.getFile()], name, { type: MP4 }),
    remove: () => folder.removeEntry(entry).catch(() => {}),
  };
}
