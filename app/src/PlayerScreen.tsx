// The playback screen: the song, the channel meters, the pattern being played (three levels
// of detail) and the transport.
//
// The strip at the top shows a meter for every channel (any format, any channel count), with
// a frame around the channels the pattern view shows (drag it to move); the pattern view shows
//   detail   note, instrument, effect      4–5 channels on a phone held upright, with each
//            channel's waveform over its column
//   notes    the note only                 12–14 channels
//   overview a coloured mark per note (colour = instrument), every channel at once
// Channels the song never plays are left out (setting). Tapping a channel opens a sheet:
// mute, solo, show it here.
import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Animated, AppState, Modal, Platform, PanResponder, Pressable, ScrollView, View, useWindowDimensions, type LayoutChangeEvent } from "react-native";
import Svg, { Defs, Line, LinearGradient, Polyline, Rect, Stop } from "react-native-svg";
import * as Modplay from "./modplay";
import { AP, INSTRUMENT_COLORS, MONO, frame } from "./theme";
import { BevelEdge, Chip, Icon, IconButton, OverPicture, Panel, Text, useApp } from "./ui";
import type { Settings, Song, View as ViewKind } from "./store";
import VisualView from "./visuals/VisualView";
import { resolveLang } from "./i18n";
import { allVisuals, visualById } from "./visuals";
import type { VisualModule } from "./visuals/types";

const LINE = 20;
const DETAIL_W = 82;
const NOTES_W = 30;

type Props = {
  song: Song;
  info: Modplay.SongInfo;
  paused: boolean;
  settings: Settings;
  onPlay: () => void;
  onPause: () => void;
  onPrev: () => void;
  onNext: () => void;
  onBack: () => void;
  onExport: () => void;
  /** jumps to a song position (index into the order list) */
  onSeek: (order: number) => void;
  onToggleRepeat: () => void;
  onToggleShuffle: () => void;
  /** picks the effect of the Visual view */
  onVisual: (id: string) => void;
  /** the visual presets the user has added (offered after the built-in effects) */
  customVisuals: VisualModule[];
  /** set by the screenshot run (App's SHOTS): the view to show, and full screen */
  shotView?: ViewKind;
  shotFull?: boolean;
};

/** a channel's waveform: 40 points, -1..1 */
/** height of the line of effect choices under the Visual view (a 32 chip with room around it) */
const CHOICES_H = 52;

function Scope({ points, width, height, color, base }: { points?: number[]; width: number; height: number; color: string; base: string }) {
  const n = points?.length ?? 0;
  const mid = height / 2;
  const d = n > 1 ? points!.map((y, i) => `${((i / (n - 1)) * width).toFixed(1)},${(mid - y * (mid - 1)).toFixed(1)}`).join(" ") : "";
  return (
    <Svg width={width} height={height}>
      <Line x1={0} y1={mid} x2={width} y2={mid} stroke={base} strokeWidth={1} />
      {d !== "" && <Polyline points={d} fill="none" stroke={color} strokeWidth={1.5} strokeLinejoin="round" />}
    </Svg>
  );
}

/** "C-301A0F" (8 chars) -> parts */
function parseCell(c: string) {
  const note = c.slice(0, 3);
  const ins = c.slice(3, 5);
  const fx = c.slice(5, 8);
  const hasNote = /^[A-G]/.test(note);
  return { note, ins, fx, hasNote };
}

function insNumber(ins: string, protracker: boolean): number {
  if (!/^[0-9A-F]{2}$/.test(ins)) return 0;
  return protracker ? parseInt(ins, 16) : /^\d\d$/.test(ins) ? parseInt(ins, 10) : parseInt(ins, 16);
}

export function displayFormat(info: Modplay.SongInfo) {
  return info.format.replace(/\s*\(.*\)$/, "");
}

function timeText(s: number) {
  return `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
}

export default function PlayerScreen(p: Props) {
  const { theme, t } = useApp();
  const { width, height } = useWindowDimensions();
  const landscape = width > height;
  const info = p.info;

  const chans = useMemo(() => {
    const all = Array.from({ length: info.channels }, (_, i) => i);
    return p.settings.hideUnused && info.usedChannels.length > 0 ? info.usedChannels : all;
  }, [info, p.settings.hideUnused]);

  // every song opens in the view set in the settings (the Overview too, whatever the number of
  // channels: its coloured bands look different from the text views even with 4)
  const firstView: ViewKind = p.settings.firstView;
  const [view, setView] = useState<ViewKind>(firstView);
  const [full, setFull] = useState(false);
  useEffect(() => {
    if (p.shotView) setView(p.shotView);
  }, [p.shotView, info]);
  useEffect(() => {
    if (p.shotFull !== undefined) setFull(p.shotFull);
  }, [p.shotFull]);
  // the controls over the full-screen visual: shown on a tap, fading out after a few seconds
  const [controls, setControls] = useState(true);
  const ctrlFade = useRef(new Animated.Value(1)).current;
  const ctrlTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hideControls = () => {
    if (ctrlTimer.current) clearTimeout(ctrlTimer.current);
    Animated.timing(ctrlFade, { toValue: 0, duration: 400, useNativeDriver: true }).start(({ finished }) => finished && setControls(false));
  };
  const showControls = () => {
    if (ctrlTimer.current) clearTimeout(ctrlTimer.current);
    setControls(true);
    Animated.timing(ctrlFade, { toValue: 1, duration: 200, useNativeDriver: true }).start();
    ctrlTimer.current = setTimeout(hideControls, 3500);
  };
  useEffect(() => () => {
    if (ctrlTimer.current) clearTimeout(ctrlTimer.current);
  }, []);
  // a new song keeps the view

  const [status, setStatus] = useState<Modplay.Status | null>(null);
  const [rows, setRows] = useState<{ first: number; cells: string[][] }>({ first: 0, cells: [] });
  const [vu, setVuState] = useState<number[]>([]);
  // each channel's peak: the loudest of late, falling slowly (a line above its meter)
  const peaks = useRef<number[]>([]);
  const setVu = (v: number[]) => {
    const pk = peaks.current;
    v.forEach((x, ch) => (pk[ch] = Math.max(x, (pk[ch] ?? 0) - 0.025)));
    pk.length = v.length;
    setVuState(v);
  };
  // waveforms of the channels shown (detail view only)
  const [scopes, setScopes] = useState<Record<number, number[]>>({});
  const [muted, setMuted] = useState<boolean[]>([]);
  const [solo, setSolo] = useState<number | null>(null);
  const [sheet, setSheet] = useState<number | null>(null);
  const [showInfo, setShowInfo] = useState(false);
  const [patH, setPatH] = useState(400);
  // the height the Visual view has on the screen (measured), shared out by hand below
  const [visH, setVisH] = useState(0);
  // the height the pattern has when it is full screen (measured there)
  const [fullH, setFullH] = useState(600);
  const [winStart, setWinStart] = useState(0);
  // the instrument last heard on each channel (for the overview's colours and the sheet)
  const lastIns = useRef<number[]>([]);

  useEffect(() => {
    setMuted(Array.from({ length: info.channels }, () => false));
    setSolo(null);
    setWinStart(0);
    lastIns.current = [];
  }, [info]);

  // columns that fit
  const patW = width - (landscape ? 88 + 64 + 10 : 24) - 12 - 26;
  const colW = view === "detail" ? DETAIL_W : NOTES_W;
  const cols = view === "overview" ? chans.length : Math.max(1, Math.min(chans.length, Math.floor(patW / colW)));
  const start = Math.max(0, Math.min(winStart, chans.length - cols));
  const shown = view === "overview" ? chans : chans.slice(start, start + cols);
  const scopeRow = view === "detail";
  // more channels than fit: the frame on the strip shows which, and moves
  const movable = view !== "overview" && cols < chans.length;
  const fullPat = full && view !== "visual";
  const nRows = Math.max(5, Math.floor(((fullPat ? fullH : patH) - 28 - (scopeRow ? 34 : 0)) / (view === "overview" ? 12 : LINE)));
  const shownRef = useRef(shown);
  shownRef.current = shown;

  // follow the song while the app is in front
  useEffect(() => {
    // (currentState can be "unknown" at first on iOS: only a known background state stops it)
    // (in the background the timer stops altogether, and starts again on the way back)
    let timer: ReturnType<typeof setInterval> | null = null;
    const sub = AppState.addEventListener("change", (s) => {
      const active = s !== "background" && s !== "inactive";
      if (active && !timer) timer = setInterval(step, 50);
      if (!active && timer) {
        clearInterval(timer);
        timer = null;
      }
    });
    const step = () => {
      const st = Modplay.status();
      if (!st) return;
      setStatus(st);
      if (view === "visual") {
        // (the visual view reads the song itself, every frame)
        setVu(Modplay.vu());
        return;
      }
      // the overview shows mostly what was played (it scrolls up)
      const first = view === "overview" ? st.row - nRows + 6 : st.row - (nRows >> 1);
      const from = Math.max(0, first);
      const cells = Modplay.rows(st.pattern, from, nRows - (from - first));
      // the instruments heard up to the current row
      const li = lastIns.current;
      cells.forEach((r, i) => {
        if (from + i > st.row) return;
        r.forEach((c, ch) => {
          const n = insNumber(c.slice(3, 5), info.protracker);
          if (n > 0) li[ch] = n;
        });
      });
      setRows({ first, cells: Array.from({ length: from - first }, () => [] as string[]).concat(cells) });
      setVu(Modplay.vu());
      if (view === "detail") {
        const sh = shownRef.current;
        const sc = Modplay.scopes(sh);
        const m: Record<number, number[]> = {};
        sh.forEach((ch, i) => (m[ch] = sc[i]));
        setScopes(m);
      }
    };
    if (AppState.currentState !== "background" && AppState.currentState !== "inactive") timer = setInterval(step, 50);
    return () => {
      if (timer) clearInterval(timer);
      timer = null;
      sub.remove();
    };
  }, [view, nRows, info]);

  const toggleMute = (ch: number) => {
    const m = muted.slice();
    m[ch] = !m[ch];
    Modplay.setMuted(ch, m[ch]);
    setMuted(m);
    setSolo(null);
  };
  const toggleSolo = (ch: number) => {
    const on = solo !== ch;
    const m = Array.from({ length: info.channels }, (_, i) => (on ? i !== ch : false));
    m.forEach((x, i) => Modplay.setMuted(i, x));
    setMuted(m);
    setSolo(on ? ch : null);
  };

  // the strip: drag to move the frame
  const stripW = useRef(1);
  const pan = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dx) > 6,
        onPanResponderMove: (e) => {
          const x = e.nativeEvent.locationX;
          const c = Math.round((x / stripW.current) * chans.length - cols / 2);
          setWinStart(Math.max(0, Math.min(chans.length - cols, c)));
        },
      }),
    [chans.length, cols],
  );

  // the pattern: drag it sideways to move through the channels (stops on a column)
  const dragFrom = useRef(0);
  const startRef = useRef(start);
  startRef.current = start;
  const patPan = useMemo(
    () =>
      PanResponder.create({
        // take over from a column's tap once the finger clearly moves sideways
        onMoveShouldSetPanResponderCapture: (_, g) => movable && Math.abs(g.dx) > 8 && Math.abs(g.dx) > Math.abs(g.dy),
        onPanResponderGrant: () => (dragFrom.current = startRef.current),
        onPanResponderMove: (_, g) => {
          const c = Math.round(dragFrom.current - g.dx / colW);
          setWinStart(Math.max(0, Math.min(chans.length - cols, c)));
        },
        onPanResponderTerminationRequest: () => false,
      }),
    [movable, colW, chans.length, cols],
  );

  const insColor = (n: number) => (n > 0 ? INSTRUMENT_COLORS[(n - 1) % INSTRUMENT_COLORS.length] : theme.faint);

  // ---------- pieces ----------

  const header = (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 16, paddingTop: landscape ? 4 : 10, paddingBottom: 6 }}>
      <IconButton name="back" label={t("back")} onPress={p.onBack} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text numberOfLines={1} style={{ color: theme.text, fontSize: 17, fontWeight: "700" }}>
          {info.title.trim() || p.song.file}
        </Text>
        <Text numberOfLines={1} style={{ color: theme.dim, fontSize: 12 }}>
          {[p.song.credit?.artist ?? p.song.file, displayFormat(info), `${info.channels} ch`].join(" · ")}
        </Text>
      </View>
      <IconButton name="info" label={t("songInfo")} onPress={() => setShowInfo(true)} />
    </View>
  );

  const strip = (
    <View style={{ paddingHorizontal: landscape ? 0 : 16, paddingBottom: 8, gap: 4 }}>
      <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
        <Text style={{ color: theme.dim, fontSize: 11, fontFamily: MONO }}>CH {chans[0] + 1}</Text>
        <Text style={{ color: theme.dim, fontSize: 11, fontFamily: MONO }}>
          {view === "overview" || !movable ? `${chans.length} / ${info.channels}` : `${t("showing")} ${shown[0] + 1}–${shown[shown.length - 1] + 1} · ${chans.length} / ${info.channels}`}
        </Text>
        <Text style={{ color: theme.dim, fontSize: 11, fontFamily: MONO }}>CH {chans[chans.length - 1] + 1}</Text>
      </View>
      <View
        {...pan.panHandlers}
        onLayout={(e: LayoutChangeEvent) => (stripW.current = e.nativeEvent.layout.width)}
        style={{ flexDirection: "row", gap: 2, padding: 4, height: 40, borderRadius: theme.radius ? 8 : 0, backgroundColor: theme.panel, ...frame(theme, "recessed") }}
      >
        {chans.map((ch, i) => {
          const inWin = view === "overview" || (i >= start && i < start + cols);
          return (
            <Pressable key={ch} accessibilityLabel={`${t("channel")} ${ch + 1}`} onPress={() => setSheet(ch)} style={{ flex: 1, justifyContent: "flex-end" }}>
              {muted[ch] ? (
                <View style={{ height: 3 + (vu[ch] ?? 0) * 26, borderRadius: 1, backgroundColor: theme.faint }} />
              ) : (
                <View style={{ flex: 1, justifyContent: "flex-end", opacity: inWin ? 1 : 0.55 }}>
                  {(peaks.current[ch] ?? 0) > (vu[ch] ?? 0) + 0.04 && (
                    <View style={{ position: "absolute", left: 0, right: 0, bottom: 2 + peaks.current[ch] * 26, height: 2, backgroundColor: meterColor(inWin ? theme.acc : theme.dim, peaks.current[ch]) }} />
                  )}
                  <View style={{ height: 3 + (vu[ch] ?? 0) * 26, borderRadius: 1, overflow: "hidden", justifyContent: "flex-end" }}>
                    <MeterFill color={inWin ? theme.acc : theme.dim} />
                  </View>
                </View>
              )}
            </Pressable>
          );
        })}
        {movable && (
          // the frame: which channels the pattern shows (drag the pattern, or the frame, to move it)
          <View
            pointerEvents="none"
            style={{
              position: "absolute",
              top: 0,
              bottom: 0,
              left: `${(start / chans.length) * 100}%`,
              width: `${(cols / chans.length) * 100}%`,
              borderWidth: 2,
              borderColor: theme.acc,
              borderRadius: theme.radius ? 8 : 0,
              backgroundColor: theme.acc + "22",
            }}
          />
        )}
        <BevelEdge theme={theme} kind="recessed" />
      </View>
    </View>
  );

  const chips = (
    <View style={{ flexDirection: "row", gap: 6, paddingHorizontal: landscape ? 0 : 16, paddingBottom: 8 }}>
      <Chip label={t("detail")} on={view === "detail"} onPress={() => setView("detail")} />
      <Chip label={t("notes")} on={view === "notes"} onPress={() => setView("notes")} />
      <Chip label={t("overview")} on={view === "overview"} onPress={() => setView("overview")} />
      <Chip label={t("visual")} on={view === "visual"} onPress={() => setView("visual")} />
    </View>
  );

  const rowNum = (r: number) => (
    <Text style={{ width: 26, color: r % 16 === 0 ? theme.note : theme.faint, fontFamily: MONO, fontSize: 11 }}>{String(r).padStart(2, "0")}</Text>
  );

  const textView = (
    <View>
      {scopeRow && (
        <View style={{ flexDirection: "row", paddingHorizontal: 6, paddingBottom: 4 }}>
          <View style={{ width: 26 }} />
          {shown.map((ch) => (
            <View key={ch} style={{ width: colW, opacity: muted[ch] ? 0.35 : 1 }}>
              <Scope points={scopes[ch]} width={colW - 10} height={30} color={theme.acc} base={theme.faint} />
            </View>
          ))}
        </View>
      )}
      <View style={{ flexDirection: "row", paddingHorizontal: 6, paddingBottom: 4 }}>
        <Text style={{ width: 26 }} />
        {shown.map((ch) => (
          <Pressable key={ch} onPress={() => (full ? showControls() : setSheet(ch))} style={{ width: colW }}>
            <Text style={{ color: muted[ch] ? theme.faint : theme.dim, fontSize: 10, fontFamily: MONO, textAlign: view === "detail" ? "left" : "center" }}>
              {view === "detail" ? `CH${ch + 1}` : ch + 1}
            </Text>
          </Pressable>
        ))}
      </View>
      {rows.cells.map((cells, i) => {
        const r = rows.first + i;
        const now = status && r === status.row;
        const bg = now ? theme.rowNow : r >= 0 && r % 4 === 0 ? theme.rowBeat : "transparent";
        return (
          <View key={r} style={{ flexDirection: "row", height: LINE, alignItems: "center", paddingHorizontal: 6, backgroundColor: bg }}>
            {cells.length > 0 ? rowNum(r) : <Text style={{ width: 26 }} />}
            {cells.length > 0 &&
              shown.map((ch) => {
                const c = parseCell(cells[ch] ?? "        ");
                const dim = muted[ch] ? 0.35 : 1;
                if (view === "notes")
                  return (
                    <Text key={ch} style={{ width: colW, textAlign: "center", fontFamily: MONO, fontSize: 11, opacity: dim, color: c.hasNote ? (now ? theme.text : theme.note) : theme.faint }}>
                      {c.hasNote || /[=^~]/.test(c.note[0]) ? c.note : "·"}
                    </Text>
                  );
                return (
                  <Text key={ch} style={{ width: colW, fontFamily: MONO, fontSize: 12, opacity: dim }}>
                    <Text style={{ color: c.hasNote ? (now ? theme.text : theme.note) : theme.faint }}>{c.note}</Text>
                    <Text style={{ color: /[0-9A-F]/.test(c.ins) && c.ins !== "00" ? theme.acc : theme.faint }}>{" " + c.ins}</Text>
                    <Text style={{ color: /^[.0]+$/.test(c.fx) ? theme.faint : theme.dim }}>{" " + c.fx}</Text>
                  </Text>
                );
              })}
          </View>
        );
      })}
    </View>
  );

  const overview = (
    <View style={{ paddingHorizontal: 4 }}>
      {rows.cells.map((cells, i) => {
        const r = rows.first + i;
        const now = status && r === status.row;
        const future = status ? r > status.row : false;
        return (
          <View key={r} style={{ flexDirection: "row", gap: 2, height: 12, alignItems: "center", backgroundColor: now ? theme.rowNow : "transparent" }}>
            {chans.map((ch) => {
              const c = cells.length ? parseCell(cells[ch] ?? "") : null;
              const n = c ? insNumber(c.ins, info.protracker) || lastIns.current[ch] || 0 : 0;
              const on = !!c?.hasNote;
              return (
                <View
                  key={ch}
                  style={{ flex: 1, height: on ? 9 : 2, borderRadius: 2, backgroundColor: on ? insColor(n) : "transparent", opacity: (muted[ch] ? 0.25 : 1) * (future ? 0.3 : 1) }}
                />
              );
            })}
          </View>
        );
      })}
    </View>
  );

  // the Visual view: the effect, with its choices along the bottom; a tap opens it full screen
  const visualModule = visualById(p.settings.visual, p.customVisuals);
  const lang = resolveLang(p.settings.lang);
  const visualChoices = (
    // one line that scrolls sideways (more effects to come). The sideways ScrollView was laid
    // out with almost no height (on iOS and Android, even with a height of its own), so the chips
    // spilled over the position line under it; a plain View of fixed height (the chip's 32 and the
    // padding) now holds the line and the ScrollView only fills it
    <View style={{ height: CHOICES_H, minHeight: CHOICES_H, flexShrink: 0, alignSelf: "stretch" }}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, paddingHorizontal: 8, alignItems: "center" }} style={{ flex: 1 }}>
        {allVisuals(p.customVisuals).map((v) => (
          <Chip key={v.id} label={v.name[lang]} on={v.id === visualModule.id} onPress={() => p.onVisual(v.id)} />
        ))}
      </ScrollView>
    </View>
  );
  // (the effect's choices sit under the canvas, not over it, and on Android the canvas is not
  // clipped to rounded corners: a clipped Skia canvas came out black on the Android emulator)
  // The space is measured and shared out by hand (the effect gets all of it but the line of
  // choices), and the box has a key of its own: left to flex, the choices spilled over the
  // position line, more so after the Detail view (whose box React reused, padding and all).
  const visualBox = (
    <View
      key="visual-box"
      onLayout={(e: LayoutChangeEvent) => setVisH(e.nativeEvent.layout.height)}
      style={{ flex: 1, minHeight: 0, marginHorizontal: landscape ? 0 : 12 }}
    >
      <View style={{ height: Math.max(0, visH - CHOICES_H), backgroundColor: "#000", ...(Platform.OS === "ios" ? { borderRadius: theme.radius, overflow: "hidden" as const } : {}) }}>
        <Pressable style={{ flex: 1 }} onPress={() => setFull(true)} accessibilityLabel={t("visual")}>
          {/* (not drawn behind the full-screen one) */}
          {!full && <VisualView module={visualModule} info={info} channels={chans} />}
        </Pressable>
      </View>
      {visualChoices}
    </View>
  );
  // the controls over a full-screen view: play / pause, next, the title, and a way back; under
  // them a line of choices (the effects, or the views)
  const fullControls = (choices: ReactNode, back: ReactNode) =>
    controls && (
      <Animated.View
        // touching the controls keeps them up a while longer
        onTouchStart={showControls}
        style={{ opacity: ctrlFade, position: "absolute", left: 0, right: 0, bottom: 0, paddingBottom: landscape ? 8 : 30, paddingHorizontal: landscape ? 36 : 8, backgroundColor: "rgba(0,0,0,0.45)" }}
      >
        <OverPicture>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 8, paddingTop: 8 }}>
            {p.paused ? <IconButton name="play" label={t("play")} onPress={p.onPlay} size={44} primary /> : <IconButton name="pause" label={t("pause")} onPress={p.onPause} size={44} primary />}
            <IconButton name="next" label={t("next")} onPress={p.onNext} size={40} />
            <Text numberOfLines={1} style={{ flex: 1, color: "#fff", fontSize: 14, fontWeight: "700" }}>{info.title.trim() || p.song.file}</Text>
            {back}
          </View>
          {choices}
        </OverPicture>
      </Animated.View>
    );
  const closeChip = <Chip label={t("close")} on={false} onPress={() => setFull(false)} />;
  // full screen: the effect alone; a tap shows / hides the controls over it
  const fullVisual = (
    <View style={{ flex: 1, backgroundColor: "#000" }}>
      <Pressable style={{ flex: 1 }} onPress={() => (controls ? hideControls() : showControls())}>
        <VisualView module={visualModule} info={info} channels={chans} />
      </Pressable>
      {/* (on its side the Visual view is always full screen: its way back is the Detail view) */}
      {fullControls(visualChoices, landscape && !full ? <Chip label={t("detail")} on={false} onPress={() => setView("detail")} /> : closeChip)}
    </View>
  );
  // full screen: the pattern (Detail, Notes or Overview) alone, the same way; a sideways drag
  // still moves the channels, and the views can be switched from the controls
  const viewChoices = (
    <View style={{ flexDirection: "row", gap: 6, padding: 8 }}>
      <Chip label={t("detail")} on={view === "detail"} onPress={() => setView("detail")} />
      <Chip label={t("notes")} on={view === "notes"} onPress={() => setView("notes")} />
      <Chip label={t("overview")} on={view === "overview"} onPress={() => setView("overview")} />
      <Chip label={t("visual")} on={false} onPress={() => setView("visual")} />
    </View>
  );
  const fullTop = landscape ? 8 : 54;
  const fullPattern = (
    <View
      {...patPan.panHandlers}
      onLayout={(e: LayoutChangeEvent) => setFullH(e.nativeEvent.layout.height - fullTop)}
      style={{ flex: 1, backgroundColor: theme.patBg, paddingTop: fullTop, paddingHorizontal: landscape ? 36 : 6 }}
    >
      <Pressable style={{ flex: 1 }} onPress={() => (controls ? hideControls() : showControls())}>
        {view === "overview" ? overview : textView}
      </Pressable>
      {fullControls(viewChoices, closeChip)}
    </View>
  );
  // full screen opens with the controls up, then they fade
  const fullOn = full || (view === "visual" && landscape);
  useEffect(() => {
    if (fullOn) showControls();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fullOn]);

  const patternBox = view === "visual" ? visualBox : (
    <View
      key="pattern-box"
      {...patPan.panHandlers}
      onLayout={(e) => setPatH(e.nativeEvent.layout.height)}
      style={{ flex: 1, minHeight: 0, marginHorizontal: landscape ? 0 : 12, borderRadius: theme.radius, backgroundColor: theme.patBg, ...frame(theme, "recessed"), paddingVertical: 6, overflow: "hidden" }}
    >
      {/* a tap opens it full screen (a tap on a channel's name opens the channel instead) */}
      <Pressable style={{ flex: 1 }} onPress={() => setFull(true)} accessibilityLabel={t("fullScreen")}>
        {!full && (view === "overview" ? overview : textView)}
      </Pressable>
      <BevelEdge theme={theme} kind="recessed" />
    </View>
  );

  const repeatOn = p.settings.endAction === "repeat";
  // the position bar: touch or drag it to pick a song position (an order); it jumps there
  // when the finger leaves
  const [seek, setSeek] = useState<number | null>(null);
  const barW = useRef(1);
  const seekX = useRef(0);
  const orderAt = (x: number) => Math.max(0, Math.min(info.orders.length - 1, Math.floor((x / barW.current) * info.orders.length)));
  const onSeekRef = useRef(p.onSeek);
  onSeekRef.current = p.onSeek;
  const seekPan = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onPanResponderGrant: (e) => {
          seekX.current = e.nativeEvent.locationX;
          setSeek(orderAt(seekX.current));
        },
        onPanResponderMove: (_, g) => setSeek(orderAt(seekX.current + g.dx)),
        onPanResponderRelease: (_, g) => {
          onSeekRef.current(orderAt(seekX.current + g.dx));
          setSeek(null);
        },
        onPanResponderTerminate: () => setSeek(null),
        onPanResponderTerminationRequest: () => false,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [info],
  );
  const barFrac =
    seek !== null
      ? (seek + 0.5) / Math.max(1, info.orders.length)
      : ((status?.order ?? 0) + (status ? status.row / Math.max(1, status.rows) : 0)) / Math.max(1, info.orders.length);
  const transport = (
    <View style={{ paddingHorizontal: 16, paddingTop: 10, paddingBottom: landscape ? 8 : 26, gap: 10 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <Text style={{ color: theme.dim, fontSize: 11, fontFamily: MONO }}>
          {seek !== null
            ? `ORDER ${String(seek).padStart(2, "0")}/${String(info.orders.length).padStart(2, "0")} → `
            : `ORDER ${String(status?.order ?? 0).padStart(2, "0")}/${String(info.orders.length).padStart(2, "0")} · ROW ${String(status?.row ?? 0).padStart(2, "0")}`}
        </Text>
        <View
          {...seekPan.panHandlers}
          onLayout={(e: LayoutChangeEvent) => (barW.current = e.nativeEvent.layout.width)}
          style={{ flex: 1, height: 28, justifyContent: "center" }}
        >
          <View pointerEvents="none" style={{ height: 4, borderRadius: 2, backgroundColor: theme.faint }}>
            <View style={{ width: `${barFrac * 100}%`, height: 4, borderRadius: 2, backgroundColor: theme.acc }} />
          </View>
          {seek !== null && (
            <View pointerEvents="none" style={{ position: "absolute", left: `${barFrac * 100}%`, marginLeft: -8, width: 16, height: 16, borderRadius: 8, backgroundColor: theme.acc }} />
          )}
        </View>
        <Text style={{ color: theme.dim, fontSize: 11, fontFamily: MONO }}>{timeText(status?.seconds ?? 0)}</Text>
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
        <Pressable accessibilityRole="button" accessibilityLabel={t("repeat")} accessibilityState={{ selected: repeatOn }} onPress={p.onToggleRepeat} style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}>
          <Icon name="repeat" size={26} color={repeatOn ? theme.acc : theme.dim} />
        </Pressable>
        <IconButton name="prev" label={t("previous")} onPress={p.onPrev} size={52} />
        {p.paused ? <IconButton name="play" label={t("play")} onPress={p.onPlay} size={68} primary /> : <IconButton name="pause" label={t("pause")} onPress={p.onPause} size={68} primary />}
        <IconButton name="next" label={t("next")} onPress={p.onNext} size={52} />
        <Pressable accessibilityRole="button" accessibilityLabel={t("shuffle")} accessibilityState={{ selected: p.settings.shuffle }} onPress={p.onToggleShuffle} style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}>
          <Icon name="shuffle" size={26} color={p.settings.shuffle ? theme.acc : theme.dim} />
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel={t("exportM4a")} onPress={p.onExport} style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}>
          <Icon name="share" size={26} color={theme.text} />
        </Pressable>
      </View>
    </View>
  );

  const sideTransport = (
    <View style={{ width: 64, alignItems: "center", justifyContent: "center", gap: 12 }}>
      <IconButton name="prev" label={t("previous")} onPress={p.onPrev} />
      {p.paused ? <IconButton name="play" label={t("play")} onPress={p.onPlay} size={52} primary /> : <IconButton name="pause" label={t("pause")} onPress={p.onPause} size={52} primary />}
      <IconButton name="next" label={t("next")} onPress={p.onNext} />
      <IconButton name="share" label={t("exportM4a")} onPress={p.onExport} size={36} />
    </View>
  );

  const sheetView = sheet !== null && (
    <Modal transparent animationType="slide" visible onRequestClose={() => setSheet(null)}>
      <Pressable style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.45)" }} onPress={() => setSheet(null)} accessibilityLabel={t("close")} />
      <View style={{ backgroundColor: theme.panel, borderTopLeftRadius: theme.radius * 1.6, borderTopRightRadius: theme.radius * 1.6, ...frame(theme), padding: 20, paddingBottom: 36, gap: 14 }}>
        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "baseline" }}>
          <Text style={{ color: theme.text, fontSize: 20, fontWeight: "700" }}>
            {t("channel")} {sheet + 1}
          </Text>
          <Text numberOfLines={1} style={{ color: theme.dim, fontSize: 12, fontFamily: MONO, flexShrink: 1, marginLeft: 12 }}>
            {lastIns.current[sheet] ? `${t("nowPlaying")}: ${info.samples[lastIns.current[sheet] - 1] ?? ""}` : ""}
          </Text>
        </View>
        <View style={{ flexDirection: "row", gap: 8 }}>
          {[
            { label: t("mute"), on: !!muted[sheet] && solo === null, act: () => toggleMute(sheet) },
            { label: t("solo"), on: solo === sheet, act: () => toggleSolo(sheet) },
            {
              label: t("showHere"),
              on: false,
              act: () => {
                const i = chans.indexOf(sheet);
                if (view === "overview") setView("notes");
                setWinStart(Math.max(0, i - 1));
                setSheet(null);
              },
            },
          ].map((b) => (
            <Pressable
              key={b.label}
              accessibilityRole="button"
              accessibilityState={{ selected: b.on }}
              onPress={b.act}
              style={({ pressed }) => ({
                flex: 1,
                height: 48,
                borderRadius: theme.radius,
                ...(theme.bevel ? frame(theme) : { borderWidth: 1, borderColor: b.on ? theme.acc : theme.faint }),
                backgroundColor: b.on ? theme.chipOn : theme.bevel ? (pressed ? theme.panel2 : theme.panel) : "transparent",
                alignItems: "center",
                justifyContent: "center",
              })}
            >
              {({ pressed }) => (
                <>
                  <Text style={[{ color: theme.text, fontSize: 14 }, theme.bevel && (pressed || b.on) ? { transform: [{ translateX: AP }, { translateY: AP }] } : null]}>{b.label}</Text>
                  <BevelEdge theme={theme} kind={pressed || b.on ? "recessed" : "raised"} outer={theme.panel} />
                </>
              )}
            </Pressable>
          ))}
        </View>
        <BevelEdge theme={theme} square />
      </View>
    </Modal>
  );

  const infoView = showInfo && (
    <Modal transparent animationType="slide" visible onRequestClose={() => setShowInfo(false)}>
      <Pressable style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.45)" }} onPress={() => setShowInfo(false)} accessibilityLabel={t("close")} />
      <View style={{ maxHeight: height * 0.7, backgroundColor: theme.panel, borderTopLeftRadius: theme.radius * 1.6, borderTopRightRadius: theme.radius * 1.6, ...frame(theme), padding: 20, paddingBottom: 36, gap: 10 }}>
        <Text style={{ color: theme.text, fontSize: 18, fontWeight: "700" }}>{info.title.trim() || p.song.file}</Text>
        <Text style={{ color: theme.dim, fontSize: 12 }}>
          {[p.song.file, displayFormat(info), info.timing, `${info.channels} ch`, `${Math.round(info.fileSize / 1024)} KB`].join(" · ")}
        </Text>
        {p.song.credit && (
          <Text style={{ color: theme.dim, fontSize: 12 }}>
            {p.song.credit.artist} · {p.song.credit.license}
          </Text>
        )}
        <Text style={{ color: theme.dim, fontSize: 12, marginTop: 6 }}>{t("instruments")}</Text>
        <ScrollView>
          {info.samples.map((s, i) =>
            s.trim() ? (
              <Text key={i} style={{ color: theme.text, fontFamily: MONO, fontSize: 12, lineHeight: 18 }}>
                {String(i + 1).padStart(2, "0")} {s}
              </Text>
            ) : null,
          )}
        </ScrollView>
        <BevelEdge theme={theme} square />
      </View>
    </Modal>
  );

  // on its side, the Visual view takes the whole screen, and so does a pattern opened full screen
  if (landscape && view === "visual") return fullVisual;
  if (landscape && full) return fullPattern;

  if (landscape) {
    return (
      <View style={{ flex: 1, backgroundColor: theme.bg, paddingHorizontal: 44, paddingVertical: 8, gap: 4 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
          <IconButton name="back" label={t("back")} onPress={p.onBack} size={36} />
          <Text numberOfLines={1} style={{ color: theme.text, fontSize: 15, fontWeight: "700", flexShrink: 1 }}>
            {info.title.trim() || p.song.file}
          </Text>
          <Text style={{ color: theme.dim, fontSize: 12, fontFamily: MONO }}>
            {displayFormat(info)} · {info.channels} ch · ORDER {status?.order ?? 0}/{info.orders.length} · {timeText(status?.seconds ?? 0)}
          </Text>
          <View style={{ flex: 1 }} />
          {chips}
        </View>
        {strip}
        <View style={{ flex: 1, flexDirection: "row", gap: 10 }}>
          {patternBox}
          {sideTransport}
        </View>
        {sheetView}
        {infoView}
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg, paddingTop: 44 }}>
      {header}
      {strip}
      {chips}
      {patternBox}
      {transport}
      {sheetView}
      {infoView}
      <Modal visible={full} animationType="fade" supportedOrientations={["portrait", "landscape"]} statusBarTranslucent onRequestClose={() => setFull(false)}>
        {full && (view === "visual" ? fullVisual : fullPattern)}
      </Modal>
    </View>
  );
}

// The meters: the theme's colour at the bottom, warming towards red near the top (the colour at a
// height is the same for every channel, so a loud channel's meter reaches into the red).
const METER_H = 29;
const METER_HOT = "#FF5A3C";
// (where the warming starts, from the bottom: 0..1)
const METER_WARM = 0.35;

/** one meter's full-height fill, cut to the level by its box (drawn once per colour) */
const MeterFill = memo(function MeterFill({ color }: { color: string }) {
  return (
    <Svg width="100%" height={METER_H} style={{ position: "absolute", left: 0, right: 0, bottom: 0 }}>
      <Defs>
        <LinearGradient id="m" x1="0" y1="1" x2="0" y2="0">
          <Stop offset="0" stopColor={color} />
          <Stop offset={METER_WARM} stopColor={color} />
          <Stop offset="1" stopColor={METER_HOT} />
        </LinearGradient>
      </Defs>
      <Rect x="0" y="0" width="100%" height={METER_H} fill="url(#m)" />
    </Svg>
  );
});

/** the meter's colour at a level (0..1), for its peak line */
function meterColor(color: string, level: number): string {
  const t = Math.min(1, Math.max(0, ((3 + level * 26) / METER_H - METER_WARM) / (1 - METER_WARM)));
  const rgb = (c: string) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
  const a = rgb(color.length === 7 ? color : "#888888"), b = rgb(METER_HOT);
  return "#" + a.map((x, i) => Math.round(x + (b[i] - x) * t).toString(16).padStart(2, "0")).join("");
}
