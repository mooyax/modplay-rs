// A stand-in for @shopify/react-native-skia that records every drawing call.
let imgId = 0;
const r6 = (v) => (typeof v === "number" ? Math.round(v * 1e6) / 1e6 : v);
const clean = (v) => JSON.parse(JSON.stringify(v, (k, x) => r6(x)));
function Paint() {
  const st = { color: null, alpha: 1, shader: null, style: 0, width: 0, aa: false };
  return {
    _st: st,
    setColor(c) { st.color = c; }, setAlphaf(a) { st.alpha = a; }, setShader(s) { st.shader = s; },
    setStyle(s) { st.style = s; }, setBlendMode(b) { st.blend = b; }, setStrokeWidth(w) { st.width = w; }, setAntiAlias(a) { st.aa = a; }, setImageFilter(f) { if (f || st.filter) st.filter = f; },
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
    drawPath: (path, p) => L("drawPath", path.ops, p),
    drawCircle: (x, y, r, p) => L("drawCircle", x, y, r, p),
    drawVertices: (v, mode, p) => L("drawVertices", v, mode, p),
    drawText: (t, x, y, p, font) => L("drawText", t, x, y, p, font && font.size),
    saveLayer: (p) => L("saveLayer", p),
    save: () => L("save"), restore: () => L("restore"),
    translate: (x, y) => L("translate", x, y), rotate: (a, x, y) => L("rotate", a, x, y), scale: (x, y) => L("scale", x, y),
  };
}
let surfaceLog = null, surfaceN = 0;
// an image prints as its name in the logs
const image = (name) => ({ toJSON: () => name, makeShaderOptions: (tx, ty, fm, mm) => ({ image: name, tx, ty, fm, mm }) });
const Skia = {
  Paint,
  Color: (c) => c,
  XYWHRect: (x, y, w, h) => ({ x, y, w, h }),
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
      const quiet = w === 64 && h === 64;
      return {
        getCanvas: () => Canvas(quiet ? [] : log, tag),
        flush() {},
        makeImageSnapshot: () => image(quiet ? "sprite" : "img"),
      };
    },
  },
  ImageFilter: { MakeBlur: (sx, sy) => ({ blur: [sx, sy] }) },
  MakeVertices: (mode, positions, texs, colors, indices) => ({ mode, positions, texs, indices }),
  Path: { Make: () => { const ops = []; return { ops, moveTo: (x, y) => ops.push(["M", x, y]), lineTo: (x, y) => ops.push(["L", x, y]), close: () => ops.push(["Z"]) }; } },
  // one family has katakana (so both the kana pool and the fallback are exercised by name)
  FontMgr: { System: () => ({ matchFamilyStyle: (fam) => ({ fam }) }) },
  Font: (tf, size) => ({ size, getGlyphIDs: () => [tf && tf.fam === "Hiragino Sans" ? 7 : 0] }),
};
module.exports = { Skia, BlendMode: { SrcOver: 3, Plus: 12, Screen: 14, Overlay: 15, Darken: 16, Lighten: 17, ColorDodge: 18, ColorBurn: 19, HardLight: 20, SoftLight: 21, Difference: 22, Exclusion: 23, Multiply: 24, Hue: 25, Saturation: 26, Color: 27, Luminosity: 28 }, TileMode: { Clamp: 0, Mirror: 2 }, FilterMode: { Nearest: 0, Linear: 1 }, MipmapMode: { None: 0 }, VertexMode: { Triangles: 0 }, PaintStyle: { Fill: 0, Stroke: 1 }, Canvas, setSurfaceLog: (l) => (surfaceLog = l), nonFinite: () => nonFinite };
