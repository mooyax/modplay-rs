// Aurora veil: one curtain of light per channel, hanging from the top of the view.
// - The curtain's wave is the channel's own waveform (scopes) laid over a slow sine drift,
//   so each channel ripples in the shape of the sound it is actually making.
// - Brightness, thickness and sway follow the channel's level (vu); the whole sky moves
//   faster and wider with the song's energy.
// - A note flashes its channel's curtain, sends a thin beam down at the note's pitch
//   position, and shakes loose a handful of falling sparks in the instrument's colour.
//   Low notes also bloom a slow, large glow low in the sky.
// - A new song position (order) sends one soft ring out from the centre.
// Colours always come from insColor, so an instrument keeps its colour on every screen.
// Everything heavy (paints, the background gradient, stars, the particle pool) is made in
// create; draw reuses fixed pools and never grows an array.
import { PaintStyle, Skia, TileMode } from "@shopify/react-native-skia";
import { insColor, type VisualModule } from "../../../src/visuals/types";

const MAX_PARTICLES = 240;
const MAX_RINGS = 5;
const STAR_COUNT = 110;

type Particle = { x: number; y: number; vx: number; vy: number; life: number; size: number; col: string };
type Ring = { r: number; life: number };
type Star = { x: number; y: number; r: number; p: number };

export const aurora: VisualModule = {
  id: "aurora",
  name: { ja: "オーロラ", en: "Aurora veil" },
  create({ w, h }) {
    // ---- made once -------------------------------------------------------
    const bg = Skia.Paint();
    bg.setShader(
      Skia.Shader.MakeLinearGradient(
        { x: 0, y: 0 },
        { x: 0, y: h },
        [Skia.Color("#060a18"), Skia.Color("#02030a"), Skia.Color("#000000")],
        [0, 0.55, 1],
        TileMode.Clamp,
      ),
    );
    const curtain = Skia.Paint();
    curtain.setStyle(PaintStyle.Stroke);
    curtain.setAntiAlias(true);
    const ray = Skia.Paint();
    const dot = Skia.Paint();
    const beam = Skia.Paint();
    const ringPaint = Skia.Paint();
    ringPaint.setStyle(PaintStyle.Stroke);
    ringPaint.setStrokeWidth(2);
    ringPaint.setColor(Skia.Color("#ffffff"));

    const stars: Star[] = [];
    for (let i = 0; i < STAR_COUNT; i++)
      stars.push({ x: Math.random(), y: Math.random() * 0.85, r: 0.6 + Math.random() * 1.3, p: Math.random() * 6.283 });

    const particles: Particle[] = [];
    for (let i = 0; i < MAX_PARTICLES; i++)
      particles.push({ x: 0, y: 0, vx: 0, vy: 0, life: 0, size: 2, col: "#ffffff" });
    let pNext = 0;

    const rings: Ring[] = [];
    for (let i = 0; i < MAX_RINGS; i++) rings.push({ r: 0, life: 0 });
    let rNext = 0;

    // ---- per-song state --------------------------------------------------
    const flash: number[] = []; // per channel, 1 just after its note, decays
    let flow = 0; // curtain drift, advances with energy
    let lastTime = -1;
    let lastOrder = -1;

    const spawn = (x: number, y: number, vx: number, vy: number, size: number, col: string) => {
      const p = particles[pNext];
      pNext = (pNext + 1) % MAX_PARTICLES;
      p.x = x; p.y = y; p.vx = vx; p.vy = vy; p.life = 1; p.size = size; p.col = col;
    };

    return {
      draw(c, f) {
        const dt = lastTime < 0 ? 0.016 : Math.min(0.05, Math.max(0, f.time - lastTime));
        lastTime = f.time;
        flow += dt * (0.25 + f.energy * 1.6);

        // sky
        c.drawRect(Skia.XYWHRect(0, 0, w, h), bg);

        // stars, twinkling a little faster when the song is loud
        for (const s of stars) {
          dot.setColor(Skia.Color("#cfe4ff"));
          dot.setAlphaf(0.18 + 0.5 * Math.abs(Math.sin(s.p + f.time * (0.6 + f.energy * 2))));
          c.drawCircle(s.x * w, s.y * h, s.r, dot);
        }

        // a new order: one soft ring from the centre
        if (lastOrder >= 0 && f.order !== lastOrder) {
          const r = rings[rNext];
          rNext = (rNext + 1) % MAX_RINGS;
          r.r = 0; r.life = 1;
        }
        lastOrder = f.order;
        for (const r of rings) {
          if (r.life <= 0) continue;
          r.r += dt * Math.max(w, h) * 0.55;
          r.life -= dt * 0.9;
          ringPaint.setAlphaf(Math.max(0, r.life) * 0.35);
          c.drawCircle(w / 2, h / 2, r.r, ringPaint);
        }

        const chans = f.channels.length ? f.channels : [0];
        const n = chans.length;
        const seg = n > 16 ? 24 : 48; // keep 60fps even on 64-channel songs

        // notes: flash the curtain, beam at the pitch, sparks, low-note glow
        for (const nt of f.notes) {
          flash[nt.ch] = 1;
          const col = insColor(nt.ins || (f.instrument[nt.ch] ?? 0));
          const px = w * Math.min(1, Math.max(0, (nt.pitch - 24) / 60));
          beam.setColor(Skia.Color(col));
          beam.setAlphaf(0.10);
          c.drawRect(Skia.XYWHRect(px - 1, 0, 2, h), beam);
          for (let i = 0; i < 6; i++)
            spawn(px + (Math.random() - 0.5) * 14, h * 0.10 + Math.random() * h * 0.2,
              (Math.random() - 0.5) * 22, 26 + Math.random() * 55, 1.2 + Math.random() * 2.2, col);
          if (nt.pitch < 36)
            spawn(px, h * 0.78, 0, -6, 26 + Math.random() * 20, col); // a slow bloom, drawn big and faint
        }

        // curtains, back channels first
        for (let ci = n - 1; ci >= 0; ci--) {
          const ch = chans[ci];
          const v = f.vu[ch] ?? 0;
          const fl = (flash[ch] = (flash[ch] ?? 0) * Math.pow(0.02, dt)); // ~1 -> 0 in about 0.5s
          const col = Skia.Color(insColor(f.instrument[ch] ?? 0));
          const baseY = n === 1 ? h * 0.30 : h * (0.10 + (0.52 * ci) / (n - 1));
          const amp = h * (0.025 + v * 0.05 + f.energy * 0.02);
          const sc = f.scopes[ch];
          const sway = flow * (0.7 + ci * 0.11) + ci * 1.7;

          // the wave itself, sampled once per segment
          const path = Skia.Path.Make();
          for (let sIdx = 0; sIdx <= seg; sIdx++) {
            const u = sIdx / seg;
            const scopeV = sc && sc.length ? sc[Math.min(sc.length - 1, Math.floor(u * sc.length))] : 0;
            const y = baseY
              + Math.sin(u * 5.1 + sway) * amp
              + Math.sin(u * 11.7 - sway * 1.6) * amp * 0.45
              + scopeV * h * (0.02 + v * 0.05);
            const x = u * w;
            if (sIdx === 0) path.moveTo(x, y); else path.lineTo(x, y);
          }

          // hanging rays under the wave (only when there is room to see them)
          if (n <= 16) {
            ray.setColor(col);
            ray.setAlphaf(0.05 + v * 0.06 + fl * 0.05);
            const rayLen = h * (0.16 + v * 0.30 + fl * 0.12);
            for (let sIdx = 0; sIdx <= seg; sIdx += 4) {
              const u = sIdx / seg;
              const scopeV = sc && sc.length ? sc[Math.min(sc.length - 1, Math.floor(u * sc.length))] : 0;
              const y = baseY
                + Math.sin(u * 5.1 + sway) * amp
                + Math.sin(u * 11.7 - sway * 1.6) * amp * 0.45
                + scopeV * h * (0.02 + v * 0.05);
              c.drawRect(Skia.XYWHRect(u * w, y, 1.5, rayLen * (0.7 + 0.3 * Math.sin(u * 21 + sway * 2))), ray);
            }
          }

          // glow, body, bright edge — the same path stroked three times
          curtain.setColor(col);
          curtain.setStrokeWidth(16 + v * 30 + fl * 10);
          curtain.setAlphaf(0.045 + v * 0.05);
          c.drawPath(path, curtain);
          curtain.setStrokeWidth(6 + v * 13 + fl * 5);
          curtain.setAlphaf(0.13 + v * 0.22 + fl * 0.18);
          c.drawPath(path, curtain);
          curtain.setStrokeWidth(1.6);
          curtain.setAlphaf(0.35 + v * 0.4 + fl * 0.25);
          c.drawPath(path, curtain);
        }

        // sparks and blooms
        for (const p of particles) {
          if (p.life <= 0) continue;
          p.life -= dt * (p.size > 10 ? 0.35 : 0.8);
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          p.vy += 14 * dt; // a gentle fall
          if (p.life <= 0) continue;
          dot.setColor(Skia.Color(p.col));
          dot.setAlphaf(Math.min(1, p.life) * (p.size > 10 ? 0.10 : 0.85));
          c.drawCircle(p.x, p.y, p.size * (p.size > 10 ? 1 : p.life), dot);
        }
      },
    };
  },
};
