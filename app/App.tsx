// modplay: a tracker music player (MOD / IT / S3M / XM) on the modplay-rs / featheraudio
// engines. This first version plays the bundled songs one after another, shows the pattern
// being played and the channel meters, and keeps playing in the background.
//
// On start it checks the player by itself (every bundled song loads, the song plays and its
// position moves, a song with loop off ends) and prints one line "MODPLAY_SELFTEST PASS ..."
// or "... FAIL ..." to the log (the CI looks for it).
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, PermissionsAndroid, Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { Asset } from "expo-asset";
import * as Modplay from "./modules/modplay/src";

type Song = { file: string; asset: number };

const SONGS: Song[] = [{ file: "test-end.mod", asset: require("./songs/test-end.mod") }];
/** a short song that ends (for the self-test) */
const END_TEST = SONGS[0];

const MONO = Platform.select({ ios: "Menlo", default: "monospace" });
const VISIBLE_ROWS = 11;

async function uriOf(m: number): Promise<string> {
  const a = Asset.fromModule(m);
  await a.downloadAsync();
  if (!a.localUri) throw new Error("no local file for an asset");
  return a.localUri;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function log(s: string) {
  // iOS release builds pass only errors to the system log, where the CI looks for the line
  if (!__DEV__ && s.startsWith("MODPLAY_SELFTEST")) console.error(s);
  else console.log(s);
}

async function selfTest(uris: string[], endUri: string): Promise<string | null> {
  for (let i = 0; i < uris.length; i++) {
    const info = Modplay.load(uris[i], { loop: true });
    if (!(info.channels > 0 && info.orders.length > 0)) return `${SONGS[i].file}: bad info ${JSON.stringify(info)}`;
  }
  // plays and moves
  Modplay.load(uris[0], { loop: true });
  Modplay.play();
  await sleep(1500);
  const st = Modplay.status();
  if (!st || !(st.seconds > 0.8)) return `the song did not move: ${JSON.stringify(st)}`;
  const rows = Modplay.rows(st.pattern, 0, 4);
  if (rows.length !== 4) return `rows: ${JSON.stringify(rows)}`;
  // a song with loop off ends, and "onEnd" fires
  let ended = false;
  const sub = Modplay.addListener("onEnd", () => (ended = true));
  Modplay.load(endUri, { loop: false });
  for (let i = 0; i < 120 && !ended; i++) await sleep(250);
  sub.remove();
  Modplay.pause();
  if (!ended) return "onEnd did not fire";
  return null;
}

export default function App() {
  const uris = useRef<string[]>([]);
  const [current, setCurrent] = useState(-1);
  const [info, setInfo] = useState<Modplay.SongInfo | null>(null);
  const [status, setStatus] = useState<Modplay.Status | null>(null);
  const [rows, setRows] = useState<string[][]>([]);
  const [vu, setVu] = useState<number[]>([]);
  const [paused, setPaused] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const currentRef = useRef(-1);

  const open = useCallback((i: number, andPlay: boolean) => {
    const n = SONGS.length;
    const k = ((i % n) + n) % n;
    try {
      const inf = Modplay.load(uris.current[k], { loop: false });
      setInfo(inf);
      setCurrent(k);
      currentRef.current = k;
      Modplay.setNowPlaying({ title: inf.title.trim() || SONGS[k].file, artist: SONGS[k].file });
      setError(null);
      if (andPlay) {
        Modplay.play();
        setPaused(false);
      }
    } catch (e) {
      setError(String(e));
    }
  }, []);

  const play = useCallback(async () => {
    if (Platform.OS === "android" && Platform.Version >= 33) {
      // the playback notification (the music keeps playing without it)
      await PermissionsAndroid.request("android.permission.POST_NOTIFICATIONS" as any).catch(() => {});
    }
    if (currentRef.current < 0) open(0, false);
    Modplay.play();
    setPaused(false);
  }, [open]);

  const pause = useCallback(() => {
    Modplay.pause();
    setPaused(true);
  }, []);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        Modplay.init();
        uris.current = await Promise.all(SONGS.map((s) => uriOf(s.asset)));
        const endUri = await uriOf(END_TEST.asset);
        const why = await selfTest(uris.current, endUri);
        log(why ? `MODPLAY_SELFTEST FAIL ${why}` : `MODPLAY_SELFTEST PASS rate=${Modplay.sampleRate()} songs=${SONGS.length}`);
        if (!alive) return;
        if (why) setError(`self-test: ${why}`);
        open(0, false);
        setReady(true);
      } catch (e) {
        log(`MODPLAY_SELFTEST FAIL ${e}`);
        setError(String(e));
      }
    })();
    const subs = [
      Modplay.addListener("onEnd", () => open(currentRef.current + 1, true)),
      Modplay.addListener("onRemote", ({ command }) => {
        if (command === "next") open(currentRef.current + 1, true);
        else if (command === "previous") open(currentRef.current - 1, true);
        else setPaused(command === "pause");
      }),
    ];
    return () => {
      alive = false;
      subs.forEach((s) => s.remove());
      Modplay.shutdown();
    };
  }, [open]);

  // the display follows the song while the app is in front
  useEffect(() => {
    let active = AppState.currentState === "active";
    const sub = AppState.addEventListener("change", (s) => (active = s === "active"));
    const t = setInterval(() => {
      if (!active || currentRef.current < 0) return;
      const st = Modplay.status();
      setStatus(st);
      if (st) setRows(Modplay.rows(st.pattern, st.row - (VISIBLE_ROWS >> 1), VISIBLE_ROWS));
      setVu(Modplay.vu());
    }, 50);
    return () => {
      clearInterval(t);
      sub.remove();
    };
  }, []);

  const firstRow = status ? status.row - (VISIBLE_ROWS >> 1) : 0;
  const pad = status ? Math.max(0, -firstRow) : 0;

  return (
    <View style={s.root}>
      <Text style={s.app}>modplay</Text>
      <View style={s.card}>
        <Text style={s.title} numberOfLines={1}>
          {info ? info.title.trim() || SONGS[current]?.file : ready ? "—" : "starting…"}
        </Text>
        <Text style={s.sub}>
          {info ? `${SONGS[current]?.file} · ${info.format} · ${info.channels} ch` : ""}
          {status ? ` · pos ${status.order}/${info?.orders.length ?? 0} · ${Math.floor(status.seconds / 60)}:${String(Math.floor(status.seconds % 60)).padStart(2, "0")}` : ""}
        </Text>
        <View style={s.vuRow}>
          {vu.map((v, i) => (
            <Pressable key={i} style={s.vuCell} onPress={() => Modplay.setMuted(i, !Modplay.isMuted(i))}>
              <View style={[s.vuBar, { height: 4 + v * 36, opacity: Modplay.isMuted(i) ? 0.25 : 1 }]} />
            </Pressable>
          ))}
        </View>
      </View>

      <ScrollView horizontal style={s.patternBox} contentContainerStyle={{ paddingRight: 12 }}>
        <View>
          {Array.from({ length: pad }).map((_, i) => (
            <Text key={`p${i}`} style={s.row}> </Text>
          ))}
          {rows.map((cells, i) => {
            const r = firstRow + pad + i;
            const now = status && r === status.row;
            return (
              <Text key={r} style={[s.row, now && s.rowNow]}>
                <Text style={s.rowNum}>{String(r).padStart(3, "0")} </Text>
                {cells.join(" ")}
              </Text>
            );
          })}
        </View>
      </ScrollView>

      <View style={s.controls}>
        <Pressable style={s.btn} onPress={() => open(current - 1, !paused)}>
          <Text style={s.btnText}>⏮</Text>
        </Pressable>
        <Pressable style={[s.btn, s.btnMain]} onPress={paused ? play : pause}>
          <Text style={s.btnText}>{paused ? "▶" : "⏸"}</Text>
        </Pressable>
        <Pressable style={s.btn} onPress={() => open(current + 1, !paused)}>
          <Text style={s.btnText}>⏭</Text>
        </Pressable>
      </View>
      {error && <Text style={s.error}>{error}</Text>}

      <ScrollView style={s.list}>
        {SONGS.map((song, i) => (
          <Pressable key={song.file} onPress={() => open(i, true)} style={[s.item, i === current && s.itemNow]}>
            <Text style={s.itemText}>{song.file}</Text>
          </Pressable>
        ))}
      </ScrollView>
    </View>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: "#101418", paddingTop: 56, paddingHorizontal: 14 },
  app: { color: "#7fd1b9", fontSize: 13, fontWeight: "700", letterSpacing: 2, marginBottom: 8 },
  card: { backgroundColor: "#182028", borderRadius: 12, padding: 14 },
  title: { color: "#f2f5f7", fontSize: 20, fontWeight: "700" },
  sub: { color: "#8fa0ad", fontSize: 12, marginTop: 4 },
  vuRow: { flexDirection: "row", alignItems: "flex-end", height: 44, marginTop: 12, gap: 3 },
  vuCell: { flex: 1, height: 44, justifyContent: "flex-end" },
  vuBar: { backgroundColor: "#7fd1b9", borderRadius: 2 },
  patternBox: { flexGrow: 0, marginTop: 12, backgroundColor: "#0b0e11", borderRadius: 8, paddingVertical: 6, paddingLeft: 8 },
  row: { fontFamily: MONO, fontSize: 12, lineHeight: 17, color: "#9fb0bd" },
  rowNow: { color: "#ffffff", backgroundColor: "#24414a" },
  rowNum: { color: "#51606b" },
  controls: { flexDirection: "row", justifyContent: "center", gap: 18, marginVertical: 14 },
  btn: { width: 56, height: 56, borderRadius: 28, backgroundColor: "#182028", alignItems: "center", justifyContent: "center" },
  btnMain: { backgroundColor: "#2b5c55", width: 68, height: 68, borderRadius: 34 },
  btnText: { color: "#f2f5f7", fontSize: 22 },
  error: { color: "#ff8a80", fontSize: 12, marginBottom: 8 },
  list: { flex: 1 },
  item: { paddingVertical: 12, paddingHorizontal: 10, borderRadius: 8 },
  itemNow: { backgroundColor: "#182028" },
  itemText: { color: "#d6dee4", fontSize: 15 },
});
