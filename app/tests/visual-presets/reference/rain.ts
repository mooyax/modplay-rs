// Pattern rain, Matrix style: columns of falling glyphs, a bright head and a fading green
// trail. The columns belong to the channels; their glyphs are the channel's own pattern text
// (notes, instruments, effects) mixed with katakana. A note sends fresh drops down its
// channel's columns, their heads in the instrument's colour. Drawn on a CPU surface that
// keeps the trails.
import { Skia } from "@shopify/react-native-skia";
import { HEX, KANA, pickFont } from "../../../src/visuals/glyphs";
import { insColor, type VisualModule } from "../../../src/visuals/types";

export const rain: VisualModule = {
  id: "rain",
  name: { ja: "パターンの雨", en: "Pattern rain" },
  create({ w, h, scale }) {
    const k = Math.min(scale, 2);
    const sw = Math.max(1, Math.round(w * k)), sh = Math.max(1, Math.round(h * k));
    const surface = Skia.Surface.Make(sw, sh);
    const z = Math.max(12, Math.round(Math.min(w, h) / 34)) * k;
    const { font, kana } = pickFont(z);
    const text: string[] = [];
    type Col = { ch: number; y: number; v: number; col: string; hot: number; last: number };
    let cols: Col[] = [];
    let chans: number[] = [];
    const fade = Skia.Paint();
    fade.setColor(Skia.Color("#000000"));
    fade.setAlphaf(0.09);
    const black = Skia.Paint();
    black.setColor(Skia.Color("#000000"));
    const trail = Skia.Paint();
    const head = Skia.Paint();
    const blit = Skia.Paint();
    const glyph = (ch: number) => {
      const t = text[ch] ?? "";
      if (Math.random() < 0.55 && t) return t[Math.floor(Math.random() * t.length)];
      const pool = kana ? KANA : HEX;
      return pool[Math.floor(Math.random() * pool.length)];
    };
    const setup = (channels: number[]) => {
      chans = channels.slice();
      const n = Math.max(1, Math.floor(sw / z));
      const list = channels.length ? channels : [0];
      cols = Array.from({ length: n }, (_, i) => ({ ch: list[Math.floor((i / n) * list.length)], y: Math.random() * -sh, v: 0.6 + Math.random(), col: "#22d36b", hot: 0, last: -1 }));
      surface?.getCanvas().drawColor(Skia.Color("#000000"));
    };
    return {
      draw(c, f) {
        if (!surface) return;
        if (chans.join() !== f.channels.join()) setup(f.channels);
        for (const cells of f.rows) f.channels.forEach((ch) => { const t = (cells[ch] ?? "").replace(/[-.\s]/g, ""); if (t) text[ch] = t; });
        const s = surface.getCanvas();
        s.drawRect(Skia.XYWHRect(0, 0, sw, sh), fade);
        f.notes.forEach((n) => {
          const col = insColor(n.ins || (f.instrument[n.ch] ?? 0));
          cols.forEach((cl) => { if (cl.ch === n.ch && Math.random() < 0.5) { if (cl.y > sh * 0.3 || cl.y < 0) cl.y = Math.random() * -z * 4; cl.col = col; cl.hot = 1; } });
        });
        cols.forEach((cl, i) => {
          const x = i * z;
          cl.y += (cl.v + f.energy * 3 + cl.hot * 1.5) * z * 0.18;
          const row = Math.floor(cl.y / z) * z;
          if (row !== cl.last) {
            cl.last = row;
            const hot = cl.hot > 0.3;
            s.drawRect(Skia.XYWHRect(x, row - z, z, z), black);
            trail.setColor(Skia.Color(hot ? cl.col : "#22d36b"));
            trail.setAlphaf(0.9);
            s.drawText(glyph(cl.ch), x, row - z * 0.15, trail, font);
            head.setColor(Skia.Color(hot ? "#ffffff" : "#c8ffd8"));
            s.drawText(glyph(cl.ch), x, row + z * 0.85, head, font);
          }
          cl.hot *= 0.97;
          if (cl.y > sh + z * 2) { cl.y = Math.random() * -sh * 0.5; cl.v = 0.6 + Math.random(); }
        });
        surface.flush();
        c.drawImageRect(surface.makeImageSnapshot(), Skia.XYWHRect(0, 0, sw, sh), Skia.XYWHRect(0, 0, w, h), blit);
      },
    };
  },
};
