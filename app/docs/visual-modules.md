# Featherplay visual modules

English | [日本語](visual-modules.ja.md)

> **Note (December 2026):** the built-in effects are now [visual presets](visual-presets.md) — JSON files the app reads, which users can also import, export and share. A new effect is best written as a preset. A visual module (code) is still how a new kind of *layer* is made for presets: the layers in `preset/preset.ts` follow the same rules as below.

The player's **Visual** view shows an effect that moves with the song: copper bars, MilkDrop style, vector bobs and pattern rain. Each effect is a *visual module*: a small TypeScript object that only draws. The app reads the song from the player every frame and hands the module what it needs.

The code is in [`app/src/visuals/`](../src/visuals/):

| File | What it is |
|---|---|
| `types.ts` | The module interface (`VisualModule`, `VisualFrame`) and the instrument colours |
| `index.ts` | The list of modules, in the order the app offers them |
| `VisualView.tsx` | The host: reads the player, builds each frame, records the drawing |
| `copper.ts`, `milk.ts`, `bobs.ts`, `rain.ts` | The built-in effects |

## The interface

```ts
type VisualModule = {
  id: string;                       // unique, stored in the settings ("copper")
  name: { ja: string; en: string }; // shown on the effect's chip
  create(size: VisualSize): VisualState;
};

type VisualSize = { w: number; h: number; scale: number };

type VisualState = {
  draw(canvas: SkCanvas, f: VisualFrame): void;
};
```

- `create` is called for a new song and whenever the view changes size (portrait box, landscape, full screen). Make everything the effect keeps between frames here: paints, particles, offscreen surfaces. Nothing is shared between two `create` calls.
- `draw` is called about 60 times a second. `canvas` is a Skia canvas ([React Native Skia](https://shopify.github.io/react-native-skia/)) of `w` × `h` **points**. `scale` is the screen's pixel ratio, for effects that draw into their own pixel surfaces (MilkDrop style and pattern rain do).
- Start each frame by painting the whole canvas (for example `canvas.drawColor(Skia.Color("#000000"))`): nothing from the last frame is kept for you.

## What a frame holds

```ts
type VisualFrame = {
  time: number;        // seconds since the view started
  notes: Note[];       // the notes that started since the last frame
  vu: number[];        // each channel's level, 0..1 (index = channel)
  scopes: number[][];  // each channel's waveform, 40 points -1..1 (may be missing)
  instrument: number[];// the instrument heard last on each channel
  rows: string[][];    // the pattern rows reached since the last frame
  energy: number;      // the whole song's level, smoothed, 0..1
  channels: number[];  // the channels that sound in this song, in order
  order: number;       // position in the song (order list)
  row: number;         // row in the pattern
  title: string;
};

type Note = { ch: number; ins: number; pitch: number };
```

- **Channels.** `vu`, `scopes` and `instrument` are indexed by channel number. Loop over `f.channels` rather than over the arrays: songs have 4 to 64 channels, and unused ones are left out.
- **Notes.** `pitch` is a semitone number: C-0 is 0, C-4 is 48, and so on. `ins` is the instrument (0 when the cell has none). A note arrives once, on the frame its row is reached; use it to start something (a flash, a particle, a new shape).
- **Rows.** Each row is one 8-character text per channel: note, instrument, effect, for example `"C-301A0F"` (note `C-3`, instrument `01`, effect `A0F`). Empty fields are `.`. Pattern rain draws these.
- **Energy** is good for global motion (zoom, speed, brightness); `vu` for per-channel motion.
- **Colours.** `insColor(ins)` from `types.ts` gives the instrument's colour, the same as in the overview, so an instrument looks the same everywhere.

## A minimal module

```ts
// app/src/visuals/pulse.ts — one circle per channel, size from its level, a ring on each note
import { Skia, PaintStyle } from "@shopify/react-native-skia";
import { insColor, type VisualModule } from "./types";

export const pulse: VisualModule = {
  id: "pulse",
  name: { ja: "パルス", en: "Pulse" },
  create({ w, h }) {
    const fill = Skia.Paint();
    const ring = Skia.Paint();
    ring.setStyle(PaintStyle.Stroke);
    ring.setStrokeWidth(2);
    const hit: number[] = [];
    return {
      draw(c, f) {
        c.drawColor(Skia.Color("#000000"));
        f.notes.forEach((n) => (hit[n.ch] = 1));
        const n = Math.max(1, f.channels.length);
        f.channels.forEach((ch, i) => {
          const x = ((i + 0.5) / n) * w;
          const r = 6 + (f.vu[ch] ?? 0) * Math.min(w / n, h) * 0.4;
          const col = Skia.Color(insColor(f.instrument[ch] ?? 0));
          fill.setColor(col);
          c.drawCircle(x, h / 2, r, fill);
          const k = (hit[ch] = (hit[ch] ?? 0) * 0.92);
          if (k > 0.05) {
            ring.setColor(col);
            ring.setAlphaf(k);
            c.drawCircle(x, h / 2, r + (1 - k) * 40, ring);
          }
        });
      },
    };
  },
};
```

Then add it to the list in `index.ts`:

```ts
import { pulse } from "./pulse";
export const VISUALS: VisualModule[] = [copper, milk, bobs, rain, pulse];
```

## Rules for a module

- **Draw only.** No network, no files, no timers, no React state. Everything comes in through the frame.
- **Keep a frame cheap.** It runs on the JavaScript thread at 60 fps, beside the UI. Make paints and shaders in `create`, not in `draw`; avoid making new arrays or objects per frame where you can.
- **Work at any size.** The same module draws in a small portrait box and full screen on a tablet; use `w` and `h`, never fixed sizes.
- **Be kind to eyes.** No full-screen white flashes faster than a few times a second.
- **Use the song.** An effect should look different for a different song: tie motion to `notes`, `vu` and `energy`, not only to `time`.

## Sending a module

Modules are part of the app: a new one reaches users with the next app update (an over-the-air update when it is only TypeScript). To propose one, open a pull request on [mooyax/modplay-rs](https://github.com/mooyax/modplay-rs) that adds the file and the line in `index.ts`, with a short screen recording. Effects must be your own work, and they are released under the repository's license.

You can try an effect in the browser first: [`app/viz/`](../viz/) has a page that plays the included songs with prototype effects, fed by the same player engine (WebAssembly).
