// Visual modules: the effects of the player's "Visual" view. A module only draws: the host
// (VisualView) reads the song from the player every frame (levels, waveforms, the notes that
// start) and hands it over as a VisualFrame. To add an effect, write a module and list it in
// index.ts.
import type { SkCanvas } from "@shopify/react-native-skia";

export type Note = { ch: number; ins: number; pitch: number };

export type VisualFrame = {
  /** seconds since the view started */
  time: number;
  /** notes that started since the last frame */
  notes: Note[];
  /** level of each channel, 0..1 (index = channel) */
  vu: number[];
  /** waveform of each channel, 40 points -1..1 (index = channel; may be missing) */
  scopes: number[][];
  /** the instrument heard last on each channel (for colours) */
  instrument: number[];
  /** what each instrument is (index = instrument number - 1): "drums", "bass", "lead",
   *  "pad" or "other" (see kinds.ts) */
  kinds?: string[];
  /** the cells of each new row since the last frame: one 8-character text per channel */
  rows: string[][];
  /** the song's overall level, smoothed, 0..1 */
  energy: number;
  /** the channels that sound in this song, in order */
  channels: number[];
  order: number;
  row: number;
  /** ticks per row and the song's BPM now (a row lasts speed * 2.5 / bpm seconds) */
  speed?: number;
  bpm?: number;
  title: string;
};

export type VisualSize = { w: number; h: number; scale: number };

export type VisualModule = {
  id: string;
  name: { ja: string; en: string };
  /** a fresh state for a new song or a new view size */
  create(size: VisualSize): VisualState;
};

export type VisualState = {
  /** draws one frame onto `canvas` (size.w x size.h, in points) */
  draw(canvas: SkCanvas, f: VisualFrame): void;
};

export const COLORS = ["#5FD3B5", "#F2B36B", "#8FB8FF", "#E58FB5", "#C9E27A", "#B49BFF", "#F07B6B", "#7FD4F0"];
export const insColor = (i: number) => COLORS[(Math.max(1, i) - 1) % COLORS.length];
