// MilkDrop-like: the last picture zoomed and turned a little (it melts into a tunnel), with
// each channel's waveform drawn round a ring on top. Drawn on a CPU surface at a lower
// resolution (it reads its own last frame), then scaled up.
import { PaintStyle, Skia, type SkImage } from "@shopify/react-native-skia";
import { insColor, type VisualModule } from "../../../src/visuals/types";

export const milk: VisualModule = {
  id: "milk",
  name: { ja: "MilkDrop 風", en: "MilkDrop style" },
  create({ w, h }) {
    const k = Math.min(1, 480 / Math.max(w, h)); // surface scale
    const sw = Math.max(1, Math.round(w * k)), sh = Math.max(1, Math.round(h * k));
    const surface = Skia.Surface.Make(sw, sh);
    let last: SkImage | null = null;
    let rot = 0;
    const fade = Skia.Paint();
    fade.setColor(Skia.Color("#000000"));
    fade.setAlphaf(0.06);
    const back = Skia.Paint();
    back.setAlphaf(0.93);
    const stroke = Skia.Paint();
    stroke.setStyle(PaintStyle.Stroke);
    stroke.setStrokeWidth(2 * k);
    stroke.setAntiAlias(true);
    const blit = Skia.Paint();
    return {
      draw(c, f) {
        if (!surface) return;
        const s = surface.getCanvas();
        rot += 0.004 + f.energy * 0.03 + f.notes.length * 0.004;
        const z = 1.03 + f.energy * 0.05;
        if (last) {
          s.save();
          s.translate(sw / 2, sh / 2);
          s.rotate((0.01 + f.energy * 0.03) * (180 / Math.PI), 0, 0);
          s.scale(z, z);
          s.translate(-sw / 2, -sh / 2);
          s.drawColor(Skia.Color("#000000"));
          s.drawImage(last, 0, 0, back);
          s.restore();
        } else s.drawColor(Skia.Color("#000000"));
        s.drawRect(Skia.XYWHRect(0, 0, sw, sh), fade);
        const cx = sw / 2, cy = sh / 2, R = Math.min(sw, sh) * (0.18 + f.energy * 0.12);
        const n = Math.max(1, f.channels.length), span = (Math.PI * 2) / n;
        f.channels.forEach((ch, ci) => {
          const sc = f.scopes[ch];
          if (!sc) return;
          const a0 = rot + ci * span;
          const path = Skia.Path.Make();
          sc.forEach((v, i) => {
            const a = a0 + (i / (sc.length - 1)) * span, r = R + v * R * 0.7;
            const x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r;
            i ? path.lineTo(x, y) : path.moveTo(x, y);
          });
          stroke.setColor(Skia.Color(insColor(f.instrument[ch] ?? 0)));
          stroke.setAlphaf(Math.min(1, 0.4 + (f.vu[ch] ?? 0) * 0.6));
          s.drawPath(path, stroke);
        });
        surface.flush();
        last = surface.makeImageSnapshot();
        c.drawImageRect(last, Skia.XYWHRect(0, 0, sw, sh), Skia.XYWHRect(0, 0, w, h), blit);
      },
    };
  },
};
