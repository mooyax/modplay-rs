// Visual presets: a visual written as data (JSON) instead of code. A preset is a list of
// layers drawn in order; their numbers can be expressions (see expr.ts) of the song's state:
// the time, the overall level, each channel's level and notes, the song position. The heavy
// work (feedback, sprites, 3-D points) is done by the layers here, so a preset only
// describes, and loading one can never run code. See docs/visual-presets.md for the format.
import { PaintStyle, Skia, TileMode, type SkCanvas, type SkImage } from "@shopify/react-native-skia";
import { HEX, KANA, pickFont } from "../glyphs";
import { insColor, type VisualFrame, type VisualModule, type VisualSize, type VisualState } from "../types";
import { compile, ExprError, type Fn, type Scope } from "./expr";

export class PresetError extends Error {
  constructor(public path: string, message: string) {
    super(path ? `${path}: ${message}` : message);
  }
}

const LIMITS = { layers: 16, vars: 32, shapes: 16, lets: 16, points: 512 };

/** names every expression may use */
const GLOBAL = ["time", "dt", "energy", "channels", "order", "row", "notes", "lowNote", "w", "h"];
/** added for the expressions of a channel (perChannel layers, and the per-point values of points) */
const CHANNEL = ["i", "ch", "vu", "flash", "ins", "pitch"];

type Json = Record<string, unknown>;
type Ctx = { w: number; h: number; k: number };

type Layer = {
  draw(c: SkCanvas, f: VisualFrame, s: Scope, ctx: Ctx): void;
};

// ---------------------------------------------------------------------------------------------
// reading the JSON

class Reader {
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
  r.keys(o, path, ["type", "zoom", "rotate", "keep", "fade", "resolution", "layers"]);
  const zoom = r.expr(o.zoom, `${path}.zoom`, [], 1);
  const rotate = r.expr(o.rotate, `${path}.rotate`, [], 0);
  const keep = r.expr(o.keep, `${path}.keep`, [], 0.93);
  const fadeA = r.expr(o.fade, `${path}.fade`, [], 0.06);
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
  return {
    draw(c, f, s, ctx) {
      if (!surface) return;
      const g = surface.getCanvas();
      if (last) {
        const z = zoom(s);
        g.save();
        g.translate(sw / 2, sh / 2);
        g.rotate(rotate(s) * (180 / Math.PI), 0, 0);
        g.scale(z, z);
        g.translate(-sw / 2, -sh / 2);
        g.drawColor(Skia.Color("#000000"));
        back.setAlphaf(Math.min(1, Math.max(0, keep(s))));
        g.drawImage(last, 0, 0, back);
        g.restore();
      } else g.drawColor(Skia.Color("#000000"));
      fade.setAlphaf(Math.min(1, Math.max(0, fadeA(s))));
      g.drawRect(Skia.XYWHRect(0, 0, sw, sh), fade);
      for (const l of children) l.draw(g, f, s, inner);
      surface.flush();
      last = surface.makeImageSnapshot();
      c.drawImageRect(last, Skia.XYWHRect(0, 0, sw, sh), Skia.XYWHRect(0, 0, ctx.w, ctx.h), blit);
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

type Shape = { lets: [string, Fn][]; x: Fn; y: Fn; z: Fn };

/**
 * A cloud of glowing 3-D points ("bobs"). Each shape places point i of n with x, y, z
 * expressions (about -1..1); the cloud morphs to another shape on a new song position,
 * turns, and draws back to front with perspective.
 */
function pointsLayer(r: Reader, o: Json, path: string): Layer {
  r.keys(o, path, ["type", "count", "channel", "shapes", "morph", "flash", "spread", "rotate", "radius", "size", "color", "sprite"]);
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
  if (o.sprite !== undefined && o.sprite !== "glow") throw new PresetError(`${path}.sprite`, 'expected "glow"');

  const sprites: Record<string, SkImage | null> = {};
  const sprite = (col: string) => {
    if (col in sprites) return sprites[col];
    const sf = Skia.Surface.Make(64, 64);
    if (!sf) return (sprites[col] = null);
    const p = Skia.Paint();
    p.setShader(Skia.Shader.MakeRadialGradient({ x: 26, y: 26 }, 32, [Skia.Color("#ffffff"), Skia.Color(col), Skia.Color("rgba(0,0,0,0)")], [0, 0.3, 1], TileMode.Clamp));
    sf.getCanvas().drawRect(Skia.XYWHRect(0, 0, 64, 64), p);
    sf.flush();
    return (sprites[col] = sf.makeImageSnapshot());
  };
  const ball = Skia.Paint();
  const src = Skia.XYWHRect(0, 0, 64, 64);
  let from = 0, to = 0, m = 1, lastOrder = -1;
  const pts = Array.from({ length: N }, () => ({ x: 0, y: 0, z: 0, ch: 0 }));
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
      for (const p of order) {
        const img = sprite(colorOf(color, f.instrument[p.ch] ?? 0));
        if (!img) continue;
        s.ch = p.ch;
        s.vu = f.vu[p.ch] ?? 0;
        s.flash = fl[p.ch] ?? 0;
        s.ins = f.instrument[p.ch] ?? 0;
        const k = 1.6 / (2.4 - p.z), sz = size(s) * k * unit;
        ball.setAlphaf(Math.min(1, 0.5 + k * 0.35));
        c.drawImageRect(img, src, Skia.XYWHRect(ctx.w / 2 + p.x * R * k - sz / 2, ctx.h / 2 + p.y * R * k - sz / 2, sz, sz), ball);
      }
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

function readLayers(r: Reader, v: unknown, path: string, size: VisualSize, depth: number): Layer[] {
  if (!Array.isArray(v) || !v.length) throw new PresetError(path, "expected a list of at least one layer");
  if (v.length > LIMITS.layers) throw new PresetError(path, `at most ${LIMITS.layers} layers`);
  return v.map((lv, i) => {
    const lp = `${path}[${i}]`;
    const o = r.obj(lv, lp);
    switch (o.type) {
      case "clear": return clearLayer(r, o, lp);
      case "fade": return fadeLayer(r, o, lp);
      case "feedback": return feedbackLayer(r, o, lp, size, depth);
      case "perChannel": return perChannelLayer(r, o, lp);
      case "points": return pointsLayer(r, o, lp);
      case "rain": return rainLayer(r, o, lp, size, depth);
      default: throw new PresetError(`${lp}.type`, 'expected "clear", "fade", "feedback", "perChannel", "points" or "rain"');
    }
  });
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
  r0.keys(o, "", ["featherplayVisual", "id", "name", "author", "license", "vars", "layers"]);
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
  const vars: Var[] = [];
  const names = [...GLOBAL];
  if (o.vars !== undefined) {
    const vo = r0.obj(o.vars, "vars");
    const entries = Object.entries(vo);
    if (entries.length > LIMITS.vars) throw new PresetError("vars", `at most ${LIMITS.vars} variables`);
    for (const [vn] of entries) {
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(vn)) throw new PresetError("vars", `"${vn}" is not a valid name`);
      if (names.includes(vn) || CHANNEL.includes(vn)) throw new PresetError("vars", `"${vn}" is already taken`);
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
      for (const v of vars) s[v.name] = v.init;
      let lastTime = -1;
      const ctx: Ctx = { w: size.w, h: size.h, k: 1 };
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
          for (const v of vars) s[v.name] = v.set ? v.set(s) : s[v.name] + (v.add ? v.add(s) : 0);
          for (const l of layers) l.draw(c, f, s, ctx);
        },
      };
    },
  };
}
