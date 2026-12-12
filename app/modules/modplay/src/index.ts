// The modplay player (MOD / IT / S3M / XM) for the modplay app. One song at a time; it keeps
// playing in the background (iOS: needs UIBackgroundModes "audio" in app.json), with the
// song on the lock screen / in the notification.
//
//   import * as Modplay from "modplay";
//   Modplay.init();
//   const info = Modplay.load(uri, { loop: false });
//   Modplay.setNowPlaying({ title: info.title, artist: "song.xm" });
//   Modplay.play();
//   Modplay.addListener("onEnd", () => playNext());
import { requireNativeModule } from "expo-modules-core";

type Subscription = { remove(): void };

const N = requireNativeModule("Modplay");

// The channel count of the song loaded (0: none). Players built before featheraudio PR #1 and
// modplay-rs PR #6 end the app when a scope is asked of a channel the song does not have (an
// XM past twice its channels), and the screens can still ask with the last song's channels
// for a frame after the next song is loaded; scopes() keeps such channels away from them.
let songChannels = 0;

export type SongInfo = {
  title: string;
  /** "MOD", "XM (Rust engine)", "IT", "S3M" ... */
  format: string;
  /** "CIA" / "VBL" for MODs, else the format */
  timing: string;
  channels: number;
  /** the pattern at each song position (-1: skip / end marker) */
  orders: number[];
  /** sample (MOD, S3M) or instrument (XM, IT) names: often the song's message */
  samples: string[];
  /** what each sample / instrument is guessed to be: "drums", "bass", "lead", "pad" or
   *  "other" (missing from players built before 1.1; see src/visuals/kinds.ts) */
  kinds?: string[];
  /** how sure each guess is, 0..1 */
  kindConfidence?: number[];
  /** the channels that get a note somewhere in the song (the others never sound) */
  usedChannels: number[];
  /** the format has a volume column worth showing (see rows) */
  volumeColumn: boolean;
  /** played by the bit-exact ProTracker engine */
  protracker: boolean;
  fileSize: number;
  rate: number;
};

export type Status = {
  playing: boolean;
  order: number;
  pattern: number;
  row: number;
  /** rows in the current pattern */
  rows: number;
  speed: number;
  bpm: number;
  /** seconds into the song */
  seconds: number;
  /** the song ended (only with loop off) */
  ended: boolean;
};

export type LoadOptions = {
  /** loop the song (default) or stop at its end ("onEnd" then fires) */
  loop?: boolean;
  /** stereo separation for MODs, 0..100 % (default 20: Amiga channels are hard left/right) */
  stereoSeparation?: number;
};

export type RemoteCommand = "play" | "pause" | "next" | "previous";

/** Sets up the audio output. Safe to call more than once. */
export function init(): boolean {
  return N.init();
}
/** Stops the output and frees the song. */
export function shutdown(): void {
  N.shutdown();
  songChannels = 0;
}
export function sampleRate(): number {
  return N.sampleRate();
}

/**
 * Loads a song (file URI or path) in place of the current one. It starts from the beginning,
 * and is heard if playing (see play / pause). Throws if the file cannot be read or played.
 */
export function load(uri: string, options: LoadOptions = {}): SongInfo {
  // (a song that fails to load leaves the last one playing, and its channel count)
  const info: SongInfo = JSON.parse(N.load(uri, options.loop ?? true, options.stereoSeparation ?? 20));
  songChannels = typeof info.channels === "number" && info.channels > 0 ? Math.floor(info.channels) : 0;
  return info;
}
export function unload(): void {
  N.unload();
  songChannels = 0;
}

/** Starts (or resumes) the output: the song is heard, also in the background. */
export function play(): void {
  N.play();
}
/** Fades out and stops the output (the song stays where it is). */
export function pause(): void {
  N.pause();
}
export function isPaused(): boolean {
  return N.isPaused();
}
export function setLoop(on: boolean): void {
  N.setLoop(on);
}
/** Jumps to a song position (index into SongInfo.orders). */
export function playFrom(order: number): void {
  N.playFrom(order);
}

export function status(): Status | null {
  const s = N.status();
  return s ? JSON.parse(s) : null;
}

/**
 * Pattern rows for display: `count` rows from `first` (rows outside the pattern are left
 * out), each one 8-character text per channel, like "C-3 01 A0F" ("." for empty fields).
 * `volume`: show the volume column instead of the effect (when SongInfo.volumeColumn).
 */
export function rows(pattern: number, first: number, count: number, volume = false): string[][] {
  const s = N.rows(pattern, first, count, volume);
  return s ? JSON.parse(s) : [];
}

/** VU meter levels 0..1, one per channel. */
export function vu(): number[] {
  return N.vu();
}
/**
 * Waveforms for display ("scopes"): 40 points (-1..1, scaled by the volume) of the sample
 * each channel is playing, one array per channel asked for. A channel the song does not have
 * is flat (the player is not asked about it).
 */
export function scopes(channels: number[]): number[][] {
  const real = channels.filter(isSongChannel);
  const flat: number[] = real.length ? N.scopes(real) : [];
  let k = 0;
  return channels.map((ch) => {
    if (!isSongChannel(ch)) return new Array<number>(40).fill(0);
    const i = k++;
    return flat.slice(i * 40, i * 40 + 40);
  });
}
function isSongChannel(ch: number): boolean {
  return Number.isInteger(ch) && ch >= 0 && ch < songChannels;
}
export function setMuted(channel: number, muted: boolean): void {
  N.setMuted(channel, muted);
}
export function isMuted(channel: number): boolean {
  return N.isMuted(channel);
}

/** What the lock screen / notification shows. */
export function setNowPlaying(info: { title: string; artist?: string }): void {
  N.setNowPlaying({ title: info.title, artist: info.artist ?? "" });
}

/**
 * "onEnd": the song ended (loop off).
 * "onRemote": a lock screen / notification / headset command, or the system paused or
 * resumed playback (a call, headphones unplugged). "play" and "pause" are already done;
 * "next" and "previous" are up to the app.
 */
export type ExportOptions = {
  /** stereo separation for MODs, 0..100 % (default 20) */
  stereoSeparation?: number;
  /** fade-out after the song's end, seconds (default 8): a looping song fades into its second time round */
  fadeSeconds?: number;
  /** cut a longer song here, seconds (default 1800) */
  maxSeconds?: number;
};

/**
 * Writes a song (file URI or path) to `dst` as AAC in an .m4a file, without touching the song
 * playing. Progress comes as "onExportProgress" ({ percent }). Resolves to the seconds written.
 */
export function exportM4a(src: string, dst: string, options: ExportOptions = {}): Promise<number> {
  return N.exportM4a(src, dst, options.stereoSeparation ?? 20, options.fadeSeconds ?? 8, options.maxSeconds ?? 1800);
}

export function addListener(event: "onEnd", listener: () => void): Subscription;
export function addListener(event: "onExportProgress", listener: (e: { percent: number }) => void): Subscription;
export function addListener(event: "onRemote", listener: (e: { command: RemoteCommand }) => void): Subscription;
export function addListener(event: string, listener: (e: any) => void): Subscription {
  return N.addListener(event, listener);
}
