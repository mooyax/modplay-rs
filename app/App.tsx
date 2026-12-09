// modplay: a tracker music player (MOD / XM / IT / S3M) on the modplay-rs / featheraudio
// engines. Screens: the song list, the playback screen, the settings. Playback goes on in
// the background, with the song on the lock screen / in the notification.
//
// CI builds (EXPO_PUBLIC_MODPLAY_SELFTEST=1 at build time) check the player on start (every
// included song loads, a song plays and its position moves, a song with loop off ends) and
// print one line "MODPLAY_SELFTEST PASS ..." or "... FAIL ..." to the log. Other builds
// don't: the test plays sound.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BackHandler, Linking, PermissionsAndroid, Platform, StatusBar, View } from "react-native";
import { File, Paths } from "expo-file-system";
import * as DocumentPicker from "expo-document-picker";
import { useFonts } from "expo-font";
import * as Modplay from "./modules/modplay/src";
import { resolveLang, translator } from "./src/i18n";
import { findTheme } from "./src/theme";
import { Ctx, Text } from "./src/ui";
import {
  bundledSongs,
  testSong,
  importedSongs,
  importFiles,
  importUri,
  addTheme,
  loadCustomThemes,
  loadCustomVisuals,
  addVisual,
  isVisualFile,
  loadPlaylists,
  loadSettings,
  removeImported,
  savePlaylists,
  saveSettings,
  type Playlist,
  type Settings,
  type Song,
  type View as ViewKind,
} from "./src/store";
import LibraryScreen, { type Filter } from "./src/LibraryScreen";
import PlayerScreen from "./src/PlayerScreen";
import SettingsScreen from "./src/SettingsScreen";
import { exportSong } from "./src/exportSong";

const SELFTEST = process.env.EXPO_PUBLIC_MODPLAY_SELFTEST === "1";
// screenshot builds (EXPO_PUBLIC_MODPLAY_SHOTS=1, .github/workflows/shots.yml) go through the
// store screenshots by themselves, in Japanese then English, printing "MODPLAY_SHOT <name>"
// when each is on screen (the CI takes the picture then)
const SHOTS = process.env.EXPO_PUBLIC_MODPLAY_SHOTS === "1";

/** the list's song ids in a random order, starting with `first` */
function shuffled(ids: string[], first?: string): string[] {
  const a = ids.filter((id) => id !== first);
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return first && ids.includes(first) ? [first, ...a] : a;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function log(s: string) {
  // iOS release builds pass only errors to the system log, where the CI looks for the line
  if (!__DEV__ && (s.startsWith("MODPLAY_SELFTEST") || s.startsWith("MODPLAY_SHOT"))) console.error(s);
  else console.log(s);
}

async function selfTest(songs: Song[], end: Song): Promise<string | null> {
  for (const s of songs) {
    const info = Modplay.load(s.uri, { loop: true });
    if (!(info.channels > 0 && info.orders.length > 0 && Array.isArray(info.usedChannels))) return `${s.file}: bad info ${JSON.stringify(info)}`;
  }
  Modplay.load(songs[0].uri, { loop: true });
  Modplay.play();
  await sleep(1500);
  const st = Modplay.status();
  if (!st || !(st.seconds > 0.8)) return `the song did not move: ${JSON.stringify(st)}`;
  if (Modplay.rows(st.pattern, 0, 4).length !== 4) return "rows";
  // a song with loop off ends, and "onEnd" fires
  let ended = false;
  const sub = Modplay.addListener("onEnd", () => (ended = true));
  Modplay.load(end.uri, { loop: false });
  for (let i = 0; i < 120 && !ended; i++) await sleep(250);
  sub.remove();
  Modplay.pause();
  Modplay.unload();
  if (!ended) return "onEnd did not fire";
  // export: the test song (about 2 s) + 1 s fade, written as AAC
  const out = new File(Paths.cache, "selftest.m4a");
  let progress = 0;
  const psub = Modplay.addListener("onExportProgress", (e) => (progress = e.percent));
  const secs = await Modplay.exportM4a(end.uri, out.uri, { fadeSeconds: 1 });
  psub.remove();
  if (!(secs > 1 && out.exists && out.size > 4000 && progress === 100)) return `export: ${secs} s, ${out.exists ? out.size : "no"} bytes, ${progress}%`;
  out.delete();
  return null;
}

export default function App() {
  const [settings, setSettingsState] = useState<Settings>(() => loadSettings());
  const [customThemes, setCustomThemes] = useState(() => loadCustomThemes());
  const [customVisuals, setCustomVisuals] = useState(() => loadCustomVisuals());
  const [fontsReady] = useFonts({
    FeatherplayAmiga: require("./assets/fonts/FeatherplayAmiga-Regular.ttf"),
    "FeatherplayAmiga-Bold": require("./assets/fonts/FeatherplayAmiga-Bold.ttf"),
  });
  const chosen = findTheme(settings.theme, customThemes);
  // until its font has loaded, a theme shows the system font
  const theme = useMemo(() => (chosen.font && !fontsReady ? { ...chosen, font: undefined } : chosen), [chosen, fontsReady]);
  const t = useMemo(() => translator(resolveLang(settings.lang)), [settings.lang]);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const setSettings = useCallback((s: Settings) => {
    setSettingsState(s);
    saveSettings(s);
  }, []);

  const [screen, setScreen] = useState<"library" | "player" | "settings">("library");
  const [bundled, setBundled] = useState<Song[]>([]);
  const [imported, setImported] = useState<Song[]>(() => importedSongs());
  const songs = useMemo(() => [...bundled, ...imported], [bundled, imported]);
  const [current, setCurrent] = useState<Song | null>(null);
  const [info, setInfo] = useState<Modplay.SongInfo | null>(null);
  const [paused, setPaused] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [playlists, setPlaylistsState] = useState<Playlist[]>(() => loadPlaylists());
  const setPlaylists = useCallback((p: Playlist[]) => {
    setPlaylistsState(p);
    savePlaylists(p);
  }, []);
  const [filter, setFilter] = useState<Filter>("all");
  // the screenshot run sets the player's view and full screen
  const [shotView, setShotView] = useState<ViewKind | undefined>(undefined);
  const [shotFull, setShotFull] = useState<boolean | undefined>(undefined);
  // what plays next: the list a song was opened from (song ids), and its shuffled order
  const queue = useRef<string[]>([]);
  const order = useRef<string[]>([]);
  // while the self-test runs, its songs' ends are not the app's
  const testing = useRef(false);

  // the latest values for the event handlers
  const ref = useRef({ songs, current, settings });
  ref.current = { songs, current, settings };

  /** `list`: the songs it was opened from (they play next) */
  const open = useCallback((song: Song, andPlay: boolean, list?: Song[]) => {
    const s = ref.current.settings;
    if (list) {
      queue.current = list.map((x) => x.id);
      order.current = shuffled(queue.current, song.id);
    }
    try {
      const inf = Modplay.load(song.uri, { loop: s.endAction === "repeat", stereoSeparation: s.stereo });
      setInfo(inf);
      setCurrent(song);
      ref.current.current = song;
      setError(null);
      Modplay.setNowPlaying({ title: song.credit?.title ?? (inf.title.trim() || song.file), artist: song.credit?.artist ?? song.file });
      if (andPlay) {
        Modplay.play();
        setPaused(false);
      }
      return true;
    } catch (e) {
      setError(`${song.file}: ${e}`);
      return false;
    }
  }, []);

  const step = useCallback(
    (d: number, andPlay: boolean) => {
      const { songs, current, settings } = ref.current;
      const byId = new Map(songs.map((s) => [s.id, s]));
      // the queue's songs that still exist, in play order
      let ids = (settings.shuffle ? order.current : queue.current).filter((id) => byId.has(id));
      if (ids.length === 0) {
        ids = songs.map((s) => s.id);
        queue.current = ids;
        order.current = shuffled(ids, current?.id);
        if (settings.shuffle) ids = order.current;
      }
      if (ids.length === 0) return;
      let i = current ? ids.indexOf(current.id) : -1;
      // skip songs that cannot be played (at most once around)
      for (let k = 0; k < ids.length; k++) {
        i = (((i + d) % ids.length) + ids.length) % ids.length;
        if (open(byId.get(ids[i])!, andPlay)) return;
      }
    },
    [open],
  );

  const play = useCallback(async () => {
    if (Platform.OS === "android" && Platform.Version >= 33) {
      // the playback notification (the music plays without it, too)
      await PermissionsAndroid.request("android.permission.POST_NOTIFICATIONS" as any).catch(() => {});
    }
    if (!ref.current.current) step(1, false);
    Modplay.play();
    setPaused(false);
  }, [step]);

  const pause = useCallback(() => {
    Modplay.pause();
    setPaused(true);
  }, []);

  // the store screenshots (SHOTS builds only)
  const shots = async (b: Song[]) => {
    const song = (file: string) => b.find((x) => x.file === file) ?? b[0];
    const base = settingsRef.current;
    const shot = async (name: string, wait: number) => {
      await sleep(wait);
      log(`MODPLAY_SHOT ${name}`);
      await sleep(12000); // the CI takes the picture (its log reader can lag a few seconds)
    };
    // (the iOS simulator's log reader starts slowly: give it time before the first picture)
    await sleep(Platform.OS === "ios" ? 30000 : 3000);
    for (const lang of ["ja", "en"] as const) {
      const set = (o: Partial<Settings>) => setSettings({ ...base, lang, hideUnused: true, endAction: "repeat", ...o });
      set({ theme: "dark" });
      setShotFull(false);
      setShotView("detail");
      open(song("drozerix_-_silicon_dancer.mod"), true, b);
      setScreen("player");
      await shot(`${lang}-1-detail`, 6000);
      set({ theme: "dark", visual: "bobs" });
      setShotView("visual");
      open(song("crusaders.xm"), true, b);
      await shot(`${lang}-2-bobs`, 7000);
      set({ theme: "dark" });
      setShotView("notes");
      open(song("av_momnt.xm"), true, b);
      Modplay.playFrom(6); // into the full part of the song (32 channels)
      await shot(`${lang}-3-notes`, 8000);
      set({ theme: "dark", visual: "milk" });
      setShotView("visual");
      open(song("drozerix_-_war_path.xm"), true, b);
      setShotFull(true);
      await shot(`${lang}-4-fullscreen`, 8000);
      setShotFull(false);
      set({ theme: "dark" });
      setPlaylists([{ id: "shots", name: lang === "ja" ? "お気に入り" : "Favorites", songs: b.slice(0, 4).map((x) => x.id) }]);
      setFilter("all");
      setScreen("library");
      await shot(`${lang}-5-library`, 3000);
      set({ theme: "amiga" });
      setScreen("settings");
      await shot(`${lang}-6-settings`, 3000);
    }
    log("MODPLAY_SHOT done");
  };

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        Modplay.init();
        const b = await bundledSongs();
        if (!alive) return;
        if (SELFTEST) {
          testing.current = true;
          const why = await selfTest(b, await testSong());
          testing.current = false;
          log(why ? `MODPLAY_SELFTEST FAIL ${why}` : `MODPLAY_SELFTEST PASS rate=${Modplay.sampleRate()} songs=${b.length}`);
          if (why) setError(`self-test: ${why}`);
        }
        if (alive) {
          setBundled(b);
          setReady(true);
        }
        if (SHOTS && alive) shots(b);
      } catch (e) {
        log(`MODPLAY_SELFTEST FAIL ${e}`);
        setError(String(e));
      }
    })();
    const subs = [
      Modplay.addListener("onEnd", () => {
        if (!testing.current) step(1, true);
      }),
      Modplay.addListener("onRemote", ({ command }) => {
        if (command === "next") step(1, true);
        else if (command === "previous") step(-1, true);
        else setPaused(command === "pause");
      }),
    ];
    return () => {
      alive = false;
      subs.forEach((s) => s.remove());
      Modplay.shutdown();
    };
  }, [step]);

  // songs opened with modplay from other apps (Files, mail, a file manager)
  const openUrl = useCallback(
    async (url: string | null) => {
      if (!url || !/^(file|content):/.test(url)) return;
      // a theme file: add it to the themes and use it; a visual preset: add it to the effects
      // and show it
      if (/\.(json|fptheme)$/i.test(decodeURIComponent(url))) {
        try {
          const text = await new File(url).text();
          if (isVisualFile(text)) {
            const v = addVisual(text);
            if (typeof v === "string") setError(`${t("presetImportFailed")}: ${v}`);
            else {
              setCustomVisuals(loadCustomVisuals());
              setSettings({ ...settingsRef.current, visual: v.id });
              setScreen("settings");
            }
            return;
          }
          const r = addTheme(text);
          if (typeof r === "string") setError(`${t("themeImportFailed")}: ${r}`);
          else {
            setCustomThemes(loadCustomThemes());
            setSettings({ ...settingsRef.current, theme: r.id });
            setScreen("settings");
          }
        } catch (e: any) {
          setError(`${t("themeImportFailed")}: ${String(e?.message ?? e)}`);
        }
        return;
      }
      const name = await importUri(url);
      // iOS copies the file into Documents/Inbox for us: that copy is no longer needed
      if (url.includes("/Inbox/")) {
        try {
          new File(url).delete();
        } catch {}
      }
      const list = importedSongs();
      setImported(list);
      const song = list.find((s) => s.file === name);
      if (!song) {
        setError(`${t("openFailed")}: ${decodeURIComponent(url.split("/").pop() ?? url)}`);
        return;
      }
      setFilter("imported");
      if (open(song, true, list)) setScreen("player");
    },
    [open, t],
  );
  useEffect(() => {
    Linking.getInitialURL().then(openUrl);
    const sub = Linking.addEventListener("url", (e) => openUrl(e.url));
    return () => sub.remove();
  }, [openUrl]);

  // the end-of-song setting applies to the song playing now too
  useEffect(() => {
    if (current) Modplay.setLoop(settings.endAction === "repeat");
  }, [settings.endAction, current]);

  // Android back button: back to the list
  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      if (screen === "library") return false;
      setScreen("library");
      return true;
    });
    return () => sub.remove();
  }, [screen]);

  const importSongs = useCallback(async () => {
    const r = await DocumentPicker.getDocumentAsync({ type: "*/*", multiple: true, copyToCacheDirectory: true });
    if (r.canceled) return;
    importFiles(r.assets.map((a) => ({ uri: a.uri, name: a.name })));
    setImported(importedSongs());
  }, []);

  // writing a song to an .m4a (one at a time; progress shown over the screen)
  const [exporting, setExporting] = useState<{ name: string; percent: number } | null>(null);
  const doExport = useCallback(
    async (song: Song, title: string) => {
      if (exporting) return;
      setExporting({ name: title || song.file, percent: 0 });
      try {
        await exportSong(song, title, settings.stereo, (percent) => setExporting((e) => (e ? { ...e, percent } : e)));
      } catch (e: any) {
        setError(String(e?.message ?? e));
      } finally {
        setExporting(null);
      }
    },
    [exporting, settings.stereo],
  );

  let body;
  if (screen === "settings") {
    body = (
      <SettingsScreen
        settings={settings}
        onChange={setSettings}
        onBack={() => setScreen("library")}
        customThemes={customThemes}
        onThemes={() => setCustomThemes(loadCustomThemes())}
        customVisuals={customVisuals}
        onVisuals={() => setCustomVisuals(loadCustomVisuals())}
      />
    );
  } else if (screen === "player" && current && info) {
    body = (
      <PlayerScreen
        song={current}
        info={info}
        paused={paused}
        settings={settings}
        onPlay={play}
        onPause={pause}
        onPrev={() => step(-1, !paused)}
        onNext={() => step(1, !paused)}
        onBack={() => setScreen("library")}
        onExport={() => doExport(current, current.credit?.title ?? info.title.trim())}
        onSeek={(order) => Modplay.playFrom(order)}
        onToggleRepeat={() => setSettings({ ...settings, endAction: settings.endAction === "repeat" ? "next" : "repeat" })}
        onVisual={(id) => setSettings({ ...settings, visual: id })}
        customVisuals={customVisuals}
        shotView={shotView}
        shotFull={shotFull}
        onToggleShuffle={() => {
          if (!settings.shuffle) order.current = shuffled(queue.current, current.id);
          setSettings({ ...settings, shuffle: !settings.shuffle });
        }}
      />
    );
  } else {
    body = (
      <LibraryScreen
        songs={ready ? songs : imported}
        playlists={playlists}
        onPlaylists={setPlaylists}
        filter={filter}
        onFilter={setFilter}
        current={current}
        currentTitle={current?.credit?.title ?? (info?.title.trim() || current?.file || "")}
        paused={paused}
        onOpen={(s, list) => {
          if (open(s, true, list)) setScreen("player");
        }}
        onShowPlayer={() => setScreen("player")}
        onPlay={play}
        onPause={pause}
        onImport={importSongs}
        onRemove={(s) => {
          removeImported(s.file);
          setImported(importedSongs());
          setPlaylists(playlists.map((pl) => ({ ...pl, songs: pl.songs.filter((id) => id !== s.id) })));
        }}
        onSettings={() => setScreen("settings")}
        onExport={(s) => doExport(s, s.credit?.title ?? "")}
      />
    );
  }

  return (
    <Ctx.Provider value={{ theme, t }}>
      <StatusBar barStyle={theme.statusBar === "light" ? "light-content" : "dark-content"} />
      <View style={{ flex: 1, backgroundColor: theme.bg }}>
        {body}
        {exporting && (
          <View style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0, backgroundColor: "rgba(0,0,0,0.5)", alignItems: "center", justifyContent: "center" }}>
            <View style={{ minWidth: 220, padding: 20, gap: 10, backgroundColor: theme.panel, borderRadius: theme.radius }}>
              <Text numberOfLines={1} style={{ color: theme.text, fontSize: 15, fontWeight: "700" }}>{exporting.name}</Text>
              <Text style={{ color: theme.dim, fontSize: 13 }}>
                {t("exporting")} … {exporting.percent}%
              </Text>
              <View style={{ height: 4, borderRadius: 2, backgroundColor: theme.faint }}>
                <View style={{ width: `${exporting.percent}%`, height: 4, borderRadius: 2, backgroundColor: theme.acc }} />
              </View>
            </View>
          </View>
        )}
        {error && (
          <Text onPress={() => setError(null)} style={{ position: "absolute", left: 16, right: 16, bottom: 110, padding: 10, backgroundColor: "#5A1F1F", color: "#FFDADA", fontSize: 12, borderRadius: 8 }}>
            {t("cannotPlay")} — {error}
          </Text>
        )}
      </View>
    </Ctx.Provider>
  );
}
