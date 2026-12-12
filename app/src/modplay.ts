// The player module (modules/modplay) as the screens use it, with the scope guard of
// modules/modplay/src/index.ts repeated here. Players built before featheraudio PR #1 and
// modplay-rs PR #6 end the app when a scope is asked of a channel the song does not have, and the
// iOS 1.0.0 build's updates must keep modules/modplay unchanged (it is part of that build's
// fingerprint), so its updates get the guard from this file. Once every store build has the fixed
// player, this file can go back to a plain re-export.
import * as N from "../modules/modplay/src";
export * from "../modules/modplay/src";

// the channel count of the song loaded (0: none)
let songChannels = 0;

export function load(uri: string, options?: N.LoadOptions): N.SongInfo {
  // (a song that fails to load leaves the last one playing, and its channel count)
  const info = N.load(uri, options);
  songChannels = typeof info.channels === "number" && info.channels > 0 ? Math.floor(info.channels) : 0;
  return info;
}
export function unload(): void {
  N.unload();
  songChannels = 0;
}
export function shutdown(): void {
  N.shutdown();
  songChannels = 0;
}
/** N.scopes, with a channel the song does not have flat (the player is not asked about it) */
export function scopes(channels: number[]): number[][] {
  const isSong = (ch: number) => Number.isInteger(ch) && ch >= 0 && ch < songChannels;
  const real = channels.filter(isSong);
  const got = real.length ? N.scopes(real) : [];
  let k = 0;
  return channels.map((ch) => (isSong(ch) ? got[k++] : new Array<number>(40).fill(0)));
}
