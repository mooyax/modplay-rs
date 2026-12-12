// A stand-in for @shopify/react-native-skia that records every drawing call.
let imgId = 0;
const r6 = (v) => (typeof v === "number" ? Math.round(v * 1e6) / 1e6 : v);
const clean = (v) => JSON.parse(JSON.stringify(v, (k, x) => r6(x)));
// (alphas are kept as 32-bit floats, as Skia keeps them: a ball's alpha also travels as a
// Float32Array colour in drawAtlas)
function Paint() {
  const st = { color: null, alpha: 1, shader: null, style: 0, width: 0, aa: false };
  return {
    _st: st,
    setColor(c) { st.color = c; }, setAlphaf(a) { st.alpha = Math.fround(a); }, setShader(s) { st.shader = s; },
    setStyle(s) { st.style = s; }, setBlendMode(b) { st.blend = b; }, setStrokeWidth(w) { st.width = w; }, setAntiAlias(a) { st.aa = a; }, setStrokeCap(c) { st.cap = c; }, setColorFilter(f) { st.colorFilter = f; }, setImageFilter(f) { if (f || st.filter) st.filter = f; },
  };
}
// drawing calls that carried a number that is not finite (NaN, Infinity), counted before the
// logs round them away (JSON prints them as null)
let nonFinite = 0;
const finite = (v, d = 0) => (typeof v === "number" ? Number.isFinite(v) : v && typeof v === "object" && d < 5 ? Object.values(v._st || v).every((x) => finite(x, d + 1)) : true);
function Canvas(log, tag) {
  const L = (op, ...a) => {
    if (!finite(a)) nonFinite++;
    log.push(clean([tag, op, ...a.map((x) => (x && x._st ? { ...x._st } : x))]));
  };
  return {
    drawColor: (c) => L("drawColor", c),
    drawRect: (r, p) => L("drawRect", r, p),
    drawImage: (img, x, y, p) => L("drawImage", img, x, y, p),
    drawImageRect: (img, s, d, p) => L("drawImageRect", img, s, d, p),
    // the balls of a points layer come from one atlas in one call: logged as one drawImageRect
    // of a "sprite" each (the old code versions drew them so), the white colour's alpha as the
    // paint's
    drawAtlas: (img, srcs, xf, p, mode, colors) => {
      atlasCalls++;
      srcs.forEach((s, i) => L("drawImageRect", "sprite", { x: 0, y: 0, w: s.w, h: s.h }, { x: xf[i].tx, y: xf[i].ty, w: s.w * xf[i].scos, h: s.h * xf[i].scos }, { ...p._st, alpha: colors ? colors[i][3] : p._st.alpha }));
    },
    clear: (col) => L("clear", col),
    drawPath: (path, p) => L("drawPath", path.ops, p),
    drawCircle: (x, y, r, p) => L("drawCircle", x, y, r, p),
    drawVertices: (v, mode, p) => L("drawVertices", v, mode, p),
    drawText: (t, x, y, p, font) => L("drawText", t, x, y, p, font && font.size),
    saveLayer: (p) => L("saveLayer", p),
    save: () => L("save"), restore: () => L("restore"),
    translate: (x, y) => L("translate", x, y), rotate: (a, x, y) => L("rotate", a, x, y), scale: (x, y) => L("scale", x, y),
  };
}
let runtimeEffects = true;
let surfaceLog = null, surfaceN = 0, atlasCalls = 0;
// an image prints as its name in the logs
const image = (name) => ({ toJSON: () => name, makeShaderOptions: (tx, ty, fm, mm) => ({ image: name, tx, ty, fm, mm }) });
const Skia = {
  Paint,
  Color: (c) => c,
  XYWHRect: (x, y, w, h) => ({ x, y, w, h }),
  RSXform: (scos, ssin, tx, ty) => ({ scos, ssin, tx, ty }),
  Shader: {
    MakeLinearGradient: (a, b, cols, pos, tm) => ({ lin: [a, b, cols, pos, tm] }),
    MakeRadialGradient: (c, r, cols, pos, tm) => ({ rad: [c, r, cols, pos, tm] }),
  },
  Surface: {
    Make: (w, h) => {
      const tag = "S" + w + "x" + h;
      const log = surfaceLog;
      // sprite surfaces (64x64) are made lazily in a different order by the two versions;
      // their content is checked by the sprite's identity instead
      const quiet = (w === 64 && h === 64) || (w === 512 && h === 512);
      return {
        getCanvas: () => Canvas(quiet ? [] : log, tag),
        flush() {},
        makeImageSnapshot: () => image(quiet ? "sprite" : "img"),
      };
    },
  },
  RuntimeEffect: { Make: (src) => (runtimeEffects ? { src, makeShaderWithChildren: (u, ch) => ({ runtime: true, uniforms: [...u], children: ch }) } : null) },
  ColorFilter: { MakeMatrix: (m) => ({ matrix: [...m] }) },
  ImageFilter: { MakeBlur: (sx, sy) => ({ blur: [sx, sy] }) },
  MakeVertices: (mode, positions, texs, colors, indices) => ({ mode, positions, texs, colors, indices }),
  Path: { Make: () => { const ops = []; return { ops, moveTo: (x, y) => ops.push(["M", x, y]), lineTo: (x, y) => ops.push(["L", x, y]), close: () => ops.push(["Z"]) }; } },
  // one family has katakana (so both the kana pool and the fallback are exercised by name)
  FontMgr: { System: () => ({ matchFamilyStyle: (fam) => ({ fam }) }) },
  Font: (tf, size) => ({ size, getGlyphIDs: () => [tf && tf.fam === "Hiragino Sans" ? 7 : 0] }),
};
module.exports = { Skia, BlendMode: { Modulate: 13, SrcOver: 3, Plus: 12, Screen: 14, Overlay: 15, Darken: 16, Lighten: 17, ColorDodge: 18, ColorBurn: 19, HardLight: 20, SoftLight: 21, Difference: 22, Exclusion: 23, Multiply: 24, Hue: 25, Saturation: 26, Color: 27, Luminosity: 28 }, TileMode: { Clamp: 0, Mirror: 2 }, FilterMode: { Nearest: 0, Linear: 1 }, MipmapMode: { None: 0 }, VertexMode: { Triangles: 0 }, PaintStyle: { Fill: 0, Stroke: 1 }, StrokeCap: { Butt: 0, Round: 1, Square: 2 }, Canvas, setSurfaceLog: (l) => (surfaceLog = l), setRuntimeEffects: (on) => (runtimeEffects = on), nonFinite: () => nonFinite, atlasCalls: () => atlasCalls };
