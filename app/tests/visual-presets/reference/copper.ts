// Copper bars: one bar of light per channel, swinging up and down; brightness and thickness
// from the channel's level, a flash on each of its notes, colour from its instrument.
import { Skia, TileMode } from "@shopify/react-native-skia";
import { insColor, type VisualModule } from "../../../src/visuals/types";

export const copper: VisualModule = {
  id: "copper",
  name: { ja: "コッパーバー", en: "Copper bars" },
  create({ w, h }) {
    const flash: number[] = [];
    const paint = Skia.Paint();
    const line = Skia.Paint();
    line.setColor(Skia.Color("#ffffff"));
    return {
      draw(c, f) {
        c.drawColor(Skia.Color("#000000"));
        f.notes.forEach((n) => (flash[n.ch] = 1));
        const n = Math.max(1, f.channels.length);
        const bh = Math.max(14, h / (n + 4));
        f.channels.forEach((ch, i) => {
          const v = f.vu[ch] ?? 0;
          const fl = (flash[ch] = (flash[ch] ?? 0) * 0.9);
          const y = h / 2 + Math.sin(f.time * (0.9 + i * 0.13) + i * 0.8) * (h * 0.36) - bh / 2;
          const bar = bh * (0.6 + v * 0.9 + fl * 0.6);
          const col = Skia.Color(insColor(f.instrument[ch] ?? 0));
          paint.setShader(Skia.Shader.MakeLinearGradient({ x: 0, y }, { x: 0, y: y + bar }, [Skia.Color("#000000"), col, Skia.Color("#000000")], null, TileMode.Clamp));
          paint.setAlphaf(Math.min(1, 0.25 + v * 0.75 + fl * 0.3));
          c.drawRect(Skia.XYWHRect(0, y, w, bar), paint);
          line.setAlphaf(Math.min(1, 0.5 + fl * 0.5));
          c.drawRect(Skia.XYWHRect(0, y + bar / 2 - 0.5, w, 1 + fl * 2), line);
        });
      },
    };
  },
};
