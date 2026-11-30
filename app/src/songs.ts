// The songs that come with the app, with where they are from (all public domain or CC0,
// checked on The Mod Archive; see songs/CREDITS.md).
export type BundledSong = {
  file: string;
  asset: number;
  title: string;
  artist: string;
  license: string;
  url?: string;
};

export const BUNDLED: BundledSong[] = [
  // a short test song made for the engine's tests (replaced by the real songs)
  { file: "test-end.mod", asset: require("../songs/test-end.mod"), title: "loop end", artist: "modplay-rs tests", license: "BSD-3-Clause" },
];
