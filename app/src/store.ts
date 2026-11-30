// What the app keeps between launches: the settings, and the songs the user imported
// (copied into the app's documents folder, songs/).
import { Directory, File, Paths } from "expo-file-system";
import { Asset } from "expo-asset";
import type { LangSetting } from "./i18n";
import type { ThemeName } from "./theme";
import { BUNDLED, TEST_SONG, type BundledSong } from "./songs";

export type View = "detail" | "notes" | "overview";

export type Settings = {
  lang: LangSetting;
  theme: ThemeName;
  /** the view each song opens in */
  firstView: View;
  hideUnused: boolean;
  /** stereo separation for MODs, % */
  stereo: number;
  endAction: "next" | "repeat";
};

export const DEFAULT_SETTINGS: Settings = {
  lang: "auto",
  theme: "dark",
  firstView: "detail",
  hideUnused: true,
  stereo: 20,
  endAction: "next",
};

const settingsFile = () => new File(Paths.document, "settings.json");

export function loadSettings(): Settings {
  try {
    const f = settingsFile();
    if (f.exists) {
      const s: Settings = { ...DEFAULT_SETTINGS, ...JSON.parse(f.textSync()) };
      // "auto" (by the song's channel count) is gone: songs open in the view chosen
      if (!["detail", "notes", "overview"].includes(s.firstView)) s.firstView = "detail";
      return s;
    }
  } catch {}
  return DEFAULT_SETTINGS;
}

export function saveSettings(s: Settings) {
  try {
    const f = settingsFile();
    if (!f.exists) f.create();
    f.write(JSON.stringify(s));
  } catch {}
}

export type Song = {
  /** unique: "b:<file>" for included songs, "i:<file>" for imported ones */
  id: string;
  file: string;
  uri: string;
  bundled: boolean;
  credit?: BundledSong;
};

const SONG_EXT = /\.(mod|xm|it|s3m|mptm|stk|nst)$/i;

function songsDir(): Directory {
  const d = new Directory(Paths.document, "songs");
  if (!d.exists) d.create({ intermediates: true });
  return d;
}

export async function bundledSongs(): Promise<Song[]> {
  return Promise.all(
    BUNDLED.map(async (b) => {
      const a = Asset.fromModule(b.asset);
      await a.downloadAsync();
      return { id: `b:${b.file}`, file: b.file, uri: a.localUri ?? a.uri, bundled: true, credit: b };
    }),
  );
}

/** the short test song (not in the list) for the self-test */
export async function testSong(): Promise<Song> {
  const a = Asset.fromModule(TEST_SONG.asset);
  await a.downloadAsync();
  return { id: "t:test", file: TEST_SONG.file, uri: a.localUri ?? a.uri, bundled: true };
}

export function importedSongs(): Song[] {
  try {
    return songsDir()
      .list()
      .filter((x): x is File => x instanceof File && SONG_EXT.test(x.name))
      .map((f) => ({ id: `i:${f.name}`, file: f.name, uri: f.uri, bundled: false }))
      .sort((a, b) => a.file.localeCompare(b.file));
  } catch {
    return [];
  }
}

/** copies picked files into songs/ (a name already there gets a number) */
export function importFiles(files: { uri: string; name: string }[]): string[] {
  const dir = songsDir();
  const added: string[] = [];
  for (const f of files) {
    let name = f.name.replace(/[\/\\]/g, "_");
    const dot = name.lastIndexOf(".");
    const stem = dot > 0 ? name.slice(0, dot) : name;
    const ext = dot > 0 ? name.slice(dot) : "";
    for (let i = 2; new File(dir, name).exists; i++) name = `${stem} (${i})${ext}`;
    try {
      new File(f.uri).copySync(new File(dir, name));
      added.push(name);
    } catch {}
  }
  return added;
}

export function removeImported(file: string) {
  try {
    new File(songsDir(), file).delete();
  } catch {}
}
