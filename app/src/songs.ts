// The songs that come with the app, with where they are from. Each one was checked on
// The Mod Archive (licence on its page, MD5 of the file) on 2026-11-30; see songs/CREDITS.md.
export type BundledSong = {
  file: string;
  asset: number;
  title: string;
  artist: string;
  license: string;
  url: string;
};

const MA = "https://modarchive.org/index.php?request=view_by_moduleid&query=";

export const BUNDLED: BundledSong[] = [
  { file: "drozerix_-_silicon_dancer.mod", asset: require("../songs/drozerix_-_silicon_dancer.mod"), title: "Silicon Dancer", artist: "Drozerix", license: "Public Domain", url: MA + "209692" },
  { file: "crusaders.xm", asset: require("../songs/crusaders.xm"), title: "Crusaders", artist: "JAM", license: "Public Domain", url: MA + "177809" },
  { file: "drozerix_-_war_path.xm", asset: require("../songs/drozerix_-_war_path.xm"), title: "War Path", artist: "Drozerix", license: "Public Domain", url: MA + "190185" },
  { file: "k_jose_-_merrily_strolling.xm", asset: require("../songs/k_jose_-_merrily_strolling.xm"), title: "Merrily Strolling", artist: "K. Jose", license: "CC0", url: MA + "192913" },
  { file: "av_momnt.xm", asset: require("../songs/av_momnt.xm"), title: "A moment of love...", artist: "Andreas Viklund", license: "CC BY", url: MA + "34324" },
  { file: "82730-sunshine.it", asset: require("../songs/82730-sunshine.it"), title: "Cloudy sunshine", artist: "Beyond", license: "Public Domain", url: MA + "167848" },
  { file: "christodream.it", asset: require("../songs/christodream.it"), title: "Christofori's Dream", artist: "christofori", license: "Public Domain", url: MA + "37053" },
  { file: "kj_jose_-_a_new_frontend.s3m", asset: require("../songs/kj_jose_-_a_new_frontend.s3m"), title: "A New Frontend", artist: "K. Jose", license: "Public Domain", url: MA + "178540" },
];

/** a 4-second song made for the engine's tests: the self-test plays it to its end */
export const TEST_SONG = { file: "test-end.mod", asset: require("../songs/test-end.mod") as number };
