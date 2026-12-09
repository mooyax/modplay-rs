// The host of the visual modules: reads the song from the player every frame (status, levels,
// waveforms and, on each new row, its cells: the notes that start), keeps the per-channel
// state the modules share (the instrument heard last, the overall level), and records the
// module's drawing as a picture for a Skia canvas.
import { Canvas, Picture, Skia, type SkPicture } from "@shopify/react-native-skia";
import { useEffect, useRef, useState } from "react";
import { AppState, PixelRatio, View, type LayoutChangeEvent } from "react-native";
import * as Modplay from "../../modules/modplay/src";
import { songKinds } from "./kinds";
import type { Note, VisualFrame, VisualModule, VisualState } from "./types";

const NOTE_BASE: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

function insNumber(ins: string, protracker: boolean): number {
  if (!/^[0-9A-F]{2}$/.test(ins)) return 0;
  return protracker ? parseInt(ins, 16) : /^\d\d$/.test(ins) ? parseInt(ins, 10) : parseInt(ins, 16);
}

type Props = {
  module: VisualModule;
  info: Modplay.SongInfo;
  /** the channels to draw (the ones that sound) */
  channels: number[];
};

export default function VisualView({ module, info, channels }: Props) {
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [picture, setPicture] = useState<SkPicture | null>(null);
  const chRef = useRef(channels);
  chRef.current = channels;

  useEffect(() => {
    if (!size || size.w < 2 || size.h < 2) return;
    const scale = PixelRatio.get();
    const state: VisualState = module.create({ w: size.w, h: size.h, scale });
    const instrument: number[] = [];
    const kinds = songKinds(info);
    let energy = 0, lastRow = -1, lastOrder = -1, raf = 0;
    const start = Date.now();
    let active = AppState.currentState !== "background" && AppState.currentState !== "inactive";
    // Out of view the loop stops altogether: with no screen refresh to wait for, iOS runs
    // animation frames back to back, and a loop that only skipped its drawing kept the JS
    // thread busy enough for iOS to end the app while it played in the background.
    const sub = AppState.addEventListener("change", (s) => {
      active = s !== "background" && s !== "inactive";
      if (active && !raf) raf = requestAnimationFrame(tick);
    });
    const recorder = Skia.PictureRecorder();
    const bounds = Skia.XYWHRect(0, 0, size.w, size.h);

    const tick = () => {
      if (!active) {
        raf = 0;
        return;
      }
      raf = requestAnimationFrame(tick);
      const st = Modplay.status();
      if (!st) return;
      const chans = chRef.current;
      const notes: Note[] = [];
      const rows: string[][] = [];
      if (st.row !== lastRow || st.order !== lastOrder) {
        lastRow = st.row;
        lastOrder = st.order;
        const r = Modplay.rows(st.pattern, st.row, 1)[0];
        if (r) {
          rows.push(r);
          r.forEach((cell, ch) => {
            const m = /^([A-G])([-#])(\d)/.exec(cell);
            const ins = insNumber(cell.slice(3, 5), info.protracker);
            if (ins > 0) instrument[ch] = ins;
            if (m) notes.push({ ch, ins, pitch: NOTE_BASE[m[1]] + (m[2] === "#" ? 1 : 0) + 12 * Number(m[3]) });
          });
        }
      }
      const vu = Modplay.vu();
      const sc = chans.length ? Modplay.scopes(chans) : [];
      const scopes: number[][] = [];
      chans.forEach((ch, i) => (scopes[ch] = sc[i]));
      const level = chans.reduce((a, ch) => a + (vu[ch] ?? 0), 0) / Math.max(1, chans.length);
      energy = energy * 0.85 + level * 0.15;
      const frame: VisualFrame = {
        time: (Date.now() - start) / 1000,
        notes,
        vu,
        scopes,
        instrument,
        kinds,
        rows,
        energy,
        channels: chans,
        order: st.order,
        row: st.row,
        speed: st.speed,
        bpm: st.bpm,
        title: info.title.trim(),
      };
      const canvas = recorder.beginRecording(bounds);
      state.draw(canvas, frame);
      setPicture(recorder.finishRecordingAsPicture());
    };
    raf = requestAnimationFrame(tick);
    return () => {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      active = false;
      sub.remove();
    };
  }, [module, info, size]);

  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    setSize((s) => (s && Math.abs(s.w - width) < 1 && Math.abs(s.h - height) < 1 ? s : { w: width, h: height }));
  };

  return (
    <View style={{ flex: 1, backgroundColor: "#000" }} onLayout={onLayout}>
      {size && (
        // (fills the view whatever its size is now: a fixed size could spill over what is below)
        <Canvas style={{ position: "absolute", left: 0, top: 0, right: 0, bottom: 0 }}>
          {picture && <Picture picture={picture} />}
        </Canvas>
      )}
    </View>
  );
}
