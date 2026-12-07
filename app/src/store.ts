// What the app keeps between launches: the settings, and the songs the user imported
// (copied into the app's documents folder, songs/).
import { Directory, File, Paths } from "expo-file-system";
import { copyAsync } from "expo-file-system/legacy";
import { Asset } from "expo-asset";
import type { LangSetting } from "./i18n";
import { parseTheme, themeFile, type Theme } from "./theme";
import { loadPreset, PresetError } from "./visuals/preset/preset";
import type { VisualModule } from "./visuals/types";
import { BUNDLED, TEST_SONG, type BundledSong } from "./songs";

export type View = "detail" | "notes" | "overview" | "visual";

export type Settings = {
  lang: LangSetting;
  /** a theme id (built-in or imported) */
  theme: string;
  /** the view each song opens in */
  firstView: View;
  hideUnused: boolean;
  /** stereo separation for MODs, % */
  stereo: number;
  endAction: "next" | "repeat";
  /** play the songs of the list in a random order */
  shuffle: boolean;
  /** the effect of the Visual view (a module id, src/visuals) */
  visual: string;
};

export const DEFAULT_SETTINGS: Settings = {
  lang: "auto",
  theme: "dark",
  firstView: "detail",
  hideUnused: true,
  stereo: 20,
  endAction: "next",
  shuffle: false,
  visual: "copper",
};

const settingsFile = () => new File(Paths.document, "settings.json");

export function loadSettings(): Settings {
  try {
    const f = settingsFile();
    if (f.exists) {
      const s: Settings = { ...DEFAULT_SETTINGS, ...JSON.parse(f.textSync()) };
      // "auto" (by the song's channel count) is gone: songs open in the view chosen
      if (!["detail", "notes", "overview", "visual"].includes(s.firstView)) s.firstView = "detail";
      // the DOS theme became MUI
      if ((s.theme as string) === "dos") s.theme = "mui";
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

/**
 * Copies a song another app opened with modplay (iOS: a file URL, Android: a content URL)
 * into songs/. `name` is the file name if known. Returns the new file name, or null.
 * A name without a song extension gets one from the file's content.
 */
export async function importUri(uri: string, name?: string): Promise<string | null> {
  const dir = songsDir();
  let base = name ?? decodeURIComponent(uri.split(/[?#]/)[0].split("/").pop() ?? "song");
  base = base.replace(/[\/\\:]/g, "_") || "song";
  const tmp = new File(dir, `.incoming-${Date.now()}`);
  try {
    await copyAsync({ from: uri, to: tmp.uri });
  } catch {
    return null;
  }
  if (!SONG_EXT.test(base)) base += "." + sniffExt(tmp);
  const dot = base.lastIndexOf(".");
  const stem = base.slice(0, dot);
  const ext = base.slice(dot);
  let n = base;
  for (let i = 2; new File(dir, n).exists; i++) n = `${stem} (${i})${ext}`;
  try {
    tmp.move(new File(dir, n));
  } catch {
    return null;
  }
  return n;
}

/** the format of a song file by its content */
function sniffExt(f: File): string {
  try {
    const b = f.bytesSync().subarray(0, 1084);
    const at = (o: number, s: string) => [...s].every((c, i) => b[o + i] === c.charCodeAt(0));
    if (at(0, "Extended Module:")) return "xm";
    if (at(0, "IMPM")) return "it";
    if (at(44, "SCRM")) return "s3m";
  } catch {}
  return "mod";
}

export function removeImported(file: string) {
  try {
    new File(songsDir(), file).delete();
  } catch {}
}

// ---------- playlists ----------

export type Playlist = { id: string; name: string; songs: string[] };

const playlistsFile = () => new File(Paths.document, "playlists.json");

export function loadPlaylists(): Playlist[] {
  try {
    const f = playlistsFile();
    if (f.exists) return JSON.parse(f.textSync());
  } catch {}
  return [];
}

export function savePlaylists(p: Playlist[]) {
  try {
    const f = playlistsFile();
    if (!f.exists) f.create();
    f.write(JSON.stringify(p));
  } catch {}
}

// ---- themes from theme files (Documents/themes/<id>.json) ----

const themesDir = () => new Directory(Paths.document, "themes");

export function loadCustomThemes(): Theme[] {
  const d = themesDir();
  if (!d.exists) return [];
  const out: Theme[] = [];
  for (const f of d.list()) {
    if (!(f instanceof File) || !f.name.endsWith(".json")) continue;
    try {
      const t = parseTheme(f.textSync());
      if (typeof t !== "string") out.push(t);
    } catch {}
  }
  return out.sort((a, b) => a.name.en.localeCompare(b.name.en));
}

/** Adds (or replaces) a theme from a theme file's text: the theme, or an error message. */
export function addTheme(json: string): Theme | string {
  const t = parseTheme(json);
  if (typeof t === "string") return t;
  const d = themesDir();
  if (!d.exists) d.create();
  const f = new File(d, `${t.id}.json`);
  if (f.exists) f.delete();
  f.create();
  f.write(themeFile(t));
  return t;
}

export function removeTheme(id: string) {
  const f = new File(themesDir(), `${id}.json`);
  if (f.exists) f.delete();
}

/** A theme as a file in the cache folder (to share). */
export function themeToFile(t: Theme): string {
  const f = new File(Paths.cache, `${t.id}.featherplay-theme.json`);
  if (f.exists) f.delete();
  f.create();
  f.write(themeFile(t));
  return f.uri;
}

// ---- visual presets from preset files (Documents/visuals/<id>.json) ----

const visualsDir = () => new Directory(Paths.document, "visuals");
// a module's id is "preset:<id>"; the file is named after <id>
const fileId = (moduleId: string) => moduleId.replace(/^preset:/, "").replace(/[^a-z0-9._-]/gi, "_");

/** The visual presets the user has added (a file that no longer reads is left out). */
export function loadCustomVisuals(): VisualModule[] {
  const d = visualsDir();
  if (!d.exists) return [];
  const out: VisualModule[] = [];
  for (const f of d.list()) {
    if (!(f instanceof File) || !f.name.endsWith(".json")) continue;
    try {
      out.push(loadPreset(JSON.parse(f.textSync())));
    } catch {}
  }
  return out.sort((a, b) => a.name.en.localeCompare(b.name.en));
}

/** Adds (or replaces) a visual preset from a preset file's text (or its parsed JSON): the visual, or an error message. */
export function addVisual(src: string | unknown): VisualModule | string {
  let json: unknown;
  try {
    json = typeof src === "string" ? JSON.parse(src) : src;
  } catch (e: any) {
    return `not JSON (${String(e?.message ?? e)})`;
  }
  let v: VisualModule;
  try {
    v = loadPreset(json);
  } catch (e: any) {
    return e instanceof PresetError ? e.message : String(e?.message ?? e);
  }
  const d = visualsDir();
  if (!d.exists) d.create();
  const f = new File(d, `${fileId(v.id)}.json`);
  if (f.exists) f.delete();
  f.create();
  f.write(JSON.stringify(json, null, 2) + "\n");
  return v;
}

export function removeVisual(id: string) {
  const f = new File(visualsDir(), `${fileId(id)}.json`);
  if (f.exists) f.delete();
}

/**
 * A visual preset as a file in the cache folder (to share): a copy of the file it came from, or
 * for a built-in preset its JSON (given).
 */
export function visualToFile(id: string, builtinJson?: unknown): string | null {
  let text: string;
  if (builtinJson !== undefined) text = JSON.stringify(builtinJson, null, 2) + "\n";
  else {
    const src = new File(visualsDir(), `${fileId(id)}.json`);
    if (!src.exists) return null;
    text = src.textSync();
  }
  const f = new File(Paths.cache, `${fileId(id)}.featherplay-visual.json`);
  if (f.exists) f.delete();
  f.create();
  f.write(text);
  return f.uri;
}

/** Is this text a Featherplay visual preset (rather than a theme file)? */
export const isVisualFile = (text: string) => /"featherplayVisual"\s*:/.test(text);
