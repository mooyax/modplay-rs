// Vector bobs: glowing balls that turn and change shape with the song: a new shape at each
// new song position (order), balls bursting outward on their channel's notes, the turning
// faster when the song is loud.
import { Skia, TileMode, type SkImage } from "@shopify/react-native-skia";
import { insColor, type VisualModule } from "../../../src/visuals/types";

type Shape = (i: number, n: number, t: number) => [number, number, number];

const SHAPES: Shape[] = [
  (i, n) => { const u = (i / n) * 6.283, r = 1 + 0.45 * Math.cos(3 * u); return [r * Math.cos(2 * u) * 0.75, r * Math.sin(2 * u) * 0.75, 0.45 * Math.sin(3 * u)]; }, // knot
  (i, n) => { const y = 1 - (2 * (i + 0.5)) / n, r = Math.sqrt(1 - y * y), a = i * 2.39996; return [Math.cos(a) * r, y, Math.sin(a) * r]; }, // sphere
  (i, n) => { const e = Math.ceil(Math.cbrt(n)), x = i % e, y = Math.floor(i / e) % e, z = Math.floor(i / e / e); return [(x / (e - 1)) * 1.6 - 0.8, (y / (e - 1)) * 1.6 - 0.8, (z / (e - 1)) * 1.6 - 0.8]; }, // cube
  (i, n) => { const u = i / n, a = u * 6.283 * 4, s = i % 2 ? 1 : -1; return [Math.cos(a) * 0.55 * s, u * 2 - 1, Math.sin(a) * 0.55 * s]; }, // double helix
  (i, n) => { const u = (i / n) * 6.283, r = 0.35 + 0.65 * Math.abs(Math.cos(2.5 * u)); return [Math.cos(u) * r, Math.sin(u) * r, Math.sin(5 * u) * 0.25]; }, // flower
  (i, n, t) => { const e = Math.ceil(Math.sqrt(n)), x = ((i % e) / (e - 1)) * 2 - 1, z = (Math.floor(i / e) / (e - 1)) * 2 - 1; return [x, Math.sin(x * 3 + t * 4) * Math.cos(z * 3) * 0.4, z]; }, // wave grid
];

const N = 96;

export const bobs: VisualModule = {
  id: "bobs",
  name: { ja: "ベクターボブ", en: "Vector bobs" },
  create({ w, h }) {
    const sprites: Record<string, SkImage | null> = {};
    const sprite = (col: string) => {
      if (col in sprites) return sprites[col];
      const s = Skia.Surface.Make(64, 64);
      if (!s) return (sprites[col] = null);
      const p = Skia.Paint();
      p.setShader(Skia.Shader.MakeRadialGradient({ x: 26, y: 26 }, 32, [Skia.Color("#ffffff"), Skia.Color(col), Skia.Color("rgba(0,0,0,0)")], [0, 0.3, 1], TileMode.Clamp));
      s.getCanvas().drawRect(Skia.XYWHRect(0, 0, 64, 64), p);
      s.flush();
      return (sprites[col] = s.makeImageSnapshot());
    };
    const fade = Skia.Paint();
    fade.setColor(Skia.Color("#000000"));
    fade.setAlphaf(0.28);
    const ball = Skia.Paint();
    let from = 0, to = 0, m = 1, lastOrder = -1, rx = 0, ry = 0;
    const burst: number[] = [];
    const src = Skia.XYWHRect(0, 0, 64, 64);
    return {
      draw(c, f) {
        c.drawRect(Skia.XYWHRect(0, 0, w, h), fade);
        if (f.order !== lastOrder) {
          lastOrder = f.order;
          from = to;
          to = (to + 1 + Math.floor(Math.random() * (SHAPES.length - 1))) % SHAPES.length;
          m = 0;
        }
        m = Math.min(1, m + 0.012 + f.energy * 0.03);
        const ease = m * m * (3 - 2 * m);
        f.notes.forEach((n) => (burst[n.ch] = 1));
        f.channels.forEach((ch) => (burst[ch] = (burst[ch] ?? 0) * 0.86));
        const lowNote = f.notes.some((n) => n.pitch < 40);
        rx += 0.006 + f.energy * 0.05;
        ry += 0.004 + f.energy * 0.03 + (lowNote ? 0.04 : 0);
        const R = Math.min(w, h) * (0.4 + f.energy * 0.15);
        const A = SHAPES[from], B = SHAPES[to], chs = f.channels.length ? f.channels : [0];
        const pts: { x: number; y: number; z: number; ch: number }[] = [];
        for (let i = 0; i < N; i++) {
          const pa = A(i, N, f.time), pb = B(i, N, f.time), ch = chs[i % chs.length];
          const out = 1 + (burst[ch] ?? 0) * 0.45;
          let x = (pa[0] + (pb[0] - pa[0]) * ease) * out, y = (pa[1] + (pb[1] - pa[1]) * ease) * out, z = (pa[2] + (pb[2] - pa[2]) * ease) * out;
          [x, z] = [x * Math.cos(rx) - z * Math.sin(rx), x * Math.sin(rx) + z * Math.cos(rx)];
          [y, z] = [y * Math.cos(ry) - z * Math.sin(ry), y * Math.sin(ry) + z * Math.cos(ry)];
          pts.push({ x, y, z, ch });
        }
        pts.sort((p1, p2) => p1.z - p2.z);
        const unit = Math.min(w, h) / 400;
        for (const p of pts) {
          const img = sprite(insColor(f.instrument[p.ch] ?? 0));
          if (!img) continue;
          const k = 1.6 / (2.4 - p.z), size = (10 + (f.vu[p.ch] ?? 0) * 26 + (burst[p.ch] ?? 0) * 18) * k * unit;
          ball.setAlphaf(Math.min(1, 0.5 + k * 0.35));
          c.drawImageRect(img, src, Skia.XYWHRect(w / 2 + p.x * R * k - size / 2, h / 2 + p.y * R * k - size / 2, size, size), ball);
        }
      },
    };
  },
};
