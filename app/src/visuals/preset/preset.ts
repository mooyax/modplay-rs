// Visual presets: a visual written as data (JSON) instead of code. A preset is a list of
// layers drawn in order; their numbers can be expressions (see expr.ts) of the song's state:
// the time, the overall level, each channel's level and notes, the song position. The heavy
// work (feedback, sprites, 3-D points) is done by the layers here, so a preset only
// describes, and loading one can never run code. See docs/visual-presets.md for the format.
import { BlendMode, FilterMode, MipmapMode, PaintStyle, Skia, StrokeCap, TileMode, VertexMode, type SkCanvas, type SkColor, type SkImage, type SkImageFilter, type SkPoint, type SkRect, type SkRSXform } from "@shopify/react-native-skia";
import { HEX, KANA, pickFont } from "../glyphs";
import { KINDS } from "../kinds";
import { insColor, type VisualFrame, type VisualModule, type VisualSize, type VisualState } from "../types";
import { compile, ExprError, type Fn, type Scope } from "./expr";

export class PresetError extends Error {
  constructor(public path: string, message: string) {
    super(path ? `${path}: ${message}` : message);
  }
}

const LIMITS = { layers: 16, vars: 32, shapes: 16, lets: 16, points: 512, grid: 48, copies: 64, rippleGrid: 64, planeGrid: 64, planeDots: 2304 };

/** names every expression may use */
const GLOBAL = ["time", "dt", "energy", "channels", "order", "row", "notes", "lowNote", "w", "h"];
/**
 * The music, MilkDrop-style names for expressions, worked out from the tracker data (not from the
 * sound): each channel counts as bass, mid or treble by the pitch of its last note, and its level
 * (vu) goes to that band. bass / mid / treble: the band's total; ...Avg: divided by the number
 * of channels; ...Max: its loudest channel; ...Att: the total, smoothed. rms and peak: over all
 * channels.
 */
const MUSIC = ["bass", "mid", "treble", "bassAvg", "midAvg", "trebleAvg", "bassMax", "midMax", "trebleMax", "bassAtt", "midAtt", "trebleAtt", "rms", "peak"];
/** added for the expressions of a channel (perChannel layers, and the per-point values of points) */
const CHANNEL = ["i", "ch", "vu", "flash", "ins", "pitch"];
/**
 * The beat, from the score and the song's speed: beat / bar are 1 when one starts and fall to 0
 * over its length, beatPhase / barPhase go 0..1 through it, rowTime is a row's length in seconds.
 * (Presets may still have variables of these names, from before they were built in: theirs win.)
 */
const BEAT = ["beat", "bar", "beatPhase", "barPhase", "rowTime"];
/** added for the per-vertex expressions of a feedback layer's warp */
const VERTEX = ["x", "y", "rad", "ang"];

type Json = Record<string, unknown>;
type Ctx = { w: number; h: number; k: number };

type Layer = {
  draw(c: SkCanvas, f: VisualFrame, s: Scope, ctx: Ctx): void;
};

// ---------------------------------------------------------------------------------------------
// reading the JSON

class Reader {
  /** each group's test: does channel ch belong to it in this frame */
  groups = new Map<string, (f: VisualFrame, ch: number) => boolean>();
  /** reading the layers of a picture layer (echo, mosaic ...): another one cannot be inside */
  inPicture = false;
  constructor(public names: string[]) {}
  obj(v: unknown, path: string): Json {
    if (!v || typeof v !== "object" || Array.isArray(v)) throw new PresetError(path, "expected an object");
    return v as Json;
  }
  keys(o: Json, path: string, allowed: string[]) {
    for (const key of Object.keys(o)) if (!allowed.includes(key)) throw new PresetError(path, `unknown field "${key}" (allowed: ${allowed.join(", ")})`);
  }
  expr(v: unknown, path: string, extra: string[] = [], dflt?: number | string): Fn {
    if (v === undefined) {
      if (dflt === undefined) throw new PresetError(path, "missing");
      v = dflt;
    }
    if (typeof v !== "number" && typeof v !== "string") throw new PresetError(path, "expected a number or an expression");
    try {
      return compile(v, [...this.names, ...extra]);
    } catch (e) {
      if (e instanceof ExprError) throw new PresetError(path, e.message);
      throw e;
    }
  }
  num(v: unknown, path: string, dflt: number, lo: number, hi: number): number {
    if (v === undefined) return dflt;
    if (typeof v !== "number" || !Number.isFinite(v)) throw new PresetError(path, "expected a number");
    if (v < lo || v > hi) throw new PresetError(path, `must be between ${lo} and ${hi}`);
    return v;
  }
  color(v: unknown, path: string, dflt: string): "instrument" | string {
    if (v === undefined) return dflt;
    if (v === "instrument") return v;
    if (typeof v === "string" && /^#([0-9a-f]{6}|[0-9a-f]{8})$/i.test(v)) return v;
    throw new PresetError(path, 'expected "instrument" or a colour like "#22d36b"');
  }
}

const colorOf = (spec: string, ins: number) => (spec === "instrument" ? insColor(ins) : spec);

/** per-channel flashes: 1 on the channel's note, then times `decay` every frame */
function flasher(decay: number) {
  const v: number[] = [];
  return (f: VisualFrame) => {
    f.notes.forEach((n) => (v[n.ch] = 1));
    f.channels.forEach((ch) => (v[ch] = (v[ch] ?? 0) * decay));
    return v;
  };
}

function readFlash(r: Reader, v: unknown, path: string, dflt: number) {
  if (v === undefined) return dflt;
  const o = r.obj(v, path);
  r.keys(o, path, ["decay"]);
  return r.num(o.decay, `${path}.decay`, dflt, 0, 1);
}

// ---------------------------------------------------------------------------------------------
// layers

function clearLayer(r: Reader, o: Json, path: string): Layer {
  r.keys(o, path, ["type", "color"]);
  const col = Skia.Color(r.color(o.color, `${path}.color`, "#000000"));
  return { draw: (c) => c.drawColor(col) };
}

function fadeLayer(r: Reader, o: Json, path: string): Layer {
  r.keys(o, path, ["type", "alpha", "color"]);
  const alpha = r.expr(o.alpha, `${path}.alpha`);
  const paint = Skia.Paint();
  paint.setColor(Skia.Color(r.color(o.color, `${path}.color`, "#000000")));
  return {
    draw(c, _f, s, ctx) {
      paint.setAlphaf(Math.min(1, Math.max(0, alpha(s))));
      c.drawRect(Skia.XYWHRect(0, 0, ctx.w, ctx.h), paint);
    },
  };
}

/** draws its own layers on a smaller surface that keeps the last frame, zoomed and turned */
function feedbackLayer(r: Reader, o: Json, path: string, size: VisualSize, depth: number): Layer {
  if (depth > 0) throw new PresetError(path, "a feedback layer cannot be inside another one");
  r.keys(o, path, ["type", "zoom", "rotate", "keep", "fade", "blur", "resolution", "warp", "mirror", "spin", "layers"]);
  const zoom = r.expr(o.zoom, `${path}.zoom`, [], 1);
  const rotate = r.expr(o.rotate, `${path}.rotate`, [], 0);
  const keep = r.expr(o.keep, `${path}.keep`, [], 0.93);
  const fadeA = r.expr(o.fade, `${path}.fade`, [], 0.06);
  // AVS's blur: the last picture is blurred each time it is laid down again, so what stays
  // softens more and more (a radius in points of the view, 0 = none)
  const blurA = o.blur === undefined ? null : r.expr(o.blur, `${path}.blur`, [], 0);
  const blurs = new Map<number, SkImageFilter>();
  const blurOf = (pts: number, k: number) => {
    // (in quarter-point steps, each made once)
    const q = Math.round(Math.min(32, Math.max(0, pts)) * 4) / 4;
    if (q <= 0) return null;
    let b = blurs.get(q);
    if (!b) blurs.set(q, (b = Skia.ImageFilter.MakeBlur(q * k, q * k, TileMode.Clamp, null)));
    return b;
  };
  const res = r.num(o.resolution, `${path}.resolution`, 480, 64, 1024);
  const children = readLayers(r, o.layers, `${path}.layers`, size, depth + 1);
  const k = Math.min(1, res / Math.max(size.w, size.h));
  const sw = Math.max(1, Math.round(size.w * k)), sh = Math.max(1, Math.round(size.h * k));
  const surface = Skia.Surface.Make(sw, sh);
  let last: SkImage | null = null;
  const back = Skia.Paint();
  const fade = Skia.Paint();
  fade.setColor(Skia.Color("#000000"));
  const blit = Skia.Paint();
  const inner: Ctx = { w: sw, h: sh, k };
  const warp = o.warp === undefined ? null : readWarp(r, o.warp, `${path}.warp`, sw, sh);
  const mirror = o.mirror === undefined ? null : kaleidoscope(Math.round(r.num(o.mirror, `${path}.mirror`, 6, 2, 16)), sw, sh);
  if (o.spin !== undefined && !mirror) throw new PresetError(`${path}.spin`, 'only with "mirror"');
  const spin = r.expr(o.spin, `${path}.spin`, [], 0);
  return {
    draw(c, f, s, ctx) {
      if (!surface) return;
      const g = surface.getCanvas();
      const blur = blurA ? blurOf(blurA(s), k) : null;
      if (last && warp) {
        g.drawColor(Skia.Color("#000000"));
        warp.draw(g, last, s, zoom(s), rotate(s), Math.min(1, Math.max(0, keep(s))), blur);
      } else if (last) {
        const z = zoom(s);
        g.save();
        g.translate(sw / 2, sh / 2);
        g.rotate(rotate(s) * (180 / Math.PI), 0, 0);
        g.scale(z, z);
        g.translate(-sw / 2, -sh / 2);
        g.drawColor(Skia.Color("#000000"));
        back.setAlphaf(Math.min(1, Math.max(0, keep(s))));
        if (blurA) back.setImageFilter(blur);
        g.drawImage(last, 0, 0, back);
        g.restore();
      } else g.drawColor(Skia.Color("#000000"));
      fade.setAlphaf(Math.min(1, Math.max(0, fadeA(s))));
      g.drawRect(Skia.XYWHRect(0, 0, sw, sh), fade);
      // inside, w and h are the surface's own size, as the layers' pixels are
      const ow = s.w, oh = s.h;
      s.w = sw;
      s.h = sh;
      for (const l of children) l.draw(g, f, s, inner);
      s.w = ow;
      s.h = oh;
      surface.flush();
      last = surface.makeImageSnapshot();
      if (mirror) mirror(c, last, ctx, spin(s));
      else c.drawImageRect(last, Skia.XYWHRect(0, 0, sw, sh), Skia.XYWHRect(0, 0, ctx.w, ctx.h), blit);
    },
  };
}

/**
 * A feedback layer's "mirror": the slice from the centre to the right, from the horizontal up
 * to 180° / n, repeated around the centre, every other copy reflected (a kaleidoscope of n
 * pairs). A fan of triangles whose edges lie on the slice borders, so no seam shows; past the
 * picture's edge the picture is reflected too.
 */
function kaleidoscope(n: number, sw: number, sh: number) {
  const slices = n * 2, steps = 4, rings = 12;
  const W = Math.PI / n;
  const paint = Skia.Paint();
  let mesh: { w: number; h: number; pos: SkPoint[]; tex: SkPoint[]; idx: number[] } | null = null;
  const build = (w: number, h: number) => {
    const cx = w / 2, cy = h / 2, R = Math.hypot(cx, cy), kx = sw / w, ky = sh / h;
    const pos: SkPoint[] = [{ x: cx, y: cy }];
    const tex: SkPoint[] = [{ x: sw / 2, y: sh / 2 }];
    const m = slices * steps;
    for (let q = 1; q <= rings; q++) {
      const rr = (R * q) / rings;
      for (let a = 0; a < m; a++) {
        const j = Math.floor(a / steps), u = ((a % steps) / steps) * W;
        const phi = j * W + u, src = j % 2 ? W - u : u;
        // angles count up from the right, the y axis points down on the canvas
        pos.push({ x: cx + Math.cos(phi) * rr, y: cy - Math.sin(phi) * rr });
        tex.push({ x: (cx + Math.cos(src) * rr) * kx, y: (cy - Math.sin(src) * rr) * ky });
      }
    }
    const idx: number[] = [];
    const at = (q: number, a: number) => (q === 0 ? 0 : 1 + (q - 1) * m + (a % m));
    for (let a = 0; a < m; a++) idx.push(0, at(1, a), at(1, a + 1));
    for (let q = 1; q < rings; q++)
      for (let a = 0; a < m; a++) idx.push(at(q, a), at(q + 1, a), at(q, a + 1), at(q, a + 1), at(q + 1, a), at(q + 1, a + 1));
    return { w, h, pos, tex, idx };
  };
  /** `turn`: radians, the whole pattern turned around the centre (counter-clockwise) */
  return (c: SkCanvas, img: SkImage, ctx: Ctx, turn: number) => {
    if (!mesh || mesh.w !== ctx.w || mesh.h !== ctx.h) mesh = build(ctx.w, ctx.h);
    paint.setShader(img.makeShaderOptions(TileMode.Mirror, TileMode.Mirror, FilterMode.Linear, MipmapMode.None));
    const verts = Skia.MakeVertices(VertexMode.Triangles, mesh.pos, mesh.tex, undefined, mesh.idx);
    if (turn) {
      c.save();
      c.rotate((-turn * 180) / Math.PI, ctx.w / 2, ctx.h / 2);
      c.drawVertices(verts, BlendMode.SrcOver, paint);
      c.restore();
    } else c.drawVertices(verts, BlendMode.SrcOver, paint);
  };
}

/**
 * A feedback layer's warp: the last frame drawn through a grid whose every point says where its
 * picture comes from (MilkDrop's per-vertex equations). Each point's zoom and rotate apply on
 * top of the layer's own, and dx / dy move the picture there (a fraction of the width / height
 * per frame).
 */
function readWarp(r: Reader, v: unknown, path: string, sw: number, sh: number) {
  if (typeof v !== "object" || v === null || Array.isArray(v)) throw new PresetError(path, "expected an object");
  const o = v as Json;
  r.keys(o, path, ["grid", "dx", "dy", "zoom", "rotate"]);
  const cols = Math.round(r.num(o.grid, `${path}.grid`, 24, 2, LIMITS.grid));
  // square cells: the rows follow the shape of the picture
  const rows = Math.max(2, Math.min(LIMITS.grid, Math.round((cols * sh) / sw)));
  const dx = r.expr(o.dx, `${path}.dx`, VERTEX, 0);
  const dy = r.expr(o.dy, `${path}.dy`, VERTEX, 0);
  const vz = r.expr(o.zoom, `${path}.zoom`, VERTEX, 1);
  const vr = r.expr(o.rotate, `${path}.rotate`, VERTEX, 0);
  const pos: SkPoint[] = [];
  const at: { x: number; y: number; rad: number; ang: number }[] = [];
  const corner = Math.hypot(sw / 2, sh / 2);
  for (let gy = 0; gy <= rows; gy++)
    for (let gx = 0; gx <= cols; gx++) {
      const x = gx / cols, y = gy / rows;
      const px = x * sw, py = y * sh;
      pos.push({ x: px, y: py });
      at.push({ x, y, rad: Math.hypot(px - sw / 2, py - sh / 2) / corner, ang: Math.atan2(sh / 2 - py, px - sw / 2) });
    }
  const idx: number[] = [];
  for (let gy = 0; gy < rows; gy++)
    for (let gx = 0; gx < cols; gx++) {
      const a = gy * (cols + 1) + gx, b = a + 1, c = a + cols + 1, d = c + 1;
      idx.push(a, b, c, b, d, c);
    }
  const paint = Skia.Paint();
  const tex: { x: number; y: number }[] = pos.map((p) => ({ x: p.x, y: p.y }));
  const cx = sw / 2, cy = sh / 2;
  return {
    draw(g: SkCanvas, last: SkImage, s: Scope, zoom: number, rotate: number, keep: number, blur: SkImageFilter | null = null) {
      for (let i = 0; i < at.length; i++) {
        const a = at[i];
        s.x = a.x; s.y = a.y; s.rad = a.rad; s.ang = a.ang;
        const z = zoom * vz(s) || 1;
        const t = -(rotate + vr(s));
        const ox = pos[i].x - cx, oy = pos[i].y - cy;
        tex[i].x = cx + (ox * Math.cos(t) - oy * Math.sin(t)) / z - dx(s) * sw;
        tex[i].y = cy + (ox * Math.sin(t) + oy * Math.cos(t)) / z - dy(s) * sh;
      }
      paint.setShader(last.makeShaderOptions(TileMode.Clamp, TileMode.Clamp, FilterMode.Linear, MipmapMode.None));
      paint.setAlphaf(keep);
      paint.setImageFilter(blur);
      g.drawVertices(Skia.MakeVertices(VertexMode.Triangles, pos, tex, undefined, idx), BlendMode.SrcOver, paint);
    },
  };
}

/** one thing per channel: a horizontal "bar" of light, or a "ring" segment of its waveform */
function perChannelLayer(r: Reader, o: Json, path: string): Layer {
  const shape = o.shape;
  const sets = (k: string) => r.expr(o[k], `${path}.${k}`, CHANNEL);
  const flashDecay = readFlash(r, o.flash, `${path}.flash`, 0.9);
  const color = r.color(o.color, `${path}.color`, "instrument");
  const flashes = flasher(flashDecay);
  const lastPitch: number[] = [];
  const bind = (s: Scope, f: VisualFrame, fl: number[], i: number, ch: number) => {
    s.i = i;
    s.ch = ch;
    s.vu = f.vu[ch] ?? 0;
    s.flash = fl[ch] ?? 0;
    s.ins = f.instrument[ch] ?? 0;
    s.pitch = lastPitch[ch] ?? 0;
  };
  const track = (f: VisualFrame) => f.notes.forEach((n) => (lastPitch[n.ch] = n.pitch));

  if (shape === "bar") {
    r.keys(o, path, ["type", "shape", "y", "size", "alpha", "line", "color", "flash"]);
    const y = r.expr(o.y, `${path}.y`, CHANNEL, 0.5);
    const size = r.expr(o.size, `${path}.size`, CHANNEL, 1);
    const alpha = r.expr(o.alpha, `${path}.alpha`, CHANNEL, 1);
    const line = r.expr(o.line, `${path}.line`, CHANNEL, 0);
    const paint = Skia.Paint();
    const lp = Skia.Paint();
    lp.setColor(Skia.Color("#ffffff"));
    return {
      draw(c, f, s, ctx) {
        track(f);
        const fl = flashes(f);
        const n = Math.max(1, f.channels.length);
        const band = Math.max(14 * ctx.k, ctx.h / (n + 4));
        f.channels.forEach((ch, i) => {
          bind(s, f, fl, i, ch);
          const top = y(s) * ctx.h - band / 2;
          const bar = band * size(s);
          const col = Skia.Color(colorOf(color, s.ins));
          paint.setShader(Skia.Shader.MakeLinearGradient({ x: 0, y: top }, { x: 0, y: top + bar }, [Skia.Color("#000000"), col, Skia.Color("#000000")], null, TileMode.Clamp));
          paint.setAlphaf(Math.min(1, Math.max(0, alpha(s))));
          c.drawRect(Skia.XYWHRect(0, top, ctx.w, bar), paint);
          const la = line(s);
          if (la > 0) {
            lp.setAlphaf(Math.min(1, la));
            c.drawRect(Skia.XYWHRect(0, top + bar / 2 - 0.5 * ctx.k, ctx.w, (1 + s.flash * 2) * ctx.k), lp);
          }
        });
      },
    };
  }
  if (shape === "ring") {
    r.keys(o, path, ["type", "shape", "radius", "angle", "amp", "alpha", "width", "color", "flash"]);
    const radius = r.expr(o.radius, `${path}.radius`, CHANNEL, 0.25);
    const angle = r.expr(o.angle, `${path}.angle`, CHANNEL, 0);
    const amp = r.expr(o.amp, `${path}.amp`, CHANNEL, 0.7);
    const alpha = r.expr(o.alpha, `${path}.alpha`, CHANNEL, 1);
    const width = r.expr(o.width, `${path}.width`, CHANNEL, 2);
    const stroke = Skia.Paint();
    stroke.setStyle(PaintStyle.Stroke);
    stroke.setAntiAlias(true);
    return {
      draw(c, f, s, ctx) {
        track(f);
        const fl = flashes(f);
        const cx = ctx.w / 2, cy = ctx.h / 2;
        const n = Math.max(1, f.channels.length), span = (Math.PI * 2) / n;
        f.channels.forEach((ch, ci) => {
          const sc = f.scopes[ch];
          if (!sc) return;
          bind(s, f, fl, ci, ch);
          const R = Math.min(ctx.w, ctx.h) * radius(s), A = amp(s);
          const a0 = angle(s) + ci * span;
          const p = Skia.Path.Make();
          sc.forEach((v, j) => {
            const a = a0 + (j / (sc.length - 1)) * span, rr = R + v * R * A;
            const x = cx + Math.cos(a) * rr, yy = cy + Math.sin(a) * rr;
            j ? p.lineTo(x, yy) : p.moveTo(x, yy);
          });
          stroke.setStrokeWidth(width(s) * ctx.k);
          stroke.setColor(Skia.Color(colorOf(color, s.ins)));
          stroke.setAlphaf(Math.min(1, Math.max(0, alpha(s))));
          c.drawPath(p, stroke);
        });
      },
    };
  }
  throw new PresetError(`${path}.shape`, 'expected "bar" or "ring"');
}

/**
 * The waveform as a line or a circle: the channels mixed into one ("mix"), or one per channel
 * ("channels", whose expressions get the channel's values). "group" keeps only the channels of
 * a group.
 */
function waveformLayer(r: Reader, o: Json, path: string): Layer {
  r.keys(o, path, ["type", "source", "shape", "group", "x", "y", "length", "angle", "radius", "amp", "alpha", "width", "color", "hue", "flash"]);
  const source = o.source ?? "mix";
  if (source !== "mix" && source !== "channels") throw new PresetError(`${path}.source`, 'expected "mix" or "channels"');
  const shape = o.shape ?? "line";
  if (shape !== "line" && shape !== "circle") throw new PresetError(`${path}.shape`, 'expected "line" or "circle"');
  let inGroup: ((f: VisualFrame, ch: number) => boolean) | null = null;
  if (o.group !== undefined) {
    if (typeof o.group !== "string" || !r.groups.has(o.group)) throw new PresetError(`${path}.group`, `expected the name of a group${r.groups.size ? ` (${[...r.groups.keys()].join(", ")})` : ' ("groups" has none)'}`);
    inGroup = r.groups.get(o.group)!;
  }
  const per = source === "channels";
  const ex = per ? CHANNEL : [];
  if (!per && o.flash !== undefined) throw new PresetError(`${path}.flash`, 'only with "source": "channels"');
  const x = r.expr(o.x, `${path}.x`, ex, 0.5);
  const y = r.expr(o.y, `${path}.y`, ex, per && shape === "line" ? "(i + 0.5) / channels" : 0.5);
  const length = r.expr(o.length, `${path}.length`, ex, 1);
  const angle = r.expr(o.angle, `${path}.angle`, ex, 0);
  const radius = r.expr(o.radius, `${path}.radius`, ex, 0.25);
  const amp = r.expr(o.amp, `${path}.amp`, ex, per ? (shape === "line" ? "0.4 / channels" : 0.3) : shape === "line" ? 0.15 : 0.5);
  const alpha = r.expr(o.alpha, `${path}.alpha`, ex, per ? "0.4 + vu*0.6" : 0.9);
  const width = r.expr(o.width, `${path}.width`, ex, 2);
  const color = r.color(o.color, `${path}.color`, per ? "instrument" : "#ffffff");
  if (o.color !== undefined && o.hue !== undefined) throw new PresetError(`${path}.hue`, 'either "color" or "hue", not both');
  const hue = o.hue === undefined ? null : r.expr(o.hue, `${path}.hue`, ex);
  const flashes = flasher(readFlash(r, o.flash, `${path}.flash`, 0.9));
  const lastPitch: number[] = [];
  const stroke = Skia.Paint();
  stroke.setStyle(PaintStyle.Stroke);
  stroke.setAntiAlias(true);
  const mix: number[] = [];
  /** one wave (values -1..1) drawn with the expressions as they stand in `s` */
  const drawWave = (c: SkCanvas, wave: number[], s: Scope, ctx: Ctx, ins: number) => {
    const n = wave.length;
    if (n < 2) return;
    const al = Math.min(1, Math.max(0, alpha(s)));
    if (al <= 0) return;
    const cx = x(s) * ctx.w, cy = y(s) * ctx.h, a = angle(s), A = amp(s);
    const short = Math.min(ctx.w, ctx.h);
    const sw = width(s) * ctx.k;
    let R = 0;
    if (shape !== "line") {
      R = radius(s) * short;
      // a ring whose inside edge is past the view's farthest corner draws nothing
      let peak = 0;
      for (let j = 0; j < n; j++) peak = Math.max(peak, Math.abs(wave[j]));
      const far = Math.hypot(Math.max(cx, ctx.w - cx), Math.max(cy, ctx.h - cy));
      if (R * (1 - peak * Math.abs(A)) - sw > far) return;
    }
    const p = Skia.Path.Make();
    if (shape === "line") {
      const len = length(s) * ctx.w, ca = Math.cos(a), sa = Math.sin(a), h = A * short;
      for (let j = 0; j < n; j++) {
        const u = (j / (n - 1) - 0.5) * len, v = -wave[j] * h;
        const px = cx + u * ca - v * sa, py = cy + u * sa + v * ca;
        j ? p.lineTo(px, py) : p.moveTo(px, py);
      }
    } else {
      // round: the last point meets the first
      for (let j = 0; j <= n; j++) {
        const k = j % n, t = a + (j / n) * Math.PI * 2, rr = R * (1 + wave[k] * A);
        const px = cx + Math.cos(t) * rr, py = cy + Math.sin(t) * rr;
        j ? p.lineTo(px, py) : p.moveTo(px, py);
      }
      p.close();
    }
    stroke.setStrokeWidth(sw);
    stroke.setColor(Skia.Color(hue ? hueHex(hue(s)) : colorOf(color, ins)));
    stroke.setAlphaf(al);
    c.drawPath(p, stroke);
  };
  return {
    draw(c, f, s, ctx) {
      f.notes.forEach((nt) => (lastPitch[nt.ch] = nt.pitch));
      const fl = flashes(f);
      const chs = f.channels.filter((ch) => f.scopes[ch] && (!inGroup || inGroup(f, ch)));
      if (per) {
        chs.forEach((ch, i) => {
          s.i = i; s.ch = ch; s.vu = f.vu[ch] ?? 0; s.flash = fl[ch] ?? 0;
          s.ins = f.instrument[ch] ?? 0; s.pitch = lastPitch[ch] ?? 0;
          drawWave(c, f.scopes[ch], s, ctx, s.ins);
        });
        return;
      }
      if (!chs.length) return;
      // the channels added up, kept in -1..1; coloured by the loudest channel's instrument
      const n = Math.max(...chs.map((ch) => f.scopes[ch].length));
      mix.length = n;
      mix.fill(0);
      let loud = chs[0];
      for (const ch of chs) {
        f.scopes[ch].forEach((v, j) => (mix[j] += v));
        if ((f.vu[ch] ?? 0) > (f.vu[loud] ?? 0)) loud = ch;
      }
      const g = 1 / Math.sqrt(chs.length);
      for (let j = 0; j < n; j++) mix[j] = Math.max(-1, Math.min(1, mix[j] * g));
      drawWave(c, mix, s, ctx, f.instrument[loud] ?? 0);
    },
  };
}

/**
 * A colour laid over the whole view (AVS's colour modifier): with its blend (by default "color":
 * what is under it takes the colour's hue and saturation, keeping its lightness), it tints,
 * darkens ("multiply"), lightens ("screen") or recolours ("hue", "overlay" ...) everything drawn
 * before it in the same picture.
 */
function tintLayer(r: Reader, o: Json, path: string, blend: BlendMode): Layer {
  r.keys(o, path, ["type", "color", "hue", "saturation", "lightness", "alpha"]);
  if (o.color !== undefined && o.hue !== undefined) throw new PresetError(`${path}.hue`, 'either "color" or "hue", not both');
  if (o.color !== undefined && (typeof o.color !== "string" || !/^#([0-9a-f]{6}|[0-9a-f]{8})$/i.test(o.color))) throw new PresetError(`${path}.color`, 'expected a colour like "#22d36b"');
  const color = (o.color as string | undefined) ?? null;
  const hue = o.hue === undefined ? null : r.expr(o.hue, `${path}.hue`);
  if (!color && !hue) throw new PresetError(path, 'expected "color" or "hue"');
  const sat = r.expr(o.saturation, `${path}.saturation`, [], 0.85);
  const light = r.expr(o.lightness, `${path}.lightness`, [], 0.5);
  const alpha = r.expr(o.alpha, `${path}.alpha`, [], 1);
  // (one rectangle: its paint blends it straight onto what is under it, with no layer of its own)
  const paint = Skia.Paint();
  paint.setBlendMode(blend);
  return {
    draw(c, _f, s, ctx) {
      const a = Math.min(1, Math.max(0, alpha(s)));
      if (a <= 0) return;
      const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
      paint.setColor(Skia.Color(color ?? hueHex(hue!(s), clamp01(sat(s)), clamp01(light(s)))));
      paint.setAlphaf(a);
      c.drawRect(Skia.XYWHRect(0, 0, ctx.w, ctx.h), paint);
    },
  };
}

/** "#rrggbb" for a hue (turns: 0 red, 1/3 green, 2/3 blue; wraps around) */
function hueHex(h: number, sat = 0.85, light = 0.6): string {
  const hh = (((h % 1) + 1) % 1) * 6;
  const c = (1 - Math.abs(2 * light - 1)) * sat, x = c * (1 - Math.abs((hh % 2) - 1)), m = light - c / 2;
  const [r, g, b] = hh < 1 ? [c, x, 0] : hh < 2 ? [x, c, 0] : hh < 3 ? [0, c, x] : hh < 4 ? [0, x, c] : hh < 5 ? [x, 0, c] : [c, 0, x];
  const to = (v: number) => Math.round((v + m) * 255).toString(16).padStart(2, "0");
  return `#${to(r)}${to(g)}${to(b)}`;
}

/**
 * Polygons and stars moved by expressions (MilkDrop's custom shapes). "count" copies, whose
 * expressions get i (0 .. n-1) and n. Filled with a colour, or a gradient from the centre to
 * "edge"; "border" draws the outline.
 */
function shapeLayer(r: Reader, o: Json, path: string): Layer {
  r.keys(o, path, ["type", "count", "sides", "x", "y", "radius", "angle", "inner", "color", "edge", "alpha", "hue", "border", "borderAlpha", "width"]);
  const N = Math.round(r.num(o.count, `${path}.count`, 1, 1, LIMITS.copies));
  const SHAPE = ["i", "n"];
  const sides = r.expr(o.sides, `${path}.sides`, SHAPE, 4);
  const x = r.expr(o.x, `${path}.x`, SHAPE, 0.5);
  const y = r.expr(o.y, `${path}.y`, SHAPE, 0.5);
  const radius = r.expr(o.radius, `${path}.radius`, SHAPE, 0.1);
  const angle = r.expr(o.angle, `${path}.angle`, SHAPE, 0);
  const inner = r.expr(o.inner, `${path}.inner`, SHAPE, 1);
  const alpha = r.expr(o.alpha, `${path}.alpha`, SHAPE, 0.5);
  const hex = (v: unknown, p: string, d: string | null) => {
    if (v === undefined) return d;
    if (typeof v === "string" && /^#([0-9a-f]{6}|[0-9a-f]{8})$/i.test(v)) return v;
    throw new PresetError(p, 'expected a colour like "#22d36b"');
  };
  const color = hex(o.color, `${path}.color`, "#ffffff")!;
  const edge = hex(o.edge, `${path}.edge`, null);
  const border = hex(o.border, `${path}.border`, null);
  const hue = o.hue === undefined ? null : r.expr(o.hue, `${path}.hue`, SHAPE);
  const borderAlpha = r.expr(o.borderAlpha, `${path}.borderAlpha`, SHAPE, 1);
  const width = r.expr(o.width, `${path}.width`, SHAPE, 2);
  const fill = Skia.Paint();
  fill.setAntiAlias(true);
  const stroke = Skia.Paint();
  stroke.setStyle(PaintStyle.Stroke);
  stroke.setAntiAlias(true);
  return {
    draw(c, f, s, ctx) {
      s.n = N;
      const short = Math.min(ctx.w, ctx.h);
      for (let i = 0; i < N; i++) {
        s.i = i;
        const k = Math.round(Math.min(64, Math.max(3, sides(s))));
        const cx = x(s) * ctx.w, cy = y(s) * ctx.h, R = radius(s) * short, a0 = angle(s);
        if (!(R > 0)) continue;
        const ir = Math.min(1, Math.max(0, inner(s)));
        const star = ir < 1;
        const m = star ? k * 2 : k;
        const p = Skia.Path.Make();
        for (let j = 0; j < m; j++) {
          // the first corner points up
          const t = a0 - Math.PI / 2 + (j / m) * Math.PI * 2, rr = star && j % 2 ? R * ir : R;
          const px = cx + Math.cos(t) * rr, py = cy + Math.sin(t) * rr;
          j ? p.lineTo(px, py) : p.moveTo(px, py);
        }
        p.close();
        const h = hue ? hue(s) : 0;
        const main = hue ? hueHex(h) : color;
        const fa = Math.min(1, Math.max(0, alpha(s)));
        if (fa > 0) {
          if (edge) {
            fill.setColor(Skia.Color("#ffffff"));
            fill.setShader(Skia.Shader.MakeRadialGradient({ x: cx, y: cy }, R, [Skia.Color(main), Skia.Color(hue ? hueHex(h + 0.15, 0.85, 0.35) : edge)], null, TileMode.Clamp));
          } else {
            fill.setShader(null);
            fill.setColor(Skia.Color(main));
          }
          fill.setAlphaf(fa);
          c.drawPath(p, fill);
        }
        const ba = Math.min(1, Math.max(0, borderAlpha(s)));
        if (border && ba > 0) {
          stroke.setColor(Skia.Color(hue ? hueHex(h, 0.6, 0.8) : border));
          stroke.setAlphaf(ba);
          stroke.setStrokeWidth(width(s) * ctx.k);
          c.drawPath(p, stroke);
        }
      }
    },
  };
}

type Shape = { lets: [string, Fn][]; x: Fn; y: Fn; z: Fn };

/**
 * A cloud of glowing 3-D points ("bobs"). Each shape places point i of n with x, y, z
 * expressions (about -1..1); the cloud morphs to another shape on a new song position,
 * turns, and draws back to front with perspective.
 */
function pointsLayer(r: Reader, o: Json, path: string): Layer {
  r.keys(o, path, ["type", "count", "channel", "shapes", "morph", "flash", "spread", "rotate", "radius", "size", "color", "hue", "sprite"]);
  const N = Math.round(r.num(o.count, `${path}.count`, 96, 1, LIMITS.points));
  const POINT = ["i", "n"];
  const channelOf = r.expr(o.channel, `${path}.channel`, POINT, "mod(i, channels)");
  if (!Array.isArray(o.shapes) || !o.shapes.length) throw new PresetError(`${path}.shapes`, "expected a list of at least one shape");
  if (o.shapes.length > LIMITS.shapes) throw new PresetError(`${path}.shapes`, `at most ${LIMITS.shapes} shapes`);
  const shapes: Shape[] = o.shapes.map((v, si) => {
    const sp = `${path}.shapes[${si}]`;
    const so = r.obj(v, sp);
    r.keys(so, sp, ["name", "let", "x", "y", "z"]);
    const names = [...POINT];
    const lets: [string, Fn][] = [];
    if (so.let !== undefined) {
      const lo = r.obj(so.let, `${sp}.let`);
      const entries = Object.entries(lo);
      if (entries.length > LIMITS.lets) throw new PresetError(`${sp}.let`, `at most ${LIMITS.lets} names`);
      for (const [name, e] of entries) {
        if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw new PresetError(`${sp}.let`, `"${name}" is not a valid name`);
        if (r.names.includes(name) || POINT.includes(name)) throw new PresetError(`${sp}.let`, `"${name}" is already taken`);
        lets.push([name, r.expr(e, `${sp}.let.${name}`, names)]);
        names.push(name); // later lets may use earlier ones
      }
    }
    return { lets, x: r.expr(so.x, `${sp}.x`, names, 0), y: r.expr(so.y, `${sp}.y`, names, 0), z: r.expr(so.z, `${sp}.z`, names, 0) };
  });

  let morphOn: "order" | "none" = "order", pick: "random" | "next" = "random";
  let morphSpeed: Fn = () => 0.02;
  if (o.morph !== undefined) {
    const mo = r.obj(o.morph, `${path}.morph`);
    r.keys(mo, `${path}.morph`, ["on", "pick", "speed"]);
    if (mo.on !== undefined && mo.on !== "order" && mo.on !== "none") throw new PresetError(`${path}.morph.on`, 'expected "order" or "none"');
    if (mo.pick !== undefined && mo.pick !== "random" && mo.pick !== "next") throw new PresetError(`${path}.morph.pick`, 'expected "random" or "next"');
    morphOn = (mo.on as "order" | "none") ?? "order";
    pick = (mo.pick as "random" | "next") ?? "random";
    morphSpeed = r.expr(mo.speed, `${path}.morph.speed`, [], 0.02);
  }
  const flashes = flasher(readFlash(r, o.flash, `${path}.flash`, 0.86));
  const spread = r.expr(o.spread, `${path}.spread`, CHANNEL, 1);
  let rotY: Fn = () => 0, rotX: Fn = () => 0;
  if (o.rotate !== undefined) {
    const ro = r.obj(o.rotate, `${path}.rotate`);
    r.keys(ro, `${path}.rotate`, ["y", "x"]);
    rotY = r.expr(ro.y, `${path}.rotate.y`, [], 0);
    rotX = r.expr(ro.x, `${path}.rotate.x`, [], 0);
  }
  const radius = r.expr(o.radius, `${path}.radius`, [], 0.4);
  const size = r.expr(o.size, `${path}.size`, CHANNEL, 16);
  const color = r.color(o.color, `${path}.color`, "instrument");
  if (o.color !== undefined && o.hue !== undefined) throw new PresetError(`${path}.hue`, 'either "color" or "hue", not both');
  // (in 48 steps round the wheel: each colour of ball is a picture made once)
  const hueFn = o.hue === undefined ? null : r.expr(o.hue, `${path}.hue`, [...CHANNEL, "n"]);
  if (o.sprite !== undefined && o.sprite !== "glow") throw new PresetError(`${path}.sprite`, 'expected "glow"');

  // All the balls are drawn in one call (drawAtlas) from one picture holding a 64x64 ball of each
  // colour met so far (8 x 8 of them; when it is full it starts again).
  const atlas = Skia.Surface.Make(512, 512);
  const slots: Record<string, number> = {};
  let used = 0, atlasImg: SkImage | null = null, dirty = false;
  const slotOf = (col: string): number => {
    if (col in slots) return slots[col];
    if (!atlas) return -1;
    if (used === 64) {
      for (const k in slots) delete slots[k];
      used = 0;
      atlas.getCanvas().clear(Skia.Color("rgba(0,0,0,0)"));
    }
    const i = used++, ox = (i % 8) * 64, oy = Math.floor(i / 8) * 64;
    const p = Skia.Paint();
    p.setShader(Skia.Shader.MakeRadialGradient({ x: ox + 26, y: oy + 26 }, 32, [Skia.Color("#ffffff"), Skia.Color(col), Skia.Color("rgba(0,0,0,0)")], [0, 0.3, 1], TileMode.Clamp));
    atlas.getCanvas().drawRect(Skia.XYWHRect(ox, oy, 64, 64), p);
    dirty = true;
    return (slots[col] = i);
  };
  const ball = Skia.Paint();
  const srcs: SkRect[] = [], xforms: SkRSXform[] = [], tints: SkColor[] = [];
  let from = 0, to = 0, m = 1, lastOrder = -1;
  const pts = Array.from({ length: N }, (_, i) => ({ x: 0, y: 0, z: 0, ch: 0, i }));
  const place = (sh: Shape, s: Scope, out: number[]) => {
    for (const [name, fn] of sh.lets) s[name] = fn(s);
    out[0] = sh.x(s);
    out[1] = sh.y(s);
    out[2] = sh.z(s);
  };
  const pa = [0, 0, 0], pb = [0, 0, 0];

  return {
    draw(c, f, s, ctx) {
      if (morphOn === "order" && f.order !== lastOrder) {
        lastOrder = f.order;
        from = to;
        to = shapes.length < 2 ? 0 : pick === "next" ? (to + 1) % shapes.length : (to + 1 + Math.floor(Math.random() * (shapes.length - 1))) % shapes.length;
        m = 0;
      }
      m = Math.min(1, m + morphSpeed(s));
      const ease = m * m * (3 - 2 * m);
      const fl = flashes(f);
      const ay = rotY(s), ax = rotX(s);
      const R = Math.min(ctx.w, ctx.h) * radius(s);
      const chs = f.channels.length ? f.channels : [0];
      const A = shapes[from], B = shapes[to];
      s.n = N;
      for (let i = 0; i < N; i++) {
        s.i = i;
        const ch = chs[Math.max(0, Math.floor(channelOf(s))) % chs.length];
        place(A, s, pa);
        place(B, s, pb);
        s.ch = ch;
        s.vu = f.vu[ch] ?? 0;
        s.flash = fl[ch] ?? 0;
        s.ins = f.instrument[ch] ?? 0;
        const out = spread(s);
        let x = (pa[0] + (pb[0] - pa[0]) * ease) * out, y = (pa[1] + (pb[1] - pa[1]) * ease) * out, z = (pa[2] + (pb[2] - pa[2]) * ease) * out;
        [x, z] = [x * Math.cos(ay) - z * Math.sin(ay), x * Math.sin(ay) + z * Math.cos(ay)];
        [y, z] = [y * Math.cos(ax) - z * Math.sin(ax), y * Math.sin(ax) + z * Math.cos(ax)];
        const p = pts[i];
        p.x = x; p.y = y; p.z = z; p.ch = ch;
      }
      const order = pts.slice().sort((p1, p2) => p1.z - p2.z);
      const unit = Math.min(ctx.w, ctx.h) / 400;
      srcs.length = xforms.length = tints.length = 0;
      for (const p of order) {
        s.i = p.i;
        s.ch = p.ch;
        s.vu = f.vu[p.ch] ?? 0;
        s.flash = fl[p.ch] ?? 0;
        s.ins = f.instrument[p.ch] ?? 0;
        const slot = slotOf(hueFn ? hueHex(Math.round(hueFn(s) * 48) / 48) : colorOf(color, f.instrument[p.ch] ?? 0));
        if (slot < 0) continue;
        const k = 1.6 / (2.4 - p.z), sz = size(s) * k * unit;
        srcs.push(Skia.XYWHRect((slot % 8) * 64, Math.floor(slot / 8) * 64, 64, 64));
        xforms.push(Skia.RSXform(sz / 64, 0, ctx.w / 2 + p.x * R * k - sz / 2, ctx.h / 2 + p.y * R * k - sz / 2));
        // (the colour, white at the ball's opacity, multiplies the ball: its alpha)
        tints.push(Skia.Color(Float32Array.of(1, 1, 1, Math.min(1, 0.5 + k * 0.35))));
      }
      if (!atlas || !srcs.length) return;
      if (dirty || !atlasImg) {
        atlas.flush();
        atlasImg = atlas.makeImageSnapshot();
        dirty = false;
      }
      c.drawAtlas(atlasImg, srcs, xforms, ball, BlendMode.Modulate, tints);
    },
  };
}

/**
 * Falling glyphs, Matrix style: columns that belong to the channels, a bright head and a fading
 * trail. The glyphs are the channel's own pattern text mixed with a pool of characters
 * (katakana by default); a note sends fresh drops down its channel's columns, lit in the
 * instrument's colour. It keeps its trails on a surface of its own (so it cannot be inside a
 * feedback layer).
 */
function rainLayer(r: Reader, o: Json, path: string, size: VisualSize, depth: number): Layer {
  if (depth > 0) throw new PresetError(path, "a rain layer cannot be inside a feedback layer");
  r.keys(o, path, ["type", "size", "chars", "mix", "fade", "speed", "noteChance", "restartAbove", "cool", "hotOver", "trail", "head", "hotTrail", "hotHead"]);
  const COL = ["rand", "hot", "i", "ch"];
  const sizeFn = r.expr(o.size, `${path}.size`, [], "max(12, round(min(w, h) / 34))");
  if (o.chars !== undefined && (typeof o.chars !== "string" || !o.chars.length || o.chars.length > 400)) throw new PresetError(`${path}.chars`, 'expected "kana", "hex" or the characters to use (up to 400)');
  const charsSpec = (o.chars as string | undefined) ?? "kana";
  const mix = r.num(o.mix, `${path}.mix`, 0.55, 0, 1);
  const fadeA = r.num(o.fade, `${path}.fade`, 0.09, 0, 1);
  const speed = r.expr(o.speed, `${path}.speed`, COL, "(0.6 + rand + energy*3 + hot*1.5) * 0.18");
  const noteChance = r.num(o.noteChance, `${path}.noteChance`, 0.5, 0, 1);
  const restartAbove = r.num(o.restartAbove, `${path}.restartAbove`, 0.3, 0, 1);
  const cool = r.num(o.cool, `${path}.cool`, 0.97, 0, 1);
  const hotOver = r.num(o.hotOver, `${path}.hotOver`, 0.3, 0, 1);
  const trailCol = r.color(o.trail, `${path}.trail`, "#22d36b");
  const headCol = r.color(o.head, `${path}.head`, "#c8ffd8");
  const hotTrail = r.color(o.hotTrail, `${path}.hotTrail`, "instrument");
  const hotHead = r.color(o.hotHead, `${path}.hotHead`, "#ffffff");

  const { w, h } = size;
  const k = Math.min(size.scale, 2);
  const sw = Math.max(1, Math.round(w * k)), sh = Math.max(1, Math.round(h * k));
  const surface = Skia.Surface.Make(sw, sh);
  const z = Math.max(1, sizeFn({ w, h })) * k;
  const { font, kana } = pickFont(z);
  const pool = charsSpec === "kana" ? (kana ? KANA : HEX) : charsSpec === "hex" ? HEX : charsSpec;
  const text: string[] = [];
  type Col = { ch: number; y: number; rand: number; col: string; hot: number; last: number };
  let cols: Col[] = [];
  let chans: number[] = [];
  const fade = Skia.Paint();
  fade.setColor(Skia.Color("#000000"));
  fade.setAlphaf(fadeA);
  const black = Skia.Paint();
  black.setColor(Skia.Color("#000000"));
  const trail = Skia.Paint();
  const head = Skia.Paint();
  const blit = Skia.Paint();
  const glyph = (ch: number) => {
    const t = text[ch] ?? "";
    if (Math.random() < mix && t) return t[Math.floor(Math.random() * t.length)];
    return pool[Math.floor(Math.random() * pool.length)];
  };
  const setup = (channels: number[]) => {
    chans = channels.slice();
    const n = Math.max(1, Math.floor(sw / z));
    const list = channels.length ? channels : [0];
    cols = Array.from({ length: n }, (_, i) => ({ ch: list[Math.floor((i / n) * list.length)], y: Math.random() * -sh, rand: Math.random(), col: trailCol, hot: 0, last: -1 }));
    surface?.getCanvas().drawColor(Skia.Color("#000000"));
  };
  return {
    draw(c, f, s, ctx) {
      if (!surface) return;
      if (chans.join() !== f.channels.join()) setup(f.channels);
      for (const cells of f.rows) f.channels.forEach((ch) => { const t = (cells[ch] ?? "").replace(/[-.\s]/g, ""); if (t) text[ch] = t; });
      const g = surface.getCanvas();
      g.drawRect(Skia.XYWHRect(0, 0, sw, sh), fade);
      f.notes.forEach((n) => {
        const col = colorOf(hotTrail, n.ins || (f.instrument[n.ch] ?? 0));
        cols.forEach((cl) => { if (cl.ch === n.ch && Math.random() < noteChance) { if (cl.y > sh * restartAbove || cl.y < 0) cl.y = Math.random() * -z * 4; cl.col = col; cl.hot = 1; } });
      });
      cols.forEach((cl, i) => {
        const x = i * z;
        s.rand = cl.rand;
        s.hot = cl.hot;
        s.i = i;
        s.ch = cl.ch;
        cl.y += speed(s) * z;
        const row = Math.floor(cl.y / z) * z;
        if (row !== cl.last) {
          cl.last = row;
          const hot = cl.hot > hotOver;
          g.drawRect(Skia.XYWHRect(x, row - z, z, z), black);
          trail.setColor(Skia.Color(hot ? cl.col : trailCol));
          trail.setAlphaf(0.9);
          g.drawText(glyph(cl.ch), x, row - z * 0.15, trail, font);
          head.setColor(Skia.Color(hot ? colorOf(hotHead, f.instrument[cl.ch] ?? 0) : headCol));
          g.drawText(glyph(cl.ch), x, row + z * 0.85, head, font);
        }
        cl.hot *= cool;
        if (cl.y > sh + z * 2) { cl.y = Math.random() * -sh * 0.5; cl.rand = Math.random(); }
      });
      surface.flush();
      c.drawImageRect(surface.makeImageSnapshot(), Skia.XYWHRect(0, 0, sw, sh), Skia.XYWHRect(0, 0, ctx.w, ctx.h), blit);
    },
  };
}

/**
 * The time step of the aurora-style layers: the seconds since the last frame, 0.016 at first,
 * at most 0.05 (so a pause does not throw everything far).
 */
function stepper() {
  let last = -1;
  return (f: VisualFrame) => {
    const dt = last < 0 ? 0.016 : Math.min(0.05, Math.max(0, f.time - last));
    last = f.time;
    return dt;
  };
}

/** the whole view in a vertical gradient */
function gradientLayer(r: Reader, o: Json, path: string): Layer {
  r.keys(o, path, ["type", "colors", "stops"]);
  if (!Array.isArray(o.colors) || o.colors.length < 2 || o.colors.length > 8) throw new PresetError(`${path}.colors`, "expected 2 to 8 colours, top to bottom");
  const colors = o.colors.map((c, i) => r.color(c, `${path}.colors[${i}]`, "#000000"));
  if (colors.includes("instrument")) throw new PresetError(`${path}.colors`, 'expected colours like "#060a18"');
  let stops: number[] | null = null;
  if (o.stops !== undefined) {
    if (!Array.isArray(o.stops) || o.stops.length !== colors.length) throw new PresetError(`${path}.stops`, "expected one stop 0..1 per colour");
    stops = o.stops.map((v, i) => r.num(v, `${path}.stops[${i}]`, 0, 0, 1));
  }
  const paint = Skia.Paint();
  let made = "";
  return {
    draw(c, _f, _s, ctx) {
      const key = `${ctx.w}x${ctx.h}`;
      if (made !== key) {
        made = key;
        paint.setShader(Skia.Shader.MakeLinearGradient({ x: 0, y: 0 }, { x: 0, y: ctx.h }, colors.map((v) => Skia.Color(v)), stops, TileMode.Clamp));
      }
      c.drawRect(Skia.XYWHRect(0, 0, ctx.w, ctx.h), paint);
    },
  };
}

/** fixed points of light, placed at random once; their brightness is an expression */
function starsLayer(r: Reader, o: Json, path: string): Layer {
  r.keys(o, path, ["type", "count", "top", "radius", "alpha", "color"]);
  const count = Math.round(r.num(o.count, `${path}.count`, 110, 1, 1000));
  const top = r.num(o.top, `${path}.top`, 0.85, 0, 1);
  let rMin = 0.6, rMax = 1.9;
  if (o.radius !== undefined) {
    if (!Array.isArray(o.radius) || o.radius.length !== 2) throw new PresetError(`${path}.radius`, "expected [smallest, largest] in points");
    rMin = r.num(o.radius[0], `${path}.radius[0]`, 0.6, 0, 50);
    rMax = r.num(o.radius[1], `${path}.radius[1]`, 1.9, rMin, 50);
  }
  const alpha = r.expr(o.alpha, `${path}.alpha`, ["p", "size"], "0.18 + 0.5*abs(sin(p + time*(0.6 + energy*2)))");
  const color = r.color(o.color, `${path}.color`, "#cfe4ff");
  if (color === "instrument") throw new PresetError(`${path}.color`, 'expected a colour like "#cfe4ff"');
  const stars: { x: number; y: number; r: number; p: number }[] = [];
  // (the spread rounded, so that [0.6, 1.9] gives exactly 1.3 and not 1.2999999999999998)
  const spread = Math.round((rMax - rMin) * 1e9) / 1e9;
  for (let i = 0; i < count; i++) stars.push({ x: Math.random(), y: Math.random() * top, r: rMin + Math.random() * spread, p: Math.random() * 6.283 });
  const dot = Skia.Paint();
  return {
    draw(c, _f, s, ctx) {
      for (const st of stars) {
        s.p = st.p;
        s.size = st.r;
        dot.setColor(Skia.Color(color));
        dot.setAlphaf(Math.min(1, Math.max(0, alpha(s))));
        c.drawCircle(st.x * ctx.w, st.y * ctx.h, st.r, dot);
      }
    },
  };
}

/** a ring from the centre at every new song position (order), growing and fading */
function ringsLayer(r: Reader, o: Json, path: string): Layer {
  r.keys(o, path, ["type", "max", "speed", "fade", "alpha", "width", "color"]);
  const max = Math.round(r.num(o.max, `${path}.max`, 5, 1, 32));
  const speed = r.num(o.speed, `${path}.speed`, 0.55, 0, 10);
  const fadeRate = r.num(o.fade, `${path}.fade`, 0.9, 0, 100);
  const alpha = r.num(o.alpha, `${path}.alpha`, 0.35, 0, 1);
  const width = r.num(o.width, `${path}.width`, 2, 0, 50);
  const color = r.color(o.color, `${path}.color`, "#ffffff");
  if (color === "instrument") throw new PresetError(`${path}.color`, 'expected a colour like "#ffffff"');
  const rings = Array.from({ length: max }, () => ({ r: 0, life: 0 }));
  let next = 0, lastOrder = -1;
  const step = stepper();
  const paint = Skia.Paint();
  paint.setStyle(PaintStyle.Stroke);
  paint.setStrokeWidth(width);
  paint.setColor(Skia.Color(color));
  return {
    draw(c, f, _s, ctx) {
      const dt = step(f);
      if (lastOrder >= 0 && f.order !== lastOrder) {
        const g = rings[next];
        next = (next + 1) % max;
        g.r = 0;
        g.life = 1;
      }
      lastOrder = f.order;
      for (const g of rings) {
        if (g.life <= 0) continue;
        g.r += dt * Math.max(ctx.w, ctx.h) * speed;
        g.life -= dt * fadeRate;
        paint.setAlphaf(Math.max(0, g.life) * alpha);
        c.drawCircle(ctx.w / 2, ctx.h / 2, g.r, paint);
      }
    },
  };
}

const NOTE = ["pitch", "ins", "ch"];
const noteScope = (s: Scope, f: VisualFrame, n: { ch: number; ins: number; pitch: number }) => {
  s.pitch = n.pitch;
  s.ins = n.ins || (f.instrument[n.ch] ?? 0);
  s.ch = n.ch;
};

/** a thin line down the view for every note, at an x of the note (its pitch by default) */
function beamsLayer(r: Reader, o: Json, path: string): Layer {
  r.keys(o, path, ["type", "x", "width", "alpha", "color"]);
  const x = r.expr(o.x, `${path}.x`, NOTE, "clamp((pitch - 24) / 60, 0, 1)");
  const width = r.num(o.width, `${path}.width`, 2, 0, 100);
  const alpha = r.expr(o.alpha, `${path}.alpha`, NOTE, 0.1);
  const color = r.color(o.color, `${path}.color`, "instrument");
  const paint = Skia.Paint();
  return {
    draw(c, f, s, ctx) {
      for (const n of f.notes) {
        noteScope(s, f, n);
        const px = ctx.w * x(s);
        paint.setColor(Skia.Color(colorOf(color, s.ins)));
        paint.setAlphaf(Math.min(1, Math.max(0, alpha(s))));
        c.drawRect(Skia.XYWHRect(px - width / 2, 0, width, ctx.h), paint);
      }
    },
  };
}

/**
 * A wavy band per channel across the view (aurora curtains): its y at each point is an
 * expression of the point (u, 0..1 across), the channel and its waveform; the band is stroked
 * once or more (glow, body, edge), with thin rays hanging under it.
 */
function ribbonLayer(r: Reader, o: Json, path: string): Layer {
  r.keys(o, path, ["type", "flow", "base", "amp", "sway", "y", "segments", "strokes", "rays", "flash", "color"]);
  const CH = ["i", "n", "ch", "vu", "flash", "ins", "flow"];
  const flowRate = r.expr(o.flow, `${path}.flow`, [], "0.25 + energy*1.6");
  const base = r.expr(o.base, `${path}.base`, CH, "n == 1 ? h*0.30 : h*(0.10 + (0.52*i)/(n - 1))");
  const amp = r.expr(o.amp, `${path}.amp`, CH, "h*(0.025 + vu*0.05 + energy*0.02)");
  const sway = r.expr(o.sway, `${path}.sway`, CH, "flow*(0.7 + i*0.11) + i*1.7");
  const SAMPLE = [...CH, "base", "amp", "sway", "u", "scope"];
  const yFn = r.expr(o.y, `${path}.y`, SAMPLE, "base + sin(u*5.1 + sway)*amp + sin(u*11.7 - sway*1.6)*amp*0.45 + scope*h*(0.02 + vu*0.05)");
  const segments = r.expr(o.segments, `${path}.segments`, ["n"], "n > 16 ? 24 : 48");
  const color = r.color(o.color, `${path}.color`, "instrument");
  let flashDecay = 0.02;
  if (o.flash !== undefined) {
    const fo = r.obj(o.flash, `${path}.flash`);
    r.keys(fo, `${path}.flash`, ["perSecond"]);
    flashDecay = r.num(fo.perSecond, `${path}.flash.perSecond`, 0.02, 0, 1);
  }
  type Stroke = { width: Fn; alpha: Fn };
  const strokesSrc = o.strokes ?? [
    { width: "16 + vu*30 + flash*10", alpha: "0.045 + vu*0.05" },
    { width: "6 + vu*13 + flash*5", alpha: "0.13 + vu*0.22 + flash*0.18" },
    { width: 1.6, alpha: "0.35 + vu*0.4 + flash*0.25" },
  ];
  if (!Array.isArray(strokesSrc) || !strokesSrc.length || strokesSrc.length > 6) throw new PresetError(`${path}.strokes`, "expected 1 to 6 strokes");
  const strokes: Stroke[] = strokesSrc.map((v, i) => {
    const sp = `${path}.strokes[${i}]`;
    const so = r.obj(v, sp);
    r.keys(so, sp, ["width", "alpha"]);
    return { width: r.expr(so.width, `${sp}.width`, CH, 2), alpha: r.expr(so.alpha, `${sp}.alpha`, CH, 1) };
  });
  let rays: { when: Fn; every: number; width: number; alpha: Fn; length: Fn } | null = null;
  const raysSrc = o.rays === undefined ? {} : o.rays;
  if (raysSrc !== false) {
    const ro = r.obj(raysSrc, `${path}.rays`);
    r.keys(ro, `${path}.rays`, ["when", "every", "width", "alpha", "length"]);
    rays = {
      when: r.expr(ro.when, `${path}.rays.when`, ["n"], "n <= 16"),
      every: Math.round(r.num(ro.every, `${path}.rays.every`, 4, 1, 64)),
      width: r.num(ro.width, `${path}.rays.width`, 1.5, 0, 50),
      alpha: r.expr(ro.alpha, `${path}.rays.alpha`, CH, "0.05 + vu*0.06 + flash*0.05"),
      length: r.expr(ro.length, `${path}.rays.length`, SAMPLE, "h*(0.16 + vu*0.30 + flash*0.12) * (0.7 + 0.3*sin(u*21 + sway*2))"),
    };
  }
  const step = stepper();
  const flash: number[] = [];
  let flow = 0;
  const curtain = Skia.Paint();
  curtain.setStyle(PaintStyle.Stroke);
  curtain.setAntiAlias(true);
  const ray = Skia.Paint();
  return {
    draw(c, f, s, ctx) {
      const dt = step(f);
      flow += dt * flowRate(s);
      for (const nt of f.notes) flash[nt.ch] = 1;
      const chans = f.channels.length ? f.channels : [0];
      const n = chans.length;
      s.n = n;
      s.flow = flow;
      const seg = Math.max(1, Math.round(segments(s)));
      const sample = (sc: number[] | undefined, u: number) => {
        s.u = u;
        s.scope = sc && sc.length ? sc[Math.min(sc.length - 1, Math.floor(u * sc.length))] : 0;
        return yFn(s);
      };
      for (let ci = n - 1; ci >= 0; ci--) {
        const ch = chans[ci];
        s.i = ci;
        s.ch = ch;
        s.vu = f.vu[ch] ?? 0;
        s.flash = flash[ch] = (flash[ch] ?? 0) * Math.pow(flashDecay, dt);
        s.ins = f.instrument[ch] ?? 0;
        const col = Skia.Color(colorOf(color, s.ins));
        s.base = base(s);
        s.amp = amp(s);
        s.sway = sway(s);
        const sc = f.scopes[ch];
        const p = Skia.Path.Make();
        for (let k = 0; k <= seg; k++) {
          const u = k / seg;
          const y = sample(sc, u);
          const x = u * ctx.w;
          if (k === 0) p.moveTo(x, y);
          else p.lineTo(x, y);
        }
        if (rays && rays.when(s)) {
          ray.setColor(col);
          ray.setAlphaf(Math.min(1, Math.max(0, rays.alpha(s))));
          for (let k = 0; k <= seg; k += rays.every) {
            const u = k / seg;
            const y = sample(sc, u);
            c.drawRect(Skia.XYWHRect(u * ctx.w, y, rays.width, rays.length(s)), ray);
          }
        }
        for (const st of strokes) {
          curtain.setColor(col);
          curtain.setStrokeWidth(st.width(s));
          curtain.setAlphaf(Math.min(1, Math.max(0, st.alpha(s))));
          c.drawPath(p, curtain);
        }
      }
    },
  };
}

/**
 * Particles let loose by notes: each burst (a list) sets where a particle starts, how it moves
 * and how big it is (expressions of the note; rand() for scatter). They fall with gravity, fade
 * with their life and are drawn as dots in the note's instrument colour.
 */
function sparksLayer(r: Reader, o: Json, path: string): Layer {
  r.keys(o, path, ["type", "max", "gravity", "bursts", "life", "alpha", "radius", "color", "hue"]);
  const max = Math.round(r.num(o.max, `${path}.max`, 240, 1, 2000));
  const gravity = r.num(o.gravity, `${path}.gravity`, 14, -1000, 1000);
  const color = r.color(o.color, `${path}.color`, "instrument");
  const BURST = [...NOTE, "px"];
  if (o.color !== undefined && o.hue !== undefined) throw new PresetError(`${path}.hue`, 'either "color" or "hue", not both');
  // (worked out when a spark is born, from the note that threw it)
  const hue = o.hue === undefined ? null : r.expr(o.hue, `${path}.hue`, BURST);
  const burstsSrc = o.bursts ?? [
    { count: 6, x: "px + (rand() - 0.5)*14", y: "h*0.10 + rand()*h*0.2", vx: "(rand() - 0.5)*22", vy: "26 + rand()*55", size: "1.2 + rand()*2.2" },
    { count: 1, when: "pitch < 36", x: "px", y: "h*0.78", vx: 0, vy: -6, size: "26 + rand()*20" },
  ];
  if (!Array.isArray(burstsSrc) || !burstsSrc.length || burstsSrc.length > 8) throw new PresetError(`${path}.bursts`, "expected 1 to 8 bursts");
  const bursts = burstsSrc.map((v, i) => {
    const bp = `${path}.bursts[${i}]`;
    const bo = r.obj(v, bp);
    r.keys(bo, bp, ["count", "when", "x", "y", "vx", "vy", "size"]);
    return {
      count: Math.round(r.num(bo.count, `${bp}.count`, 1, 0, 64)),
      when: bo.when === undefined ? null : r.expr(bo.when, `${bp}.when`, BURST),
      x: r.expr(bo.x, `${bp}.x`, BURST, "px"),
      y: r.expr(bo.y, `${bp}.y`, BURST, 0),
      vx: r.expr(bo.vx, `${bp}.vx`, BURST, 0),
      vy: r.expr(bo.vy, `${bp}.vy`, BURST, 0),
      size: r.expr(bo.size, `${bp}.size`, BURST, 2),
    };
  });
  const PART = ["size", "life"];
  const lifeRate = r.expr(o.life, `${path}.life`, PART, "size > 10 ? 0.35 : 0.8");
  const alpha = r.expr(o.alpha, `${path}.alpha`, PART, "min(1, life)*(size > 10 ? 0.10 : 0.85)");
  const radius = r.expr(o.radius, `${path}.radius`, PART, "size*(size > 10 ? 1 : life)");
  const ps = Array.from({ length: max }, () => ({ x: 0, y: 0, vx: 0, vy: 0, life: 0, size: 2, col: "#ffffff" }));
  let next = 0;
  const step = stepper();
  const dot = Skia.Paint();
  return {
    draw(c, f, s, ctx) {
      const dt = step(f);
      for (const nt of f.notes) {
        noteScope(s, f, nt);
        s.px = ctx.w * Math.min(1, Math.max(0, (nt.pitch - 24) / 60));
        const col = colorOf(color, s.ins);
        for (const b of bursts) {
          if (b.when && !b.when(s)) continue;
          for (let k = 0; k < b.count; k++) {
            const p = ps[next];
            next = (next + 1) % max;
            p.x = b.x(s); p.y = b.y(s); p.vx = b.vx(s); p.vy = b.vy(s); p.size = b.size(s);
            p.life = 1;
            p.col = hue ? hueHex(hue(s)) : col;
          }
        }
      }
      for (const p of ps) {
        if (p.life <= 0) continue;
        s.size = p.size;
        s.life = p.life;
        p.life -= dt * lifeRate(s);
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vy += gravity * dt;
        if (p.life <= 0) continue;
        s.life = p.life;
        dot.setColor(Skia.Color(p.col));
        dot.setAlphaf(Math.min(1, Math.max(0, alpha(s))));
        c.drawCircle(p.x, p.y, radius(s), dot);
      }
    },
  };
}

/**
 * Water over a picture: the classic two-buffer ripple. The layer's own layers are drawn every
 * frame on a surface, the picture under the water. A height map (one value per point of a
 * grid x rows mesh) carries the waves: each step, every point becomes the sum of its four
 * neighbours / 2 minus its value two steps ago, then is damped; the two buffers swap. The slope
 * of the water (the left neighbour minus the right, the upper minus the lower) moves the picture
 * at that point (the displacement map), so the picture is drawn through the mesh, bent; a slope
 * facing the light (up and left) also brightens it. Notes, beats or bars drop bumps into the
 * height map. Calm water costs one plain drawing of the picture.
 */
function rippleLayer(r: Reader, o: Json, path: string, size: VisualSize, depth: number): Layer {
  if (depth > 0 || r.inPicture) throw new PresetError(path, "a ripple layer cannot be inside another layer");
  r.keys(o, path, ["type", "grid", "damping", "speed", "refraction", "light", "resolution", "drops", "layers"]);
  const cols = Math.round(r.num(o.grid, `${path}.grid`, 48, 8, LIMITS.rippleGrid));
  // square cells: the rows follow the shape of the view
  const rows = Math.max(4, Math.min(LIMITS.rippleGrid * 3, Math.round((cols * size.h) / size.w)));
  const damping = r.num(o.damping, `${path}.damping`, 0.97, 0.5, 0.999);
  const speed = r.num(o.speed, `${path}.speed`, 60, 10, 120);
  const refraction = r.expr(o.refraction, `${path}.refraction`, [], 12);
  const light = r.expr(o.light, `${path}.light`, [], 0.35);
  const res = r.num(o.resolution, `${path}.resolution`, 480, 64, 1024);
  const DROP = [...NOTE, "i", "vu"];
  const dropsSrc = o.drops ?? [{}];
  if (!Array.isArray(dropsSrc) || !dropsSrc.length || dropsSrc.length > 4) throw new PresetError(`${path}.drops`, "expected 1 to 4 drops");
  const drops = dropsSrc.map((v, k) => {
    const dp = `${path}.drops[${k}]`;
    const d = r.obj(v, dp);
    r.keys(d, dp, ["on", "when", "x", "y", "radius", "strength"]);
    const on = d.on ?? "note";
    if (on !== "note" && on !== "beat" && on !== "bar") throw new PresetError(`${dp}.on`, 'expected "note", "beat" or "bar"');
    return {
      on,
      when: d.when === undefined ? null : r.expr(d.when, `${dp}.when`, DROP),
      x: r.expr(d.x, `${dp}.x`, DROP, on === "note" ? "clamp((pitch - 24) / 60, 0, 1)" : 0.5),
      y: r.expr(d.y, `${dp}.y`, DROP, on === "note" ? "0.15 + rand()*0.7" : 0.5),
      radius: r.expr(d.radius, `${dp}.radius`, DROP, 1.5),
      strength: r.expr(d.strength, `${dp}.strength`, DROP, 1),
    };
  });
  const children = readLayers(r, o.layers, `${path}.layers`, size, depth + 1);
  const k = Math.min(1, res / Math.max(size.w, size.h));
  const sw = Math.max(1, Math.round(size.w * k)), sh = Math.max(1, Math.round(size.h * k));
  const surface = Skia.Surface.Make(sw, sh);
  const inner: Ctx = { w: sw, h: sh, k };
  // the height map, on the mesh's points; the border stays 0 (the water's edge)
  const W = cols + 1, H = rows + 1, N = W * H;
  let cur = new Float32Array(N), old = new Float32Array(N);
  const pos: SkPoint[] = [], tex: { x: number; y: number }[] = [], colors: Float32Array[] = [];
  for (let gy = 0; gy < H; gy++)
    for (let gx = 0; gx < W; gx++) {
      pos.push({ x: (gx / cols) * size.w, y: (gy / rows) * size.h });
      tex.push({ x: (gx / cols) * sw, y: (gy / rows) * sh });
      colors.push(new Float32Array([1, 1, 1, 0]));
    }
  const idx: number[] = [];
  for (let gy = 0; gy < rows; gy++)
    for (let gx = 0; gx < cols; gx++) {
      const a = gy * W + gx, b = a + 1, c = a + W, d = c + 1;
      idx.push(a, b, c, b, d, c);
    }
  const MAX_DROPS = 16, MAX_H = 6;
  /** a round bump of `radius` cells (a cosine, so it sends no sharp ring) */
  const drop = (x: number, y: number, radius: number, strength: number) => {
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(strength) || !strength) return;
    const R = Math.min(8, Math.max(0.5, radius || 0));
    const cx = x * cols, cy = y * rows;
    const x0 = Math.max(1, Math.floor(cx - R)), x1 = Math.min(cols - 1, Math.ceil(cx + R));
    const y0 = Math.max(1, Math.floor(cy - R)), y1 = Math.min(rows - 1, Math.ceil(cy + R));
    for (let gy = y0; gy <= y1; gy++)
      for (let gx = x0; gx <= x1; gx++) {
        const dd = Math.hypot(gx - cx, gy - cy);
        if (dd >= R) continue;
        const i = gy * W + gx;
        cur[i] = Math.min(MAX_H, Math.max(-MAX_H, cur[i] + strength * 0.5 * (1 + Math.cos((Math.PI * dd) / R))));
      }
  };
  /** one step of the waves; returns the largest height left */
  const wave = () => {
    let top = 0;
    for (let gy = 1; gy < rows; gy++)
      for (let gx = 1; gx < cols; gx++) {
        const i = gy * W + gx;
        const v = ((cur[i - 1] + cur[i + 1] + cur[i - W] + cur[i + W]) * 0.5 - old[i]) * damping;
        old[i] = v;
        const a = v < 0 ? -v : v;
        if (a > top) top = a;
      }
    const t = cur;
    cur = old;
    old = t;
    return top;
  };
  const step = stepper();
  let acc = 0, calm = true, lastBeat = 0, lastBar = 0;
  const blit = Skia.Paint();
  const paint = Skia.Paint();
  return {
    draw(c, f, s, ctx) {
      if (!surface) return;
      const g = surface.getCanvas();
      g.drawColor(Skia.Color("#000000"));
      const ow = s.w, oh = s.h;
      s.w = sw;
      s.h = sh;
      for (const l of children) l.draw(g, f, s, inner);
      s.w = ow;
      s.h = oh;
      surface.flush();
      const img = surface.makeImageSnapshot();
      // the drops: notes, and the start of a beat or bar
      const beatStart = (s.beat ?? 0) > lastBeat, barStart = (s.bar ?? 0) > lastBar;
      lastBeat = s.beat ?? 0;
      lastBar = s.bar ?? 0;
      let made = 0;
      for (const d of drops) {
        if (d.on === "note") {
          for (let n = 0; n < f.notes.length && made < MAX_DROPS; n++) {
            noteScope(s, f, f.notes[n]);
            s.i = Math.max(0, f.channels.indexOf(f.notes[n].ch));
            s.vu = f.vu[f.notes[n].ch] ?? 0;
            if (d.when && !d.when(s)) continue;
            drop(d.x(s), d.y(s), d.radius(s), d.strength(s));
            made++;
            calm = false;
          }
        } else if ((d.on === "beat" ? beatStart : barStart) && made < MAX_DROPS) {
          s.pitch = 0; s.ins = 0; s.ch = 0; s.i = 0; s.vu = 0;
          if (d.when && !d.when(s)) continue;
          drop(d.x(s), d.y(s), d.radius(s), d.strength(s));
          made++;
          calm = false;
        }
      }
      // the waves move `speed` steps a second, whatever the frame rate
      if (!calm) {
        acc = Math.min(4, acc + step(f) * speed);
        let top = MAX_H;
        while (acc >= 1) {
          top = wave();
          acc -= 1;
        }
        if (top < 0.002) {
          calm = true;
          cur.fill(0);
          old.fill(0);
        }
      } else step(f);
      if (calm) {
        c.drawImageRect(img, Skia.XYWHRect(0, 0, sw, sh), Skia.XYWHRect(0, 0, ctx.w, ctx.h), blit);
        return;
      }
      // the displacement: the picture at each point comes from where the slope sends it
      const kx = sw / ctx.w, ky = sh / ctx.h;
      const rf = refraction(s), lt = Math.min(2, Math.max(0, light(s)));
      for (let gy = 1; gy < rows; gy++)
        for (let gx = 1; gx < cols; gx++) {
          const i = gy * W + gx;
          const dx = cur[i - 1] - cur[i + 1], dy = cur[i - W] - cur[i + W];
          tex[i].x = pos[i].x * kx + dx * rf * kx;
          tex[i].y = pos[i].y * ky + dy * rf * ky;
          if (lt) colors[i][3] = Math.min(1, Math.max(0, (dx + dy) * lt * 0.5));
        }
      paint.setShader(img.makeShaderOptions(TileMode.Mirror, TileMode.Mirror, FilterMode.Linear, MipmapMode.None));
      // (the light is added to the picture: the colours' white, as strong as the slope)
      const verts = Skia.MakeVertices(VertexMode.Triangles, pos, tex, lt ? colors : undefined, idx);
      c.drawVertices(verts, lt ? BlendMode.Plus : BlendMode.SrcOver, paint);
    },
  };
}

/**
 * Stars flying out of the view towards the viewer (the classic starfield). Each star is a point
 * in 3-D: x and y -1..1, and its depth z, 1 (far) .. 0 (here). Every frame it comes nearer by
 * `speed` × the seconds and is drawn where it is seen in perspective, with a tail back to where
 * it was a moment (`streak` seconds) before. A star that passes the viewer or leaves the view
 * starts again far away. They are drawn in a few bands of depth (one path each), the nearer
 * ones wider and brighter.
 */
function starfieldLayer(r: Reader, o: Json, path: string): Layer {
  r.keys(o, path, ["type", "count", "speed", "x", "y", "turn", "size", "streak", "alpha", "color", "hue"]);
  const count = Math.round(r.num(o.count, `${path}.count`, 240, 1, 1000));
  const speed = r.expr(o.speed, `${path}.speed`, [], "0.3 + energy*0.8 + pow(beat, 3)*1.6");
  const ox = r.expr(o.x, `${path}.x`, [], 0.5);
  const oy = r.expr(o.y, `${path}.y`, [], 0.5);
  const turn = r.expr(o.turn, `${path}.turn`, [], 0);
  const size = r.expr(o.size, `${path}.size`, [], 2.5);
  const streak = r.expr(o.streak, `${path}.streak`, [], 0.08);
  const alpha = r.expr(o.alpha, `${path}.alpha`, [], 1);
  const color = r.color(o.color, `${path}.color`, "#ffffff");
  if (color === "instrument") throw new PresetError(`${path}.color`, 'expected a colour like "#ffffff"');
  if (o.color !== undefined && o.hue !== undefined) throw new PresetError(`${path}.hue`, 'either "color" or "hue", not both');
  const hueFn = o.hue === undefined ? null : r.expr(o.hue, `${path}.hue`, []);
  const NEAR = 0.03, BANDS = 6;
  // x, y, z of each star
  const st = new Float32Array(count * 3);
  const spawn = (i: number, far: boolean) => {
    st[i * 3] = Math.random() * 2 - 1;
    st[i * 3 + 1] = Math.random() * 2 - 1;
    st[i * 3 + 2] = far ? 1 - Math.random() * 0.1 : NEAR + Math.random() * (1 - NEAR);
  };
  for (let i = 0; i < count; i++) spawn(i, false);
  const step = stepper();
  const paints = Array.from({ length: BANDS }, () => {
    const p = Skia.Paint();
    p.setStyle(PaintStyle.Stroke);
    p.setStrokeCap(StrokeCap.Round);
    p.setAntiAlias(true);
    return p;
  });
  return {
    draw(c, f, s, ctx) {
      const dt = step(f);
      const v = Math.min(20, Math.max(0, speed(s) || 0));
      const tail = Math.max(0, streak(s) || 0) * v;
      // (a star far away, at z = 1, is at most this far from the centre: they come out of the middle)
      const F = Math.max(ctx.w, ctx.h) * 0.16, lim = Math.hypot(ctx.w, ctx.h);
      const cx = ox(s) * ctx.w, cy = oy(s) * ctx.h;
      const a = turn(s) || 0, ca = Math.cos(a), sa = Math.sin(a);
      const paths = Array.from({ length: BANDS }, () => null as ReturnType<typeof Skia.Path.Make> | null);
      for (let i = 0; i < count; i++) {
        const z = st[i * 3 + 2] - v * dt;
        if (z <= NEAR) {
          spawn(i, true);
          continue;
        }
        st[i * 3 + 2] = z;
        const x = st[i * 3], y = st[i * 3 + 1];
        const px = (x / z) * F, py = (y / z) * F;
        if (px * px + py * py > lim * lim) {
          spawn(i, true);
          continue;
        }
        const z2 = Math.min(1.2, z + tail), qx = (x / z2) * F, qy = (y / z2) * F;
        const b = Math.min(BANDS - 1, Math.floor(((1 - z) / (1 - NEAR)) * BANDS));
        const p = paths[b] ?? (paths[b] = Skia.Path.Make());
        p.moveTo(cx + qx * ca - qy * sa, cy + qx * sa + qy * ca);
        p.lineTo(cx + px * ca - py * sa, cy + px * sa + py * ca);
      }
      const A = Math.min(1, Math.max(0, alpha(s)));
      if (A <= 0) return;
      const col = Skia.Color(hueFn ? hueHex(fract(hueFn(s)), 0.8, 0.75) : color);
      const sz = Math.max(0, size(s) || 0) * ctx.k;
      paths.forEach((p, b) => {
        if (!p) return;
        const t = (b + 0.5) / BANDS;
        const pt = paints[b];
        pt.setColor(col);
        pt.setAlphaf(A * (0.15 + 0.85 * t));
        pt.setStrokeWidth(Math.max(0.5 * ctx.k, sz * (0.2 + 0.8 * t)));
        c.drawPath(p, pt);
      });
    },
  };
}

const fract = (v: number) => (Number.isFinite(v) ? v - Math.floor(v) : 0);

/**
 * The picture of a picture layer (echo, mosaic ...): its own layers, drawn every frame on a
 * surface of its own, which the layer then works on as a whole. It must be a layer of the
 * preset itself; a feedback or rain can be inside, another picture layer or a ripple cannot.
 */
function pictureOf(r: Reader, o: Json, path: string, size: VisualSize, depth: number, kind: string) {
  if (depth > 0 || r.inPicture) throw new PresetError(path, `${/^[aeiou]/.test(kind) ? "an" : "a"} ${kind} layer cannot be inside another layer`);
  const res = r.num(o.resolution, `${path}.resolution`, 480, 64, 1024);
  r.inPicture = true;
  let children: Layer[];
  try {
    children = readLayers(r, o.layers, `${path}.layers`, size, depth);
  } finally {
    r.inPicture = false;
  }
  const k = Math.min(1, res / Math.max(size.w, size.h));
  const sw = Math.max(1, Math.round(size.w * k)), sh = Math.max(1, Math.round(size.h * k));
  const surface = Skia.Surface.Make(sw, sh);
  const inner: Ctx = { w: sw, h: sh, k };
  return {
    sw,
    sh,
    /** draws the layers; null if the surface could not be made */
    draw(f: VisualFrame, s: Scope): SkImage | null {
      if (!surface) return null;
      const g = surface.getCanvas();
      g.drawColor(Skia.Color("#000000"));
      const ow = s.w, oh = s.h;
      s.w = sw;
      s.h = sh;
      for (const l of children) l.draw(g, f, s, inner);
      s.w = ow;
      s.h = oh;
      surface.flush();
      return surface.makeImageSnapshot();
    },
  };
}

/**
 * MilkDrop's video echo: the picture, then copies of it on top, each zoomed, turned and flipped
 * more than the last and fainter. With `delay` a copy is the picture of some frames before, so
 * the copies lag behind like an afterimage.
 */
function echoLayer(r: Reader, o: Json, path: string, size: VisualSize, depth: number): Layer {
  r.keys(o, path, ["type", "copies", "zoom", "rotate", "alpha", "flip", "delay", "mode", "resolution", "layers"]);
  const copies = Math.round(r.num(o.copies, `${path}.copies`, 1, 1, 3));
  const delay = Math.round(r.num(o.delay, `${path}.delay`, 0, 0, 8));
  if (copies * delay > 8) throw new PresetError(`${path}.delay`, "copies × delay can be at most 8 frames");
  const zoom = r.expr(o.zoom, `${path}.zoom`, [], 1.25);
  const rotate = r.expr(o.rotate, `${path}.rotate`, [], 0);
  const alpha = r.expr(o.alpha, `${path}.alpha`, [], 0.5);
  // the flip: a name, or an expression (MilkDrop's echo_orient: 0 none, 1 left-right, 2 up-down, 3 both)
  const FLIPS: Record<string, number> = { none: 0, x: 1, y: 2, xy: 3 };
  const flip = typeof o.flip === "string" && o.flip in FLIPS ? (() => FLIPS[o.flip as string]) : r.expr(o.flip, `${path}.flip`, [], 0);
  const mode = o.mode ?? "normal";
  if (typeof mode !== "string" || !(mode in BLENDS)) throw new PresetError(`${path}.mode`, `expected one of ${Object.keys(BLENDS).join(", ")}`);
  const pic = pictureOf(r, o, path, size, depth, "echo");
  const plain = Skia.Paint();
  const copy = Skia.Paint();
  copy.setBlendMode(BLENDS[mode]);
  const hist: SkImage[] = [];
  return {
    draw(c, f, s, ctx) {
      const img = pic.draw(f, s);
      if (!img) return;
      hist.unshift(img);
      if (hist.length > copies * delay + 1) hist.length = copies * delay + 1;
      const src = Skia.XYWHRect(0, 0, pic.sw, pic.sh), view = Skia.XYWHRect(0, 0, ctx.w, ctx.h);
      c.drawImageRect(img, src, view, plain);
      const a = Math.min(1, Math.max(0, alpha(s)));
      if (!(a > 0)) return;
      const z = zoom(s) || 1, rot = rotate(s) || 0, fl = mod4(flip(s));
      const fx = fl & 1 ? -1 : 1, fy = fl & 2 ? -1 : 1;
      for (let j = 1; j <= copies; j++) {
        const zz = Math.pow(z, j);
        copy.setAlphaf(Math.pow(a, j));
        c.save();
        c.translate(ctx.w / 2, ctx.h / 2);
        if (rot) c.rotate(((rot * j) * 180) / Math.PI, 0, 0);
        c.scale(zz * fx, zz * fy);
        c.translate(-ctx.w / 2, -ctx.h / 2);
        c.drawImageRect(hist[Math.min(hist.length - 1, j * delay)], src, view, copy);
        c.restore();
      }
    },
  };
}

const mod4 = (v: number) => (Number.isFinite(v) ? ((Math.floor(v) % 4) + 4) % 4 : 0);

/**
 * The picture in coarse square cells (AVS's mosaic): `size` is a cell's side in points of the
 * view; below 2 the picture is drawn as it is. The picture is shrunk to one pixel per cell,
 * then drawn back large without smoothing.
 */
function mosaicLayer(r: Reader, o: Json, path: string, size: VisualSize, depth: number): Layer {
  r.keys(o, path, ["type", "size", "resolution", "layers"]);
  const cell = r.expr(o.size, `${path}.size`, [], "1 + pow(beat, 3)*16");
  const pic = pictureOf(r, o, path, size, depth, "mosaic");
  const plain = Skia.Paint();
  const down = Skia.Paint();
  const up = Skia.Paint();
  // the small surfaces, one per number of cells met (the cell size changes with the music)
  const smalls = new Map<string, ReturnType<typeof Skia.Surface.Make>>();
  return {
    draw(c, f, s, ctx) {
      const img = pic.draw(f, s);
      if (!img) return;
      const src = Skia.XYWHRect(0, 0, pic.sw, pic.sh);
      const q = Math.round(Math.min(64, cell(s) || 0));
      if (q < 2) {
        c.drawImageRect(img, src, Skia.XYWHRect(0, 0, ctx.w, ctx.h), plain);
        return;
      }
      const mw = Math.max(1, Math.round(ctx.w / q)), mh = Math.max(1, Math.round(ctx.h / q));
      const key = `${mw}x${mh}`;
      let sm = smalls.get(key);
      if (!sm) {
        if (smalls.size >= 24) smalls.clear();
        sm = Skia.Surface.Make(mw, mh);
        smalls.set(key, sm);
      }
      if (!sm) {
        c.drawImageRect(img, src, Skia.XYWHRect(0, 0, ctx.w, ctx.h), plain);
        return;
      }
      // (shrunk through a smoothing shader, so a cell is about the colour of its part)
      const g = sm.getCanvas();
      down.setShader(img.makeShaderOptions(TileMode.Clamp, TileMode.Clamp, FilterMode.Linear, MipmapMode.None));
      g.save();
      g.scale(mw / pic.sw, mh / pic.sh);
      g.drawRect(src, down);
      g.restore();
      sm.flush();
      up.setShader(sm.makeImageSnapshot().makeShaderOptions(TileMode.Clamp, TileMode.Clamp, FilterMode.Nearest, MipmapMode.None));
      c.save();
      c.scale(ctx.w / mw, ctx.h / mh);
      c.drawRect(Skia.XYWHRect(0, 0, mw, mh), up);
      c.restore();
    },
  };
}

/**
 * AVS's interferences: the picture drawn several times round a circle and added together. With
 * `rgb` each copy keeps only one of red, green and blue, so where the copies meet the picture is
 * whole again and its edges split into colours. The copies are added over what is under the layer.
 */
function interferenceLayer(r: Reader, o: Json, path: string, size: VisualSize, depth: number): Layer {
  r.keys(o, path, ["type", "copies", "distance", "angle", "rgb", "alpha", "resolution", "layers"]);
  const copies = Math.round(r.num(o.copies, `${path}.copies`, 3, 2, 8));
  const distance = r.expr(o.distance, `${path}.distance`, [], "4 + pow(beat, 2)*28");
  const angle = r.expr(o.angle, `${path}.angle`, [], "time*0.8");
  const alpha = r.expr(o.alpha, `${path}.alpha`, [], 1);
  if (o.rgb !== undefined && typeof o.rgb !== "boolean") throw new PresetError(`${path}.rgb`, "expected true or false");
  const rgb = o.rgb !== false;
  const pic = pictureOf(r, o, path, size, depth, "interference");
  // one red, green or blue matrix per copy, and how many copies share its colour
  const ONLY = [0, 6, 12].map((d) => Array.from({ length: 20 }, (_, i) => (i === d || i === 18 ? 1 : 0)));
  const share = [0, 0, 0];
  for (let i = 0; i < copies; i++) share[i % 3]++;
  const paints = Array.from({ length: copies }, (_, i) => {
    const p = Skia.Paint();
    p.setBlendMode(BlendMode.Plus);
    if (rgb) p.setColorFilter(Skia.ColorFilter.MakeMatrix(ONLY[i % 3]));
    return p;
  });
  return {
    draw(c, f, s, ctx) {
      const img = pic.draw(f, s);
      if (!img) return;
      const a = Math.min(1, Math.max(0, alpha(s)));
      if (!(a > 0)) return;
      const d = (distance(s) || 0) * ctx.k, a0 = angle(s) || 0;
      const src = Skia.XYWHRect(0, 0, pic.sw, pic.sh);
      for (let i = 0; i < copies; i++) {
        const t = a0 + (i * 2 * Math.PI) / copies;
        paints[i].setAlphaf(a / (rgb ? share[i % 3] : copies));
        c.drawImageRect(img, src, Skia.XYWHRect(Math.cos(t) * d, Math.sin(t) * d, ctx.w, ctx.h), paints[i]);
      }
    },
  };
}

/**
 * AVS's dot plane: a flat grid of glowing dots seen from above at a slant, lifted by the music.
 * A new row of heights comes in at the front and the rows before it move back, so the plane
 * shows the last moments of the song as a landscape. Heights are the channels' levels (a bump
 * for each channel, across) or the mixed waveform.
 */
function dotPlaneLayer(r: Reader, o: Json, path: string): Layer {
  r.keys(o, path, ["type", "cols", "rows", "source", "speed", "height", "tilt", "turn", "size", "low", "high", "alpha"]);
  const cols = Math.round(r.num(o.cols, `${path}.cols`, 32, 4, LIMITS.planeGrid));
  const rows = Math.round(r.num(o.rows, `${path}.rows`, 32, 4, LIMITS.planeGrid));
  if (cols * rows > LIMITS.planeDots) throw new PresetError(`${path}.rows`, `cols × rows can be at most ${LIMITS.planeDots}`);
  const source = o.source ?? "channels";
  if (source !== "channels" && source !== "mix") throw new PresetError(`${path}.source`, 'expected "channels" or "mix"');
  const speed = r.expr(o.speed, `${path}.speed`, [], 14);
  const height = r.expr(o.height, `${path}.height`, [], 0.45);
  const tilt = r.expr(o.tilt, `${path}.tilt`, [], 0.55);
  const turn = r.expr(o.turn, `${path}.turn`, [], "time*0.12");
  const size = r.expr(o.size, `${path}.size`, [], 6);
  const alpha = r.expr(o.alpha, `${path}.alpha`, [], 1);
  const low = r.color(o.low, `${path}.low`, "#2b6cff");
  const high = r.color(o.high, `${path}.high`, "#ffd23f");
  if (low === "instrument" || high === "instrument") throw new PresetError(`${path}.${low === "instrument" ? "low" : "high"}`, 'expected a colour like "#ffffff"');
  // 8 dots from low to high (as heights grow), drawn once into one picture
  const LEVELS = 8;
  const rgbOf = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const lo = rgbOf(low), hi = rgbOf(high);
  const atlas = Skia.Surface.Make(64 * LEVELS, 64);
  let atlasImg: SkImage | null = null;
  if (atlas) {
    for (let l = 0; l < LEVELS; l++) {
      const t = l / (LEVELS - 1);
      const col = "#" + lo.map((v, i) => Math.round(v + (hi[i] - v) * t).toString(16).padStart(2, "0")).join("");
      const p = Skia.Paint();
      p.setShader(Skia.Shader.MakeRadialGradient({ x: l * 64 + 32, y: 32 }, 32, [Skia.Color("#ffffff"), Skia.Color(col), Skia.Color("rgba(0,0,0,0)")], [0, 0.25, 1], TileMode.Clamp));
      atlas.getCanvas().drawRect(Skia.XYWHRect(l * 64, 0, 64, 64), p);
    }
    atlas.flush();
    atlasImg = atlas.makeImageSnapshot();
  }
  // the heights, newest row first (a ring of rows); with "channels" 0..1, with "mix" -1..1
  const hts = new Float32Array(cols * rows);
  let head = 0, acc = 0;
  const fresh = new Float32Array(cols);
  const newRow = (f: VisualFrame) => {
    const chs = f.channels.length ? f.channels : [0];
    fresh.fill(0);
    if (source === "channels") {
      const n = chs.length;
      for (let j = 0; j < n; j++) {
        const v = Math.min(1, Math.max(0, f.vu[chs[j]] ?? 0));
        if (!(v > 0)) continue;
        const at = (j + 0.5) / n;
        for (let x = 0; x < cols; x++) {
          const u = ((x + 0.5) / cols - at) * n * 1.4;
          fresh[x] = Math.max(fresh[x], v * Math.exp(-u * u));
        }
      }
    } else {
      const g = 1 / Math.sqrt(chs.length);
      for (const ch of chs) {
        const sc = f.scopes[ch];
        if (!sc || sc.length < 2) continue;
        for (let x = 0; x < cols; x++) fresh[x] += (sc[Math.round((x / (cols - 1)) * (sc.length - 1))] ?? 0) * g;
      }
      for (let x = 0; x < cols; x++) fresh[x] = Math.max(-1, Math.min(1, fresh[x]));
    }
    head = (head + rows - 1) % rows;
    hts.set(fresh, head * cols);
  };
  const step = stepper();
  const dot = Skia.Paint();
  const N = cols * rows;
  const px = new Float32Array(N), py = new Float32Array(N), pd = new Float32Array(N), lv = new Uint8Array(N);
  const order = Array.from({ length: N }, (_, i) => i);
  const srcs: SkRect[] = [], xforms: SkRSXform[] = [], tints: SkColor[] = [];
  const D = 2.6;
  return {
    draw(c, f, s, ctx) {
      const dt = step(f);
      acc += Math.min(60, Math.max(0, speed(s) || 0)) * dt;
      if (acc >= 1) {
        // (a long pause brings in at most one screenful of rows)
        for (let k = Math.min(rows, Math.floor(acc)); k > 0; k--) newRow(f);
        acc -= Math.floor(acc);
      }
      const H = height(s) || 0, t = tilt(s) || 0, a = turn(s) || 0;
      const ct = Math.cos(t), st = Math.sin(t), ca = Math.cos(a), sa = Math.sin(a);
      const F = Math.min(ctx.w, ctx.h) * 0.9, cx = ctx.w / 2, cy = ctx.h / 2;
      const A = Math.min(1, Math.max(0, alpha(s)));
      const sz0 = Math.max(0, size(s) || 0) * ctx.k;
      if (!atlasImg || !(A > 0) || !(sz0 > 0)) return;
      for (let row = 0; row < rows; row++) {
        // the newest row at the front (Z = -1), older rows further back
        const Z = rows < 2 ? 0 : -1 + (2 * row) / (rows - 1);
        const base = ((head + row) % rows) * cols;
        for (let x = 0; x < cols; x++) {
          const X = -1 + (2 * x) / (cols - 1), i = row * cols + x;
          const v = hts[base + x], h = v * H;
          // turn round the middle, then tip towards the viewer
          const X2 = X * ca - Z * sa, Z2 = X * sa + Z * ca;
          const up = h * ct + Z2 * st, dep = Z2 * ct - h * st + D;
          px[i] = cx + (X2 * F) / dep;
          py[i] = cy - (up * F) / dep;
          pd[i] = dep;
          lv[i] = Math.min(LEVELS - 1, Math.max(0, Math.round(Math.abs(v) * (LEVELS - 1))));
        }
      }
      order.sort((p, q) => pd[q] - pd[p]);
      srcs.length = xforms.length = tints.length = 0;
      for (const i of order) {
        if (!(pd[i] > 0.2)) continue;
        const k = D / pd[i], sz = sz0 * k;
        // fog: the far dots fade
        const fog = Math.min(1, Math.max(0.15, 1.2 - (pd[i] - (D - 1.4)) / 2.8));
        srcs.push(Skia.XYWHRect(lv[i] * 64, 0, 64, 64));
        xforms.push(Skia.RSXform(sz / 64, 0, px[i] - sz / 2, py[i] - sz / 2));
        tints.push(Skia.Color(Float32Array.of(1, 1, 1, A * fog)));
      }
      if (srcs.length) c.drawAtlas(atlasImg, srcs, xforms, dot, BlendMode.Modulate, tints);
    },
  };
}

/** AVS's bump: the picture's brightness as heights, lit from one side by a moving light */
const BUMP_SKSL = `
uniform shader image;
uniform float2 light;
uniform float lightZ;
uniform float depth;
uniform float ambient;
uniform float shine;
uniform float reach;

float lum(float2 p) {
  float4 c = image.eval(p);
  return dot(c.rgb, float3(0.299, 0.587, 0.114));
}

half4 main(float2 p) {
  float dx = lum(p - float2(1, 0)) - lum(p + float2(1, 0));
  float dy = lum(p - float2(0, 1)) - lum(p + float2(0, 1));
  float3 n = normalize(float3(dx * depth, dy * depth, 1));
  float3 L = float3(light - p, lightZ);
  float d = length(L);
  L = L / d;
  float att = 1 / (1 + (d * d) / (reach * reach));
  float diff = max(dot(n, L), 0) * att;
  float3 H = normalize(L + float3(0, 0, 1));
  float spec = pow(max(dot(n, H), 0), 24) * shine * att;
  float4 c = image.eval(p);
  return half4(c.rgb * (ambient + diff * (1 - ambient)) + spec, 1);
}`;

/**
 * AVS's bump: the picture embossed and lit by a light that moves over it. Each pixel's slope
 * (the brightness of its neighbours) tilts it towards or away from the light, so bright shapes
 * stand out like relief. Worked out by a small shader on the picture's own surface. If the shader
 * cannot be made on the device, the picture is drawn as it is.
 */
function bumpLayer(r: Reader, o: Json, path: string, size: VisualSize, depth: number): Layer {
  r.keys(o, path, ["type", "x", "y", "height", "reach", "depth", "ambient", "shine", "resolution", "layers"]);
  const lx = r.expr(o.x, `${path}.x`, [], "0.5 + cos(time*0.7)*0.3");
  const ly = r.expr(o.y, `${path}.y`, [], "0.5 + sin(time*0.9)*0.3");
  const lz = r.expr(o.height, `${path}.height`, [], 0.2);
  const reach = r.expr(o.reach, `${path}.reach`, [], 0.6);
  const dep = r.expr(o.depth, `${path}.depth`, [], "4 + bassAtt*6");
  const ambient = r.expr(o.ambient, `${path}.ambient`, [], 0.3);
  const shine = r.expr(o.shine, `${path}.shine`, [], 0.5);
  const pic = pictureOf(r, o, path, size, depth, "bump");
  // (compiled when the preset is loaded; null where the device cannot)
  const effect = Skia.RuntimeEffect.Make(BUMP_SKSL);
  const plain = Skia.Paint();
  const shade = Skia.Paint();
  const clamp01 = (v: number) => Math.min(1, Math.max(0, Number.isFinite(v) ? v : 0));
  return {
    draw(c, f, s, ctx) {
      const img = pic.draw(f, s);
      if (!img) return;
      const src = Skia.XYWHRect(0, 0, pic.sw, pic.sh), view = Skia.XYWHRect(0, 0, ctx.w, ctx.h);
      if (!effect) {
        c.drawImageRect(img, src, view, plain);
        return;
      }
      const long = Math.max(pic.sw, pic.sh), short = Math.min(pic.sw, pic.sh);
      const fin = (v: number, d: number) => (Number.isFinite(v) ? v : d);
      const uniforms = [
        fin(lx(s), 0.5) * pic.sw, fin(ly(s), 0.5) * pic.sh,
        Math.max(1, fin(lz(s), 0.2) * short),
        Math.min(50, Math.max(0, fin(dep(s), 4))),
        clamp01(ambient(s)),
        Math.max(0, fin(shine(s), 0.5)),
        Math.max(1, fin(reach(s), 0.6) * long),
      ];
      shade.setShader(effect.makeShaderWithChildren(uniforms, [img.makeShaderOptions(TileMode.Clamp, TileMode.Clamp, FilterMode.Nearest, MipmapMode.None)]));
      // The shader is drawn straight onto the view, scaled from the picture's pixels, so the
      // screen's GPU works it out. (Drawn into an offscreen surface of its own, which is in memory,
      // the CPU worked out every pixel, every frame: far too slow with a 30-channel song.)
      c.save();
      c.scale(ctx.w / pic.sw, ctx.h / pic.sh);
      c.drawRect(src, shade);
      c.restore();
    },
  };
}

const LAYER_TYPES = ["clear", "fade", "gradient", "stars", "rings", "beams", "feedback", "perChannel", "ribbon", "points", "sparks", "rain", "waveform", "shape", "tint", "ripple", "starfield", "echo", "mosaic", "interference", "dotPlane", "bump"];

function readLayers(r: Reader, v: unknown, path: string, size: VisualSize, depth: number): Layer[] {
  if (!Array.isArray(v) || !v.length) throw new PresetError(path, "expected a list of at least one layer");
  if (v.length > LIMITS.layers) throw new PresetError(path, `at most ${LIMITS.layers} layers`);
  return v.map((lv, i) => {
    const lp = `${path}[${i}]`;
    const o0 = r.obj(lv, lp);
    // "blend": how the layer is laid over what is under it (every layer can have one)
    const { blend: b0, ...o } = o0;
    // (a tint colours what is under it by default)
    const blend = b0 === undefined && o.type === "tint" ? "color" : b0;
    if (blend !== undefined && (typeof blend !== "string" || !(blend in BLENDS))) throw new PresetError(`${lp}.blend`, `expected one of ${Object.keys(BLENDS).join(", ")}`);
    if (o.type === "tint") return tintLayer(r, o, lp, BLENDS[(blend as string | undefined) ?? "normal"]);
    const layer = readLayer(r, o, lp, size, depth);
    if (blend === undefined || blend === "normal") return layer;
    const paint = Skia.Paint();
    paint.setBlendMode(BLENDS[blend as string]);
    return {
      draw(c, f, s, ctx) {
        const lazy = lazyLayer(c, paint);
        layer.draw(lazy.canvas, f, s, ctx);
        lazy.end();
      },
    };
  });
}

/**
 * A canvas that opens a layer (saveLayer with the blend's paint) only when something is first
 * drawn: a layer that draws nothing this frame (no sparks, a flash at 0) costs no offscreen pass.
 * Calls before the first drawing (save, translate ...) wait and are played after the layer opens;
 * if nothing is drawn they are dropped (they change nothing).
 */
function lazyLayer(c: SkCanvas, paint: ReturnType<typeof Skia.Paint>) {
  let open = false;
  const waiting: [string, unknown[]][] = [];
  const canvas = new Proxy(c, {
    get(target, name) {
      const v = (target as any)[name];
      if (typeof v !== "function") return v;
      if (open) return v.bind(target);
      if (typeof name === "string" && name.startsWith("draw")) {
        return (...a: unknown[]) => {
          open = true;
          target.saveLayer(paint);
          for (const [n, args] of waiting) (target as any)[n](...args);
          return v.apply(target, a);
        };
      }
      return (...a: unknown[]) => void waiting.push([name as string, a]);
    },
  });
  return { canvas, end: () => open && c.restore() };
}

const BLENDS: Record<string, BlendMode> = {
  normal: BlendMode.SrcOver,
  additive: BlendMode.Plus,
  screen: BlendMode.Screen,
  multiply: BlendMode.Multiply,
  lighten: BlendMode.Lighten,
  darken: BlendMode.Darken,
  difference: BlendMode.Difference,
  exclusion: BlendMode.Exclusion,
  overlay: BlendMode.Overlay,
  softLight: BlendMode.SoftLight,
  hardLight: BlendMode.HardLight,
  colorDodge: BlendMode.ColorDodge,
  colorBurn: BlendMode.ColorBurn,
  hue: BlendMode.Hue,
  saturation: BlendMode.Saturation,
  color: BlendMode.Color,
  luminosity: BlendMode.Luminosity,
};

function readLayer(r: Reader, o: Json, lp: string, size: VisualSize, depth: number): Layer {
  {
    switch (o.type) {
      case "clear": return clearLayer(r, o, lp);
      case "fade": return fadeLayer(r, o, lp);
      case "feedback": return feedbackLayer(r, o, lp, size, depth);
      case "perChannel": return perChannelLayer(r, o, lp);
      case "points": return pointsLayer(r, o, lp);
      case "rain": return rainLayer(r, o, lp, size, depth);
      case "gradient": return gradientLayer(r, o, lp);
      case "stars": return starsLayer(r, o, lp);
      case "rings": return ringsLayer(r, o, lp);
      case "beams": return beamsLayer(r, o, lp);
      case "ribbon": return ribbonLayer(r, o, lp);
      case "sparks": return sparksLayer(r, o, lp);
      case "waveform": return waveformLayer(r, o, lp);
      case "shape": return shapeLayer(r, o, lp);
      case "tint": return tintLayer(r, o, lp, BLENDS.color);
      case "ripple": return rippleLayer(r, o, lp, size, depth);
      case "starfield": return starfieldLayer(r, o, lp);
      case "echo": return echoLayer(r, o, lp, size, depth);
      case "mosaic": return mosaicLayer(r, o, lp, size, depth);
      case "interference": return interferenceLayer(r, o, lp, size, depth);
      case "dotPlane": return dotPlaneLayer(r, o, lp);
      case "bump": return bumpLayer(r, o, lp, size, depth);
      default: throw new PresetError(`${lp}.type`, `expected one of ${LAYER_TYPES.join(", ")}`);
    }
  }
}

// ---------------------------------------------------------------------------------------------
// the preset as a module

type Var = { name: string; init: number; add?: Fn; set?: Fn };

/**
 * reads a preset (parsed JSON); throws PresetError, with the path of the field, if it is not valid.
 * A built-in preset keeps its id as it is; the user's get "preset:<id>" (so they never take the
 * place of a built-in one).
 */
export function loadPreset(json: unknown, opts: { builtin?: boolean } = {}): VisualModule {
  const r0 = new Reader([]);
  const o = r0.obj(json, "");
  r0.keys(o, "", ["featherplayVisual", "id", "name", "author", "license", "audio", "groups", "vars", "layers"]);
  if (o.featherplayVisual !== 1) throw new PresetError("featherplayVisual", "expected 1 (this file is not a Featherplay visual, or is a newer version)");
  let name: { ja: string; en: string };
  if (typeof o.name === "string" && o.name.trim()) name = { ja: o.name, en: o.name };
  else {
    const no = r0.obj(o.name, "name");
    r0.keys(no, "name", ["ja", "en"]);
    if (typeof no.ja !== "string" || typeof no.en !== "string") throw new PresetError("name", 'expected a text, or { "ja": …, "en": … }');
    name = { ja: no.ja, en: no.en };
  }
  if (o.id !== undefined && (typeof o.id !== "string" || !/^[a-z0-9][a-z0-9._-]{0,63}$/.test(o.id))) throw new PresetError("id", "letters a-z, digits, . _ - (up to 64)");
  // the bands' borders and smoothing ("audio"), and groups of instruments / channels ("groups")
  let bassBelow = 36, trebleFrom = 60, smoothing = 0.85, beatRows = 4, barRows = 16;
  if (o.audio !== undefined) {
    const ao = r0.obj(o.audio, "audio");
    r0.keys(ao, "audio", ["bassBelow", "trebleFrom", "smoothing", "beatRows", "barRows"]);
    bassBelow = r0.num(ao.bassBelow, "audio.bassBelow", 36, 0, 120);
    trebleFrom = r0.num(ao.trebleFrom, "audio.trebleFrom", 60, bassBelow, 120);
    smoothing = r0.num(ao.smoothing, "audio.smoothing", 0.85, 0, 0.999);
    beatRows = Math.round(r0.num(ao.beatRows, "audio.beatRows", 4, 1, 64));
    barRows = Math.round(r0.num(ao.barRows, "audio.barRows", beatRows * 4, beatRows, 256));
  }
  type Group = { name: string; ins: Set<number> | null; chs: Set<number> | null; kinds: Set<string> | null };
  const groups: Group[] = [];
  const names = [...GLOBAL, ...MUSIC, ...BEAT];
  if (o.groups !== undefined) {
    const go = r0.obj(o.groups, "groups");
    const entries = Object.entries(go);
    if (entries.length > 8) throw new PresetError("groups", "at most 8 groups");
    for (const [gn, spec] of entries) {
      const gp = `groups.${gn}`;
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(gn)) throw new PresetError("groups", `"${gn}" is not a valid name`);
      for (const nm of [gn, `${gn}Max`, `${gn}Hit`, `${gn}Att`]) if (names.includes(nm) || CHANNEL.includes(nm)) throw new PresetError("groups", `"${nm}" is already taken`);
      const so = r0.obj(spec, gp);
      r0.keys(so, gp, ["instruments", "channels", "kind"]);
      const list = (v: unknown, p: string) => {
        if (v === undefined) return null;
        if (!Array.isArray(v) || !v.length || v.length > 256 || !v.every((x) => Number.isInteger(x) && x >= 1 && x <= 256)) throw new PresetError(p, "expected a list of numbers 1..256 (as shown in the app)");
        return new Set(v as number[]);
      };
      const kindList = (v: unknown, p: string) => {
        if (v === undefined) return null;
        const a = typeof v === "string" ? [v] : v;
        if (!Array.isArray(a) || !a.length || !a.every((x) => (KINDS as readonly unknown[]).includes(x))) throw new PresetError(p, `expected one of ${KINDS.map((k) => `"${k}"`).join(", ")}, or a list of them`);
        return new Set(a as string[]);
      };
      const g = { name: gn, ins: list(so.instruments, `${gp}.instruments`), chs: list(so.channels, `${gp}.channels`), kinds: kindList(so.kind, `${gp}.kind`) };
      if (!g.ins && !g.chs && !g.kinds) throw new PresetError(gp, 'expected "instruments", "channels", "kind" or a mix');
      groups.push(g);
      names.push(gn, `${gn}Max`, `${gn}Hit`, `${gn}Att`);
    }
  }
  const vars: Var[] = [];
  if (o.vars !== undefined) {
    const vo = r0.obj(o.vars, "vars");
    const entries = Object.entries(vo);
    if (entries.length > LIMITS.vars) throw new PresetError("vars", `at most ${LIMITS.vars} variables`);
    for (const [vn] of entries) {
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(vn)) throw new PresetError("vars", `"${vn}" is not a valid name`);
      if ((names.includes(vn) && !BEAT.includes(vn)) || CHANNEL.includes(vn) || vars.some((v) => v.name === vn)) throw new PresetError("vars", `"${vn}" is already taken`);
      names.push(vn);
    }
    const r = new Reader(names);
    for (const [vn, spec] of entries) {
      const vp = `vars.${vn}`;
      const so = r.obj(spec, vp);
      r.keys(so, vp, ["init", "add", "set"]);
      if (so.add !== undefined && so.set !== undefined) throw new PresetError(vp, 'use "add" or "set", not both');
      vars.push({ name: vn, init: r.num(so.init, `${vp}.init`, 0, -1e9, 1e9), add: so.add !== undefined ? r.expr(so.add, `${vp}.add`) : undefined, set: so.set !== undefined ? r.expr(so.set, `${vp}.set`) : undefined });
    }
  }
  const reader = new Reader(names);
  for (const g of groups)
    reader.groups.set(g.name, (f, ch) => {
      const i = f.instrument[ch] ?? 0;
      return (!g.chs || g.chs.has(ch + 1)) && (!g.ins || g.ins.has(i)) && (!g.kinds || g.kinds.has(f.kinds?.[i - 1] ?? "other"));
    });
  const build = (size: VisualSize) => readLayers(reader, o.layers, "layers", size, 0);
  build({ w: 400, h: 400, scale: 1 }); // every error now, not when it is first drawn

  const slug = name.en.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "visual";
  const id = opts.builtin ? ((o.id as string | undefined) ?? slug) : `preset:${(o.id as string | undefined) ?? slug}`;
  return {
    id,
    name,
    create(size: VisualSize): VisualState {
      const layers = build(size);
      const s: Scope = {};
      // each variable's own value (one named like a beat value would otherwise read that instead)
      const own: Record<string, number> = {};
      for (const v of vars) s[v.name] = own[v.name] = v.init;
      let lastRow = -1, lastOrder = -1, rowStart = 0, beatStart = -1e9, barStart = -1e9;
      const beat = (f: VisualFrame) => {
        const speed = f.speed && f.speed > 0 ? f.speed : 6, bpm = f.bpm && f.bpm >= 32 ? f.bpm : 125;
        // a row lasts `speed` ticks, a tick 2.5 / bpm seconds
        const rowTime = (speed * 2.5) / bpm;
        if (f.row !== lastRow || f.order !== lastOrder) {
          const jump = f.order !== lastOrder;
          if (jump || Math.floor(f.row / beatRows) !== Math.floor(lastRow / beatRows)) beatStart = f.time;
          if (jump || Math.floor(f.row / barRows) !== Math.floor(lastRow / barRows)) barStart = f.time;
          rowStart = f.time;
          lastRow = f.row;
          lastOrder = f.order;
        }
        const inRow = Math.min(1, (f.time - rowStart) / rowTime);
        s.rowTime = rowTime;
        s.beat = Math.max(0, 1 - (f.time - beatStart) / (beatRows * rowTime));
        s.bar = Math.max(0, 1 - (f.time - barStart) / (barRows * rowTime));
        s.beatPhase = Math.min(1, ((f.row % beatRows) + inRow) / beatRows);
        s.barPhase = Math.min(1, ((f.row % barRows) + inRow) / barRows);
      };
      let lastTime = -1;
      const ctx: Ctx = { w: size.w, h: size.h, k: 1 };
      const lastPitch: number[] = [];
      const att = { bass: 0, mid: 0, treble: 0 } as Record<string, number>;
      const gAtt: number[] = groups.map(() => 0);
      const music = (f: VisualFrame) => {
        f.notes.forEach((n) => (lastPitch[n.ch] = n.pitch));
        const sum = { bass: 0, mid: 0, treble: 0 } as Record<string, number>;
        const max = { bass: 0, mid: 0, treble: 0 } as Record<string, number>;
        let sq = 0, peak = 0;
        for (const ch of f.channels) {
          const v = f.vu[ch] ?? 0;
          const p = lastPitch[ch];
          const band = p === undefined ? null : p < bassBelow ? "bass" : p < trebleFrom ? "mid" : "treble";
          if (band) {
            sum[band] += v;
            max[band] = Math.max(max[band], v);
          }
          sq += v * v;
          peak = Math.max(peak, v);
        }
        const n = Math.max(1, f.channels.length);
        const k = 1 - Math.pow(smoothing, s.dt * 60);
        for (const b of ["bass", "mid", "treble"]) {
          s[b] = sum[b];
          s[`${b}Avg`] = sum[b] / n;
          s[`${b}Max`] = max[b];
          att[b] += (sum[b] - att[b]) * k;
          s[`${b}Att`] = att[b];
        }
        s.rms = Math.sqrt(sq / n);
        s.peak = peak;
        groups.forEach((g, gi) => {
          let total = 0, gmax = 0, hit = 0;
          const insOk = (i: number) => (!g.ins || g.ins.has(i)) && (!g.kinds || g.kinds.has(f.kinds?.[i - 1] ?? "other"));
          const inGroup = (ch: number) => (!g.chs || g.chs.has(ch + 1)) && insOk(f.instrument[ch] ?? 0);
          for (const ch of f.channels) if (inGroup(ch)) {
            const v = f.vu[ch] ?? 0;
            total += v;
            gmax = Math.max(gmax, v);
          }
          for (const nt of f.notes) if ((!g.chs || g.chs.has(nt.ch + 1)) && insOk(nt.ins || (f.instrument[nt.ch] ?? 0))) hit++;
          gAtt[gi] += (total - gAtt[gi]) * k;
          s[g.name] = total;
          s[`${g.name}Max`] = gmax;
          s[`${g.name}Hit`] = hit;
          s[`${g.name}Att`] = gAtt[gi];
        });
      };
      return {
        draw(c, f) {
          s.time = f.time;
          s.dt = lastTime < 0 ? 1 / 60 : Math.min(0.1, Math.max(0, f.time - lastTime));
          lastTime = f.time;
          s.energy = f.energy;
          s.channels = f.channels.length;
          s.order = f.order;
          s.row = f.row;
          s.notes = f.notes.length;
          s.lowNote = f.notes.some((n) => n.pitch < 40) ? 1 : 0;
          s.w = size.w;
          s.h = size.h;
          music(f);
          beat(f);
          for (const v of vars) {
            s[v.name] = own[v.name];
            s[v.name] = own[v.name] = v.set ? v.set(s) : own[v.name] + (v.add ? v.add(s) : 0);
          }
          for (const l of layers) l.draw(c, f, s, ctx);
        },
      };
    },
  };
}
