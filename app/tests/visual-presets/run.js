// Tests of the visual presets (node tests/visual-presets/run.js, from app/):
// - the calculator (expr.ts): results, and that unknown names and functions are refused
// - preset errors name the field that is wrong
// - the JSON versions of copper, bobs and milk make exactly the same drawing calls as the code
//   versions (with a stand-in for Skia that records every call), over many frames, two
//   channel counts and two view sizes
// - speed of bobs.json with 64 channels
// It compiles the sources with tsc into a temporary folder first.
const { execFileSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const here = __dirname;
const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "presets-"));
execFileSync(process.execPath, [require.resolve("typescript/bin/tsc"), "-p", path.join(here, "tsconfig.json"), "--outDir", outDir], { stdio: "inherit" });
// (the app's sources land under src/, the code versions of the old visuals under tests/...)
const out = (p) => path.join(outDir, p.startsWith("reference/") ? path.join("tests/visual-presets", p) : path.join("src", p));
const Module = require("module");
const fake = require(path.join(here, "fake-skia.js"));
const orig = Module._resolveFilename;
Module._resolveFilename = function (req, ...a) {
  if (req === "@shopify/react-native-skia") return path.join(here, "fake-skia.js");
  if (req === "react-native") return path.join(here, "fake-react-native.js");
  return orig.call(this, req, ...a);
};
const { loadPreset, PresetError } = require(out("visuals/preset/preset.js"));
const { compile } = require(out("visuals/preset/expr.js"));
const assert = require("assert");
const P = (f) => require(path.join(here, "../../src/visuals/presets", f));

// ---- the calculator
const E = (src, s = {}, names = Object.keys(s)) => compile(src, names)(s);
assert.strictEqual(E("1 + 2*3"), 7);
assert.strictEqual(E("-(2+3)*2"), -10);
assert.strictEqual(E("2 - 3 - 4"), -5);
assert.strictEqual(E("8/2/2"), 2);
assert.strictEqual(E("mod(-1, 4)"), 3);
assert.strictEqual(E("if(x > 1, 10, 20)", { x: 2 }), 10);
assert.strictEqual(E("x > 1 ? 10 : 20", { x: 0 }), 20);
assert.strictEqual(E("1/0"), 0);
assert.strictEqual(E("sqrt(-1)"), 0);
assert.strictEqual(E("max(1, 5, 3)"), 5);
assert.strictEqual(E("!0 && 1"), 1);
assert.strictEqual(E("pi"), Math.PI);
assert.strictEqual(E("1e3 + .5"), 1000.5);
assert.strictEqual(E(3), 3);
for (const [src, msg] of [["foo + 1", 'unknown name "foo"'], ["eval(1)", 'unknown function "eval"'], ["1 +", "unexpected end"], ["(1", 'expected ")"'], ["sin(1, 2)", "sin needs 1 value"], ["1 2", 'unexpected "2"'], ["'a'", "unexpected \"'\""], ["", "empty expression"], ["constructor", 'unknown name "constructor"'], ["__proto__", 'unknown name "__proto__"']]) {
  assert.throws(() => compile(src, []), (e) => e.message.includes(msg), src);
}

// ---- preset errors name the field
const bad = (j, msg) => assert.throws(() => loadPreset(j), (e) => e instanceof PresetError && e.message.includes(msg), msg);
bad({}, "featherplayVisual");
bad({ featherplayVisual: 1, name: "x", layers: [{ type: "laser" }] }, "layers[0].type");
bad({ featherplayVisual: 1, name: "x", layers: [{ type: "fade", alpha: "vu +" }] }, "layers[0].alpha");
bad({ featherplayVisual: 1, name: "x", layers: [{ type: "fade", alpha: 1, glow: 2 }] }, 'unknown field "glow"');
bad({ featherplayVisual: 1, name: "x", layers: [{ type: "points", shapes: [{ x: "q" }] }] }, 'layers[0].shapes[0].x: unknown name "q"');
bad({ featherplayVisual: 1, name: "x", layers: [{ type: "feedback", layers: [{ type: "feedback", layers: [{ type: "clear" }] }] }] }, "cannot be inside");
bad({ featherplayVisual: 1, name: "x", vars: { time: {} }, layers: [{ type: "clear" }] }, "already taken");

// ---- music values, groups and blend
{
  const probe = loadPreset({
    featherplayVisual: 1, name: "probe",
    audio: { bassBelow: 36, trebleFrom: 60 },
    groups: { drums: { instruments: [3] }, lead: { channels: [2] } },
    vars: { seen: { set: "bass*1000000 + mid*10000 + treble*100 + drumsHit*10 + leadMax" } },
    layers: [{ type: "fade", alpha: "seen", blend: "additive" }],
  });
  const log = [];
  fake.setSurfaceLog(log);
  const st = probe.create({ w: 100, h: 100, scale: 1 });
  const c = fake.Canvas(log, "screen");
  const base = { time: 0, scopes: [], rows: [], energy: 0, channels: [0, 1, 2], order: 0, row: 0, title: "" };
  // ch0 low (bass, vu .5), ch1 middle (mid, vu .25, the "lead" channel 2), ch2 high (treble, vu .125, instrument 3 = drums)
  st.draw(c, { ...base, notes: [{ ch: 0, ins: 1, pitch: 24 }, { ch: 1, ins: 2, pitch: 48 }, { ch: 2, ins: 3, pitch: 72 }], vu: [0.5, 0.25, 0.125], instrument: [1, 2, 3] });
  const fadeCall = log.find((l) => l[1] === "drawRect");
  assert.ok(log.some((l) => l[1] === "saveLayer" && l[2].blend === 12), "additive blend layer");
  // the fade's alpha is clamped to 1, so check the values through a second preset with each alone
  const one = (expr) => {
    const p = loadPreset({ featherplayVisual: 1, name: "x", groups: { drums: { instruments: [3] }, lead: { channels: [2] } }, layers: [{ type: "fade", alpha: expr }] });
    const l2 = []; fake.setSurfaceLog(l2);
    const s2 = p.create({ w: 100, h: 100, scale: 1 }); const c2 = fake.Canvas(l2, "s");
    s2.draw(c2, { ...base, notes: [{ ch: 0, ins: 1, pitch: 24 }, { ch: 1, ins: 2, pitch: 48 }, { ch: 2, ins: 3, pitch: 72 }], vu: [0.5, 0.25, 0.125], instrument: [1, 2, 3] });
    return l2.find((l) => l[1] === "drawRect")[3].alpha;
  };
  assert.strictEqual(one("bass"), 0.5);
  assert.strictEqual(one("mid"), 0.25);
  assert.strictEqual(one("treble"), 0.125);
  assert.strictEqual(one("bassAvg*3"), 0.5);
  assert.strictEqual(one("peak"), 0.5);
  assert.strictEqual(one("drumsHit"), 1);
  assert.strictEqual(one("drums"), 0.125);
  assert.strictEqual(one("leadMax"), 0.25);
  assert.ok(one("bassAtt") > 0 && one("bassAtt") < 0.5, "smoothed");
  assert.ok(Math.abs(one("rms") - Math.sqrt((0.25 + 0.0625 + 0.015625) / 3)) < 1e-6);
  bad({ featherplayVisual: 1, name: "x", layers: [{ type: "fade", alpha: 1, blend: "glow" }] }, "layers[0].blend");
  bad({ featherplayVisual: 1, name: "x", groups: { bass: { channels: [1] } }, layers: [{ type: "clear" }] }, "already taken");
  console.log("ok music values, groups, blend");

  // groups by kind: ch0 plays instrument 1 (bass), ch1 instrument 2 (lead), ch2 instrument 3 (drums)
  const byKind = (expr, kinds) => {
    const p = loadPreset({ featherplayVisual: 1, name: "x", groups: { kick: { kind: "drums" }, tune: { kind: ["bass", "lead"] }, low: { kind: "bass", channels: [2] } }, layers: [{ type: "fade", alpha: expr }] });
    const l2 = []; fake.setSurfaceLog(l2);
    const s2 = p.create({ w: 100, h: 100, scale: 1 }); const c2 = fake.Canvas(l2, "s");
    s2.draw(c2, { ...base, notes: [{ ch: 0, ins: 1, pitch: 24 }, { ch: 1, ins: 2, pitch: 48 }, { ch: 2, ins: 3, pitch: 72 }], vu: [0.5, 0.25, 0.125], instrument: [1, 2, 3], kinds });
    return l2.find((l) => l[1] === "drawRect")[3].alpha;
  };
  const kinds = ["bass", "lead", "drums"];
  assert.strictEqual(byKind("kick", kinds), 0.125);
  assert.strictEqual(byKind("kickHit", kinds), 1);
  assert.strictEqual(byKind("tune", kinds), 0.75);
  assert.strictEqual(byKind("tuneMax", kinds), 0.5);
  assert.strictEqual(byKind("low + 0.01", kinds), 0.01); // the bass is not on channel 2
  assert.strictEqual(byKind("kick + 0.01", undefined), 0.01); // no kinds: "other"
  bad({ featherplayVisual: 1, name: "x", groups: { g: { kind: "drum" } }, layers: [{ type: "clear" }] }, "groups.g.kind");
  bad({ featherplayVisual: 1, name: "x", groups: { g: {} }, layers: [{ type: "clear" }] }, '"kind"');
  console.log("ok groups by kind");
}

// ---- feedback warp: a grid whose points say where their picture comes from
{
  const frame = { time: 0, scopes: [], rows: [], energy: 0, channels: [0], order: 0, row: 0, title: "", notes: [], vu: [0], instrument: [0] };
  // the vertices drawn on the 2nd frame (the 1st has no last frame yet)
  const verts = (warp, extra = {}) => {
    const p = loadPreset({ featherplayVisual: 1, name: "x", layers: [{ type: "feedback", resolution: 200, warp, ...extra, layers: [{ type: "clear" }] }] });
    const log = []; fake.setSurfaceLog(log);
    const st = p.create({ w: 200, h: 100, scale: 1 });
    const c = fake.Canvas([], "s");
    st.draw(c, frame);
    st.draw(c, frame);
    const v = log.filter((l) => l[1] === "drawVertices");
    assert.strictEqual(v.length, 1);
    return v[0];
  };
  const near = (a, b) => Math.abs(a - b) < 1e-6;
  // still: every point takes its own spot
  let [, , v, , paint] = verts({ grid: 4 });
  assert.strictEqual(v.positions.length, 5 * 3); // 4 columns, 2 rows (square cells on 200x100)
  assert.strictEqual(v.indices.length, 4 * 2 * 6);
  assert.ok(v.texs.every((t, i) => near(t.x, v.positions[i].x) && near(t.y, v.positions[i].y)));
  assert.strictEqual(paint.shader.image, "img");
  assert.strictEqual(paint.alpha, 0.93); // keep
  // dx moves the picture right: each point takes from further left
  [, , v] = verts({ grid: 4, dx: 0.1 });
  assert.ok(v.texs.every((t, i) => near(t.x, v.positions[i].x - 20)));
  // per-vertex zoom by distance: the centre stays, the corners take from further in
  [, , v] = verts({ grid: 4, zoom: "1 + rad" });
  const mid = v.positions.findIndex((q) => q.x === 100 && q.y === 50);
  assert.ok(near(v.texs[mid].x, 100) && near(v.texs[mid].y, 50));
  assert.ok(near(v.texs[0].x, 50) && near(v.texs[0].y, 25)); // corner: rad 1, zoom 2
  // the layer's zoom applies on top, and x / y / ang work
  [, , v] = verts({ grid: 4, dy: "x > 0.5 ? 0.1 : 0" }, { zoom: 2 });
  assert.ok(near(v.texs[0].x, 50));
  assert.ok(near(v.texs[v.positions.length - 1].y, 100 - 25 - 10));
  [, , v] = verts({ grid: 4, rotate: "ang > 0 ? 0 : 0" });
  const fb = (o) => ({ featherplayVisual: 1, name: "x", layers: [{ type: "feedback", layers: [{ type: "clear" }], ...o }] });
  bad(fb({ warp: { grid: 100 } }), "warp.grid");
  bad(fb({ warp: { wobble: 1 } }), "wobble");
  bad(fb({ warp: 3 }), "warp: expected an object");
  // the vertex names only exist in the warp
  bad(fb({ zoom: "1 + rad" }), "layers[0].zoom");
  console.log("ok feedback warp");
}

// ---- waveform: the channels' waves mixed into one, or one per channel, as a line or a circle
{
  const flat = (v) => Array(40).fill(v);
  const frame = { time: 0, rows: [], energy: 0, order: 0, row: 0, title: "", notes: [], channels: [0, 1, 2], vu: [0.5, 0.2, 0.9], instrument: [1, 2, 3], kinds: ["drums", "bass", "lead"], scopes: [flat(0.5), flat(0.5), flat(-1)] };
  const paths = (layer, groups) => {
    const p = loadPreset({ featherplayVisual: 1, name: "x", ...(groups ? { groups } : {}), layers: [layer] });
    const st = p.create({ w: 200, h: 100, scale: 1 });
    const log = [];
    st.draw(fake.Canvas(log, "s"), frame);
    return log.filter((l) => l[1] === "drawPath").map((l) => ({ ops: l[2], paint: l[3] }));
  };
  const near = (a, b) => Math.abs(a - b) < 1e-6;
  // mix of all: (0.5 + 0.5 - 1) / sqrt(3) = 0 -> a flat line across the middle
  let w = paths({ type: "waveform" });
  assert.strictEqual(w.length, 1);
  assert.strictEqual(w[0].ops.length, 40);
  assert.ok(w[0].ops.every((o) => near(o[2], 50)));
  assert.ok(near(w[0].ops[0][1], 0) && near(w[0].ops[39][1], 200));
  assert.strictEqual(w[0].paint.color, "#ffffff");
  // only the drums and the bass: (0.5 + 0.5) / sqrt(2) up, amp 0.15 of the short side (100)
  w = paths({ type: "waveform", group: "low" }, { low: { kind: ["drums", "bass"] } });
  assert.ok(w[0].ops.every((o) => near(o[2], 50 - Math.SQRT1_2 * 15)));
  // one line per channel, each in its own band, coloured by its instrument
  w = paths({ type: "waveform", source: "channels" });
  assert.strictEqual(w.length, 3);
  assert.ok(near(w[2].ops[0][2], (2.5 / 3) * 100 + (0.4 / 3) * 100)); // channel 3: -1 -> down
  assert.strictEqual(w[1].paint.color, "#F2B36B"); // instrument 2's colour
  assert.ok(near(w[2].paint.alpha, 0.4 + 0.9 * 0.6));
  // a circle: the mix is 0, so every point is on the radius (0.25 of 100), and it closes
  w = paths({ type: "waveform", shape: "circle" });
  assert.strictEqual(w[0].ops.length, 42);
  assert.deepStrictEqual(w[0].ops[41], ["Z"]);
  assert.ok(w[0].ops.slice(0, 41).every((o) => near(Math.hypot(o[1] - 100, o[2] - 50), 25)));
  // a turned line: angle pi/2 runs it top to bottom
  w = paths({ type: "waveform", angle: "pi/2", length: 0.5 });
  assert.ok(near(w[0].ops[0][1], 100) && near(w[0].ops[0][2], 0) && near(w[0].ops[39][2], 100));
  // channel values only with "channels"; a group must exist
  bad({ featherplayVisual: 1, name: "x", layers: [{ type: "waveform", alpha: "vu" }] }, "layers[0].alpha");
  bad({ featherplayVisual: 1, name: "x", layers: [{ type: "waveform", group: "drums" }] }, '"groups" has none');
  bad({ featherplayVisual: 1, name: "x", layers: [{ type: "waveform", source: "left" }] }, '"mix" or "channels"');
  bad({ featherplayVisual: 1, name: "x", layers: [{ type: "waveform", flash: { decay: 0.9 } }] }, '"source": "channels"');
  console.log("ok waveform");
}

// ---- shape: polygons and stars moved by expressions
{
  const frame = { time: 0, rows: [], energy: 0.5, order: 0, row: 0, title: "", notes: [], channels: [0], vu: [0], instrument: [1], scopes: [] };
  const paths = (layer) => {
    const p = loadPreset({ featherplayVisual: 1, name: "x", layers: [layer] });
    const st = p.create({ w: 200, h: 100, scale: 1 });
    const log = [];
    st.draw(fake.Canvas(log, "s"), frame);
    return log.filter((l) => l[1] === "drawPath").map((l) => ({ ops: l[2], paint: l[3] }));
  };
  const near = (a, b) => Math.abs(a - b) < 1e-6;
  // a square (default), radius 0.1 of 100, its first corner straight up from the centre
  let w = paths({ type: "shape" });
  assert.strictEqual(w.length, 1);
  assert.strictEqual(w[0].ops.length, 5);
  assert.deepStrictEqual(w[0].ops[4], ["Z"]);
  assert.ok(near(w[0].ops[0][1], 100) && near(w[0].ops[0][2], 40));
  assert.strictEqual(w[0].paint.color, "#ffffff");
  assert.strictEqual(w[0].paint.alpha, 0.5);
  // copies: i and n; a 5-pointed star has 10 corners, every other one at the inner radius
  w = paths({ type: "shape", count: 3, sides: 5, inner: 0.5, x: "(i + 0.5) / n", radius: 0.2 });
  assert.strictEqual(w.length, 3);
  assert.strictEqual(w[2].ops.length, 11);
  assert.ok(near(Math.hypot(w[2].ops[1][1] - 2.5 / 3 * 200, w[2].ops[1][2] - 50), 10));
  // a gradient to the edge, and a border on top
  w = paths({ type: "shape", color: "#ff0000", edge: "#000000", border: "#00ff00", width: 3 });
  assert.strictEqual(w.length, 2);
  assert.deepStrictEqual(w[0].paint.shader.rad[2], ["#ff0000", "#000000"]);
  assert.strictEqual(w[1].paint.color, "#00ff00");
  assert.strictEqual(w[1].paint.width, 3);
  // hue: 0 is red, 1/3 green
  assert.strictEqual(paths({ type: "shape", hue: 0 })[0].paint.color, "#f04242");
  assert.strictEqual(paths({ type: "shape", hue: "1/3" })[0].paint.color, "#42f042");
  // nothing drawn when the radius or the alpha is 0; sides are kept in 3..64
  assert.strictEqual(paths({ type: "shape", radius: 0 }).length, 0);
  assert.strictEqual(paths({ type: "shape", alpha: 0 }).length, 0);
  assert.strictEqual(paths({ type: "shape", sides: 1000 })[0].ops.length, 65);
  bad({ featherplayVisual: 1, name: "x", layers: [{ type: "shape", count: 100 }] }, "count");
  bad({ featherplayVisual: 1, name: "x", layers: [{ type: "shape", color: "instrument" }] }, "layers[0].color");
  console.log("ok shape");
}

// ---- feedback mirror: a kaleidoscope of one slice
{
  const frame = { time: 0, rows: [], energy: 0, order: 0, row: 0, title: "", notes: [], channels: [0], vu: [0], instrument: [1], scopes: [] };
  const p = loadPreset({ featherplayVisual: 1, name: "x", layers: [{ type: "feedback", mirror: 3, resolution: 200, layers: [{ type: "clear" }] }] });
  fake.setSurfaceLog([]);
  const st = p.create({ w: 200, h: 100, scale: 1 });
  const log = [];
  st.draw(fake.Canvas(log, "s"), frame);
  const dv = log.filter((l) => l[1] === "drawVertices");
  assert.strictEqual(dv.length, 1);
  assert.strictEqual(log.filter((l) => l[1] === "drawImageRect").length, 0);
  const { positions: pos, texs: tex, indices } = dv[0][2];
  assert.strictEqual(dv[0][4].shader.tx, 2); // reflected past the edge
  // the log keeps 6 decimals
  const W = Math.PI / 3, near = (a, b) => Math.abs(a - b) < 1e-4;
  const angle = (q) => Math.atan2(50 - q.y, q.x - 100);
  const radius = (q) => Math.hypot(q.x - 100, q.y - 50);
  // the source of every point: same distance, an angle inside the slice 0 .. 60°
  for (let i = 1; i < pos.length; i++) {
    assert.ok(near(radius(pos[i]), radius(tex[i])));
    const a = angle(tex[i]);
    assert.ok(a > -1e-6 && a < W + 1e-6, `point ${i}: ${a}`);
  }
  // 6 slices x 4 steps per ring: in slice 0 a point is its own source, in slice 1 reflected
  assert.ok(near(tex[2].x, pos[2].x) && near(tex[2].y, pos[2].y)); // ring 1, step 1 (15°)
  const s1 = 1 + 4 + 1; // ring 1, slice 1, step 1: 75° -> 45°
  assert.ok(near(angle(pos[s1]), W + W / 4) && near(angle(tex[s1]), W - W / 4));
  assert.strictEqual(pos.length, 1 + 12 * 24);
  assert.strictEqual(indices.length, 24 * 3 + 11 * 24 * 6);
  bad({ featherplayVisual: 1, name: "x", layers: [{ type: "feedback", mirror: 1, layers: [{ type: "clear" }] }] }, "mirror");
  bad({ featherplayVisual: 1, name: "x", layers: [{ type: "feedback", spin: 1, layers: [{ type: "clear" }] }] }, '"mirror"');
  // spin turns the whole pattern around the centre: 90° counter-clockwise is -90 on the canvas
  const ps = loadPreset({ featherplayVisual: 1, name: "x", layers: [{ type: "feedback", mirror: 3, spin: "pi/2", layers: [{ type: "clear" }] }] });
  fake.setSurfaceLog([]);
  const log2 = [];
  ps.create({ w: 200, h: 100, scale: 1 }).draw(fake.Canvas(log2, "s"), frame);
  const rot = log2.find((l) => l[1] === "rotate");
  assert.ok(near(rot[2], -90) && rot[3] === 100 && rot[4] === 50);
  // inside a feedback, w and h are the surface's size (200x100 at resolution 100: 100x50)
  const pw = loadPreset({ featherplayVisual: 1, name: "x", layers: [{ type: "fade", alpha: "h/1000" }, { type: "feedback", resolution: 100, layers: [{ type: "fade", alpha: "h/1000" }] }, { type: "fade", alpha: "w/1000" }] });
  const slog = [];
  fake.setSurfaceLog(slog);
  const mlog = [];
  pw.create({ w: 200, h: 100, scale: 1 }).draw(fake.Canvas(mlog, "s"), frame);
  assert.deepStrictEqual(slog.filter((l) => l[1] === "drawRect").map((l) => l[3].alpha), [0.06, 0.05]); // (the feedback's own fade, then the layer)
  assert.deepStrictEqual(mlog.filter((l) => l[1] === "drawRect").map((l) => l[3].alpha), [0.1, 0.2]);
  console.log("ok feedback mirror");
}

// ---- the Winamp additions: beat values, tint, hue, blur
{
  const base = { time: 0, rows: [], energy: 0.5, order: 0, row: 0, title: "", notes: [], channels: [0, 1], vu: [0.5, 0.5], instrument: [1, 2], scopes: [Array(40).fill(0), Array(40).fill(0)], speed: 6, bpm: 125 };
  const near = (a, b) => Math.abs(a - b) < 1e-6;
  // a fade layer whose alpha shows a value (x 0.1, kept under 1)
  const probe = (expr, extra = {}) => {
    const p = loadPreset({ featherplayVisual: 1, name: "x", ...extra, layers: [{ type: "fade", alpha: `(${expr})/10` }] });
    const st = p.create({ w: 100, h: 100, scale: 1 });
    return (f) => {
      const log = [];
      st.draw(fake.Canvas(log, "s"), { ...base, ...f });
      return log.find((l) => l[1] === "drawRect")[3].alpha * 10;
    };
  };
  // speed 6 at 125 BPM: a row is 0.12 s; a beat 4 rows (0.48 s), a bar 16 rows (1.92 s)
  let v = probe("beat");
  assert.ok(near(v({ time: 0, row: 0 }), 1));
  assert.ok(near(v({ time: 0.24, row: 2 }), 0.5));
  assert.ok(near(v({ time: 0.48, row: 4 }), 1)); // the next beat
  v = probe("bar");
  v({ time: 0, row: 0 });
  assert.ok(near(v({ time: 0.48, row: 4 }), 0.75));
  assert.ok(near(v({ time: 0.6, row: 0, order: 1 }), 1)); // a new pattern starts a bar
  v = probe("beatPhase*10");
  assert.ok(near(v({ time: 0, row: 0 }), 0));
  assert.ok(near(v({ time: 0.24, row: 2 }), (2 / 4) * 10)); // row 2 starts
  assert.ok(near(v({ time: 0.3, row: 2 }), ((2 + 0.5) / 4) * 10)); // half way through it
  assert.ok(near(probe("rowTime*10")({ speed: 3, bpm: 150 }), 0.5)); // 3 * 2.5 / 150 = 0.05 s
  // 3 rows a beat, from "audio"
  v = probe("beat", { audio: { beatRows: 3 } });
  v({ time: 0, row: 0 });
  assert.ok(near(v({ time: 0.36, row: 3 }), 1));
  // a preset's own variable named beat wins, and keeps its own value from frame to frame
  v = probe("beat", { vars: { beat: { add: 1 } } });
  assert.ok(near(v({ time: 0, row: 0 }), 1));
  assert.ok(near(v({ time: 0.5, row: 4 }), 2));
  bad({ featherplayVisual: 1, name: "x", vars: { energy: { add: 1 } }, layers: [{ type: "clear" }] }, '"energy" is already taken');
  bad({ featherplayVisual: 1, name: "x", audio: { beatRows: 0 }, layers: [{ type: "clear" }] }, "audio.beatRows");

  const draw = (layers, f = {}) => {
    const p = loadPreset({ featherplayVisual: 1, name: "x", layers });
    const st = p.create({ w: 200, h: 100, scale: 1 });
    const log = [];
    st.draw(fake.Canvas(log, "s"), { ...base, ...f });
    return log;
  };
  // tint: the whole view, "color" blend by default; a hue with its saturation and lightness. Its
  // one rectangle carries the blend itself (no layer of its own)
  let log = draw([{ type: "tint", color: "#3366ff", alpha: 0.5 }]);
  assert.strictEqual(log.filter((l) => l[1] === "saveLayer").length, 0);
  const rect = log.find((l) => l[1] === "drawRect");
  assert.deepStrictEqual([rect[2], rect[3].color, rect[3].alpha, rect[3].blend], [{ x: 0, y: 0, w: 200, h: 100 }, "#3366ff", 0.5, 27]);
  log = draw([{ type: "tint", hue: 0, saturation: 1, lightness: 0.5, blend: "multiply" }]);
  assert.deepStrictEqual([log.find((l) => l[1] === "drawRect")[3].color, log.find((l) => l[1] === "drawRect")[3].blend], ["#ff0000", 24]);
  assert.strictEqual(draw([{ type: "tint", color: "#ffffff", alpha: 0 }]).length, 0);
  // a layer with a blend opens its offscreen layer only when it draws something
  assert.strictEqual(draw([{ type: "sparks", blend: "additive" }]).length, 0);
  log = draw([{ type: "sparks", blend: "additive", bursts: [{ count: 2, y: 50 }] }], { notes: [{ ch: 0, ins: 1, pitch: 48 }] });
  assert.deepStrictEqual(log.map((l) => l[1]), ["saveLayer", "drawCircle", "drawCircle", "restore"]);
  assert.strictEqual(log[0][2].blend, 12);
  // waveform: a transparent wave, or a ring wholly outside the view, draws nothing
  assert.strictEqual(draw([{ type: "waveform", source: "channels", alpha: "i" }]).filter((l) => l[1] === "drawPath").length, 1);
  assert.strictEqual(draw([{ type: "waveform", source: "channels", shape: "circle", radius: "i*2 + 0.2", amp: 0.3 }]).filter((l) => l[1] === "drawPath").length, 1);
  // points: all the balls in one drawAtlas call
  const calls0 = fake.atlasCalls();
  log = draw([{ type: "points", count: 20, shapes: [{ x: "cos(i)", y: "sin(i)", z: 0 }], sprite: "glow" }]);
  assert.strictEqual(fake.atlasCalls() - calls0, 1);
  assert.strictEqual(log.filter((l) => l[1] === "drawImageRect").length, 20);
  bad({ featherplayVisual: 1, name: "x", layers: [{ type: "tint" }] }, '"color" or "hue"');
  bad({ featherplayVisual: 1, name: "x", layers: [{ type: "tint", color: "#fff", hue: 0 }] }, "layers[0].hue");
  // hue on waveform (per channel), sparks (from the note) and points (48 steps)
  log = draw([{ type: "waveform", source: "channels", hue: "i/3" }]);
  assert.deepStrictEqual(log.filter((l) => l[1] === "drawPath").map((l) => l[3].color), ["#f04242", "#42f042"]);
  log = draw([{ type: "sparks", bursts: [{ count: 1, y: 50 }], hue: "pitch == 48 ? 0 : 0.5" }], { notes: [{ ch: 0, ins: 1, pitch: 48 }] });
  assert.strictEqual(log.find((l) => l[1] === "drawCircle")[5].color, "#f04242");
  // (each colour of ball is a picture made once: count the gradients made for them)
  const made = fake.Skia.Shader.MakeRadialGradient;
  const balls = new Set();
  fake.Skia.Shader.MakeRadialGradient = (...a) => (balls.add(a[2][1]), made(...a));
  draw([{ type: "points", count: 96, shapes: [{ x: "cos(i)", y: "sin(i)", z: 0 }], hue: "i/n + 0.001", sprite: "glow" }]);
  fake.Skia.Shader.MakeRadialGradient = made;
  assert.ok(balls.size <= 48 && balls.size > 40, `${balls.size} ball colours`);
  bad({ featherplayVisual: 1, name: "x", layers: [{ type: "points", shapes: [{ x: 0, y: 0, z: 0 }], color: "#ffffff", hue: 0 }] }, "layers[0].hue");
  // blur: the last picture is laid down blurred (radius in points, times the surface's scale)
  for (const warp of [undefined, { grid: 4 }]) {
    const p = loadPreset({ featherplayVisual: 1, name: "x", layers: [{ type: "feedback", resolution: 100, blur: 2, ...(warp ? { warp } : {}), layers: [{ type: "clear" }] }] });
    const sl2 = [];
    fake.setSurfaceLog(sl2);
    const st = p.create({ w: 200, h: 100, scale: 1 });
    st.draw(fake.Canvas([], "s"), base);
    st.draw(fake.Canvas([], "s"), base);
    const op = sl2.find((l) => l[1] === (warp ? "drawVertices" : "drawImage"));
    assert.deepStrictEqual(op[op.length - 1].filter, { blur: [1, 1] }, JSON.stringify(op)); // 2 points at half scale
  }
  console.log("ok beat, tint, hue, blur");
}

// ---- kinds from names (players without the core's guesses)
{
  const { kindFromName, songKinds } = require(out("visuals/kinds.js"));
  assert.strictEqual(kindFromName("bass drum"), "drums");
  assert.strictEqual(kindFromName("Slap bass"), "bass");
  assert.strictEqual(kindFromName("HH open"), "drums");
  assert.strictEqual(kindFromName("Slow Strings 1"), "pad");
  assert.strictEqual(kindFromName("Flute (TG16)"), "lead");
  assert.strictEqual(kindFromName("that's all"), null);
  assert.deepStrictEqual(songKinds({ samples: ["Kick", "Her heart is cold"] }), ["drums", "other"]);
  assert.deepStrictEqual(songKinds({ samples: ["Kick", "x"], kinds: ["drums", "bass"] }), ["drums", "bass"]);
  assert.deepStrictEqual(songKinds({ samples: ["Kick", "x"], kinds: ["drums", "wobble"] }), ["drums", "other"]);
  console.log("ok kinds from names");
}

// ---- the JSON versions draw exactly what the code versions draw
function frames(n, chans) {
  const out = [];
  let order = 0;
  for (let t = 0; t < n; t++) {
    if (t % 37 === 0) order++;
    const notes = t % 5 === 0 ? [{ ch: chans[t % chans.length], ins: 1 + (t % 4), pitch: 30 + (t % 30) }] : [];
    const vu = [], scopes = [], instrument = [];
    chans.forEach((ch, i) => {
      vu[ch] = Math.abs(Math.sin(t * 0.1 + i));
      scopes[ch] = Array.from({ length: 40 }, (_, j) => Math.sin(j * 0.3 + t * 0.2 + i));
      instrument[ch] = 1 + ((i + Math.floor(t / 20)) % 5);
    });
    out.push({ time: t / 60, notes, vu, scopes, instrument, rows: [chans.map(() => ""), []].map((_, k) => { const cells = []; chans.forEach((ch, i) => (cells[ch] = (t + i + k) % 3 ? `C-${(t + i) % 9} 0${(i + k) % 9} A0${t % 10}` : "--- .. ...")); return cells; }), energy: 0.5 + 0.5 * Math.sin(t * 0.05), channels: chans, order, row: t % 64, title: "t" });
  }
  return out;
}
function seeded() { let x = 12345; return () => ((x = (x * 1103515245 + 12345) % 2147483648) / 2147483648); }
function record(mod, size, fr) {
  const log = [];
  fake.setSurfaceLog(log);
  Math.random = seeded();
  const st = mod.create(size);
  const c = fake.Canvas(log, "screen");
  fr.forEach((f, i) => { log.push(["frame", i]); st.draw(c, f); });
  return log;
}
const cases = [
  ["copper", require(out("reference/copper.js")).copper, "copper.json"],
  ["bobs", require(out("reference/bobs.js")).bobs, "bobs.json"],
  ["milk", require(out("reference/milk.js")).milk, "milk.json"],
  ["rain", require(out("reference/rain.js")).rain, "rain.json"],
  ["aurora", require(out("reference/aurora.js")).aurora, "aurora.json"],
];
for (const [name, ts, file] of cases) {
  const js = loadPreset(P(file));
  for (const chans of [[0, 1, 2, 3], [0, 2, 3, 5, 6, 7, 9, 11, 12, 13], Array.from({ length: 20 }, (_, i) => i * 2)]) {
    for (const size of [{ w: 390, h: 600, scale: 3 }, { w: 844, h: 390, scale: 3 }]) {
      const fr = frames(240, chans);
      const a = record(ts, size, fr), b = record(js, size, fr);
      assert.strictEqual(b.length, a.length, `${name}: ${b.length} calls vs ${a.length}`);
      for (let i = 0; i < a.length; i++) {
        if (JSON.stringify(a[i]) !== JSON.stringify(b[i])) {
          console.log(name, "differs at", i, "\nTS  ", JSON.stringify(a[i]).slice(0, 400), "\nJSON", JSON.stringify(b[i]).slice(0, 400));
          process.exit(1);
        }
      }
      console.log(`ok ${name}  ${chans.length}ch ${size.w}x${size.h}  ${a.length} calls identical`);
    }
  }
}

// ---- speed: 96 points, all expressions, 64 channels
const big = loadPreset(P("bobs.json"));
const many = Array.from({ length: 64 }, (_, i) => i);
const fr = frames(600, many);
fake.setSurfaceLog([]);
const st = big.create({ w: 390, h: 600, scale: 3 });
const c = fake.Canvas([], "x");
const t0 = process.hrtime.bigint();
fr.forEach((f) => st.draw(c, f));
console.log("bobs.json 600 frames:", Number(process.hrtime.bigint() - t0) / 1e6 / 600, "ms per frame (node, with fake drawing)");
for (const [name, ts, file] of cases.filter((c) => c[0] === "aurora" || c[0] === "bobs")) {
  for (const [label, mod] of [["code", ts], ["preset", loadPreset(P(file))]]) {
    fake.setSurfaceLog([]);
    const st2 = mod.create({ w: 390, h: 600, scale: 3 });
    const c2 = fake.Canvas([], "x");
    const t1 = process.hrtime.bigint();
    fr.forEach((f) => st2.draw(c2, f));
    console.log(`${name} ${label}: ${(Number(process.hrtime.bigint() - t1) / 1e6 / fr.length).toFixed(3)} ms per frame (64 channels)`);
  }
}
console.log("all ok");

// ---- swirl and neon-ring (samples in docs/visuals: the feedback warp, the tutorial's preset), scope
// (waveform), kaleido (shape), with kind groups; then the MilkDrop- and AVS-style ones (each must draw every
// frame with no NaN or Infinity in a drawing call)
const DOC_SAMPLES = ["swirl", "neon-ring"];
for (const id of ["swirl", "neon-ring", "scope", "kaleido", "superscope", "tracker-fire", "liquid-neon", "prism",
  "full-course", "ripple", "starfield", "echo", "mosaic", "interference", "dot-plane", "bump"]) {
  const sw = loadPreset(DOC_SAMPLES.includes(id) ? require(path.join(here, `../../docs/visuals/${id}.json`)) : P(`${id}.json`), { builtin: true });
  assert.strictEqual(sw.id, id);
  const log = [];
  fake.setSurfaceLog(log);
  const st3 = sw.create({ w: 390, h: 600, scale: 3 });
  const c3 = fake.Canvas([], "x");
  const bad = fake.nonFinite();
  const t2 = process.hrtime.bigint();
  fr.forEach((f) => st3.draw(c3, { ...f, kinds: f.instrument.map((_, i) => (i % 3 ? "lead" : "drums")) }));
  assert.strictEqual(fake.nonFinite() - bad, 0, `${id}: a drawing call with NaN or Infinity`);
  const ms = Number(process.hrtime.bigint() - t2) / 1e6 / fr.length;
  if (id === "swirl") assert.strictEqual(log.filter((l) => l[1] === "drawVertices").length, fr.length - 1);
  console.log(`${id} preset: ${ms.toFixed(3)} ms per frame (64 channels)`);
}

// ---- ripple: the two-buffer water. A drop bends the picture where it falls, the bend spreads out
// as a ring, the light follows the slope, and the water calms down again (then the picture is
// drawn as it is, with no mesh). The same drop at 30 frames a second moves the waves as far.
{
  bad({ featherplayVisual: 1, name: "x", layers: [{ type: "feedback", layers: [{ type: "ripple", layers: [{ type: "clear" }] }] }] }, "cannot be inside");
  bad({ featherplayVisual: 1, name: "x", layers: [{ type: "ripple", layers: [{ type: "feedback", layers: [{ type: "clear" }] }] }] }, "cannot be inside");
  bad({ featherplayVisual: 1, name: "x", layers: [{ type: "ripple", drops: [{ on: "tick" }], layers: [{ type: "clear" }] }] }, "layers[0].drops[0].on");
  bad({ featherplayVisual: 1, name: "x", layers: [{ type: "ripple", drops: [{ x: "q" }], layers: [{ type: "clear" }] }] }, 'layers[0].drops[0].x: unknown name "q"');
  bad({ featherplayVisual: 1, name: "x", layers: [{ type: "ripple" }] }, "layers[0].layers");
  bad({ featherplayVisual: 1, name: "x", layers: [{ type: "ripple", grid: 200, layers: [{ type: "clear" }] }] }, "layers[0].grid");
  const water = (fps) => {
    const mod = loadPreset({ featherplayVisual: 1, name: "water", layers: [{ type: "ripple", grid: 16, light: 0.5, drops: [{ x: 0.5, y: 0.5, radius: 2, strength: 2 }], layers: [{ type: "clear", color: "#204060" }] }] });
    fake.setSurfaceLog([]);
    const st = mod.create({ w: 160, h: 160, scale: 1 });
    const log = [];
    const c = fake.Canvas(log, "screen");
    const base = { scopes: [], rows: [], energy: 0, channels: [0], vu: [0], instrument: [1], order: 0, row: 0, title: "" };
    let frame = 0;
    // draws the frames up to `sec` seconds (a note in the first one), returns the last drawing call
    return (sec) => {
      let last = null;
      for (; frame <= Math.round(sec * fps); frame++) {
        log.length = 0;
        st.draw(c, { ...base, time: frame / fps, notes: frame === 1 ? [{ ch: 0, ins: 1, pitch: 40 }] : [] });
        last = log.find((l) => l[1] === "drawVertices" || l[1] === "drawImageRect");
      }
      return last;
    };
  };
  // how far from the middle the picture is bent (in points), how many points are bent
  const bent = (call) => {
    let far = 0, n = 0;
    call[2].positions.forEach((p, i) => {
      const t = call[2].texs[i];
      if (Math.hypot(t.x - p.x, t.y - p.y) > 1e-3) {
        n++;
        far = Math.max(far, Math.hypot(p.x - 80, p.y - 80));
      }
    });
    return { far, n };
  };
  const w60 = water(60);
  assert.strictEqual(w60(0)[1], "drawImageRect", "calm water: the picture as it is");
  const first = w60(1 / 60);
  assert.strictEqual(first[1], "drawVertices", "a drop bends the picture");
  assert.strictEqual(first[3], 12, "the light is added (Plus)");
  assert.ok(first[2].colors && first[2].colors.some((col) => col[3] > 0), "the light shows on the slope");
  const a = bent(first), b = bent(w60(10 / 60)), d = bent(w60(20 / 60));
  assert.ok(a.far <= 40 && b.far > a.far && d.far > b.far, `the ring spreads: ${a.far} ${b.far} ${d.far}`);
  assert.ok(d.n > a.n);
  assert.strictEqual(w60(60)[1], "drawImageRect", "the water calms down");
  const w30 = water(30);
  w30(0);
  assert.strictEqual(bent(w30(20 / 60)).far, d.far, "the waves move as fast at 30 frames a second");
  console.log("ok ripple");
}

// ---- starfield: stars come out of the middle; they stand still at speed 0, move outward
// otherwise, and are drawn in a few paths (bands of depth); with no streak a star is a dot
{
  bad({ featherplayVisual: 1, name: "x", layers: [{ type: "starfield", color: "instrument" }] }, "layers[0].color");
  bad({ featherplayVisual: 1, name: "x", layers: [{ type: "starfield", color: "#ffffff", hue: 0.5 }] }, 'either "color" or "hue"');
  bad({ featherplayVisual: 1, name: "x", layers: [{ type: "starfield", count: 2000 }] }, "layers[0].count");
  const stars = (speed, streak) => {
    const mod = loadPreset({ featherplayVisual: 1, name: "s", layers: [{ type: "starfield", count: 80, speed, streak }] });
    fake.setSurfaceLog([]);
    const st = mod.create({ w: 200, h: 200, scale: 1 });
    const base = { notes: [], scopes: [], rows: [], energy: 0, channels: [0], vu: [0], instrument: [1], order: 0, row: 0, title: "" };
    return (t) => {
      const log = [];
      st.draw(fake.Canvas(log, "screen"), { ...base, time: t });
      return log.filter((l) => l[1] === "drawPath");
    };
  };
  // the distance from the middle of every star's head
  const heads = (calls) => calls.flatMap((l) => l[2].filter((op) => op[0] === "L").map((op) => Math.hypot(op[1] - 100, op[2] - 100))).sort((a, b) => a - b);
  const still = stars(0, 0);
  still(0); // the first frame sends stars that start outside the view back into the distance
  const a = still(0.5), b = still(1);
  assert.ok(a.length >= 1 && a.length <= 6, `${a.length} paths`);
  assert.deepStrictEqual(heads(b), heads(a), "speed 0: the stars stand still");
  assert.ok(a.every((l) => l[2].every((op, i) => op[0] !== "L" || (op[1] === l[2][i - 1][1] && op[2] === l[2][i - 1][2]))), "no streak: dots");
  assert.ok(a.every((l) => l[3].cap === 1 && l[3].style === 1), "round strokes");
  // one star, from a fixed start in the middle distance: it moves away from the middle each frame
  const random = Math.random;
  Math.random = () => 0.75;
  const one = (() => {
    const mod = loadPreset({ featherplayVisual: 1, name: "s", layers: [{ type: "starfield", count: 1, speed: 0.2, streak: 0 }] });
    const st = mod.create({ w: 200, h: 200, scale: 1 });
    const base = { notes: [], scopes: [], rows: [], energy: 0, channels: [0], vu: [0], instrument: [1], order: 0, row: 0, title: "" };
    return (t) => { const log = []; st.draw(fake.Canvas(log, "screen"), { ...base, time: t }); return heads(log.filter((l) => l[1] === "drawPath"))[0]; };
  })();
  Math.random = random;
  const d = [0, 1, 2, 3].map((i) => one(i / 30));
  assert.ok(d[1] > d[0] && d[2] > d[1] && d[3] > d[2], `the star moves out: ${d.join(" ")}`);
  assert.ok(d[3] - d[2] > d[1] - d[0], "and faster as it comes near");
  console.log("ok starfield");
}

// ---- echo: the picture, then copies zoomed, flipped and fainter; picture layers cannot be inside
// another layer (a feedback can be inside them)
{
  bad({ featherplayVisual: 1, name: "x", layers: [{ type: "echo", copies: 3, delay: 3, layers: [{ type: "clear" }] }] }, "layers[0].delay");
  bad({ featherplayVisual: 1, name: "x", layers: [{ type: "echo", mode: "glow", layers: [{ type: "clear" }] }] }, "layers[0].mode");
  bad({ featherplayVisual: 1, name: "x", layers: [{ type: "feedback", layers: [{ type: "echo", layers: [{ type: "clear" }] }] }] }, "cannot be inside");
  bad({ featherplayVisual: 1, name: "x", layers: [{ type: "echo", layers: [{ type: "mosaic", layers: [{ type: "clear" }] }] }] }, "layers[0].layers[0]: a mosaic layer cannot be inside");
  bad({ featherplayVisual: 1, name: "x", layers: [{ type: "echo", layers: [{ type: "ripple", layers: [{ type: "clear" }] }] }] }, "cannot be inside");
  loadPreset({ featherplayVisual: 1, name: "x", layers: [{ type: "echo", layers: [{ type: "feedback", layers: [{ type: "clear" }] }] }] });
  const mod = loadPreset({ featherplayVisual: 1, name: "e", layers: [{ type: "echo", copies: 2, zoom: 1.5, alpha: 0.5, flip: "x", delay: 2, mode: "screen", resolution: 100, layers: [{ type: "clear", color: "#336699" }] }] });
  const slog = [];
  fake.setSurfaceLog(slog);
  const st = mod.create({ w: 200, h: 100, scale: 1 });
  const base = { notes: [], scopes: [], rows: [], energy: 0, channels: [0], vu: [0], instrument: [1], order: 0, row: 0, title: "" };
  const log = [];
  st.draw(fake.Canvas(log, "screen"), { ...base, time: 0 });
  assert.ok(slog.some((l) => l[0] === "S100x50" && l[1] === "drawColor" && l[2] === "#336699"), "the picture is drawn on its own surface");
  const imgs = log.filter((l) => l[1] === "drawImageRect");
  assert.strictEqual(imgs.length, 3, "the picture and 2 copies");
  assert.deepStrictEqual([imgs[0][3], imgs[0][4]], [{ x: 0, y: 0, w: 100, h: 50 }, { x: 0, y: 0, w: 200, h: 100 }]);
  assert.deepStrictEqual(imgs.map((l) => l[5].alpha), [1, 0.5, 0.25]);
  assert.deepStrictEqual(imgs.slice(1).map((l) => l[5].blend), [14, 14], "screen");
  assert.deepStrictEqual(log.filter((l) => l[1] === "scale").map((l) => [l[2], l[3]]), [[-1.5, 1.5], [-2.25, 2.25]], "zoomed more each time, flipped left-right");
  const flips = (flip) => {
    const m = loadPreset({ featherplayVisual: 1, name: "e", layers: [{ type: "echo", zoom: 1, flip, layers: [{ type: "clear" }] }] });
    fake.setSurfaceLog([]);
    const lg = [];
    m.create({ w: 100, h: 100, scale: 1 }).draw(fake.Canvas(lg, "screen"), { ...base, time: 0 });
    const sc = lg.find((l) => l[1] === "scale");
    return [sc[2], sc[3]];
  };
  assert.deepStrictEqual([flips("none"), flips("y"), flips("xy"), flips(3), flips("time + 2")], [[1, 1], [1, -1], [-1, -1], [-1, -1], [1, -1]]);
  console.log("ok echo");
}

// ---- mosaic: below 2 points the picture as it is; above, shrunk to one pixel per cell and drawn
// back large without smoothing
{
  const mosaic = (size) => {
    const m = loadPreset({ featherplayVisual: 1, name: "m", layers: [{ type: "mosaic", size, resolution: 200, layers: [{ type: "clear", color: "#ff0000" }] }] });
    const slog = [];
    fake.setSurfaceLog(slog);
    const lg = [];
    m.create({ w: 200, h: 100, scale: 1 }).draw(fake.Canvas(lg, "screen"), { notes: [], scopes: [], rows: [], energy: 0, channels: [0], vu: [0], instrument: [1], order: 0, row: 0, title: "", time: 0 });
    return { lg, slog };
  };
  const calm = mosaic("1 + pow(beat, 3)*0");
  assert.deepStrictEqual(calm.lg.map((l) => l[1]), ["drawImageRect"]);
  const coarse = mosaic(10);
  assert.ok(coarse.slog.some((l) => l[0] === "S20x10" && l[1] === "drawRect" && l[3].shader.fm === 1), "shrunk to 20 x 10 cells, smoothly");
  assert.deepStrictEqual(coarse.lg.map((l) => l[1]), ["save", "scale", "drawRect", "restore"]);
  assert.deepStrictEqual([coarse.lg[1][2], coarse.lg[1][3]], [10, 10]);
  assert.strictEqual(coarse.lg[2][3].shader.fm, 0, "drawn back without smoothing");
  console.log("ok mosaic");
}

// ---- the examples of the starfield, echo, mosaic, interference, dotPlane and bump sections of the docs load
{
  for (const doc of ["visual-presets.md", "visual-presets.ja.md"]) {
    const md = fs.readFileSync(path.join(here, "../../docs", doc), "utf8");
    const blocks = [...md.matchAll(/```json\n(\{ "type": "(?:starfield|echo|mosaic|interference|dotPlane|bump)"[\s\S]*?)```/g)].map((m) => m[1]);
    assert.strictEqual(blocks.length, 6, doc);
    for (const b of blocks) loadPreset({ featherplayVisual: 1, name: "doc", layers: [JSON.parse(b)] }).create({ w: 200, h: 100, scale: 1 });
  }
  console.log("ok docs examples");
}

// ---- interference: copies of the picture round a circle, added; with rgb each keeps one colour
{
  bad({ featherplayVisual: 1, name: "x", layers: [{ type: "interference", rgb: "yes", layers: [{ type: "clear" }] }] }, "layers[0].rgb");
  bad({ featherplayVisual: 1, name: "x", layers: [{ type: "interference", copies: 9, layers: [{ type: "clear" }] }] }, "layers[0].copies");
  bad({ featherplayVisual: 1, name: "x", layers: [{ type: "feedback", layers: [{ type: "interference", layers: [{ type: "clear" }] }] }] }, "an interference layer cannot be inside");
  const base = { notes: [], scopes: [], rows: [], energy: 0, channels: [0], vu: [0], instrument: [1], order: 0, row: 0, title: "", time: 0 };
  const run = (layer) => {
    const m = loadPreset({ featherplayVisual: 1, name: "i", layers: [{ ...layer, type: "interference", resolution: 100, layers: [{ type: "clear", color: "#ffffff" }] }] });
    fake.setSurfaceLog([]);
    const lg = [];
    m.create({ w: 200, h: 100, scale: 1 }).draw(fake.Canvas(lg, "screen"), base);
    return lg.filter((l) => l[1] === "drawImageRect");
  };
  const three = run({ distance: 10, angle: 0 });
  assert.strictEqual(three.length, 3);
  assert.ok(three.every((l) => l[5].blend === 12 && l[5].alpha === 1), "added, each at full strength");
  const near = (a, b) => Math.abs(a - b) < 1e-5;
  assert.ok(near(three[0][4].x, 10) && near(three[0][4].y, 0) && near(three[1][4].x, -5) && near(three[1][4].y, 10 * Math.sin((2 * Math.PI) / 3)), "round a circle");
  assert.deepStrictEqual(three.map((l) => [0, 6, 12].map((j) => l[5].colorFilter.matrix[j])), [[1, 0, 0], [0, 1, 0], [0, 0, 1]], "red, green, blue");
  assert.deepStrictEqual(run({ copies: 6 }).map((l) => l[5].alpha), [0.5, 0.5, 0.5, 0.5, 0.5, 0.5], "two copies of each colour, at half");
  const plain = run({ copies: 4, rgb: false, alpha: 0.8 });
  assert.ok(plain.every((l) => near(l[5].alpha, 0.2) && !l[5].colorFilter), "without rgb: a quarter each, no colour filter");
  console.log("ok interference");
}

// ---- dotPlane: a grid of dots drawn back to front; the newest row (at the front) rises with
// the channels' levels
{
  bad({ featherplayVisual: 1, name: "x", layers: [{ type: "dotPlane", cols: 64, rows: 64 }] }, "layers[0].rows");
  bad({ featherplayVisual: 1, name: "x", layers: [{ type: "dotPlane", source: "spectrum" }] }, "layers[0].source");
  bad({ featherplayVisual: 1, name: "x", layers: [{ type: "dotPlane", high: "instrument" }] }, "layers[0].high");
  const m = loadPreset({ featherplayVisual: 1, name: "d", layers: [{ type: "dotPlane", cols: 8, rows: 6, speed: 60, turn: 0 }] });
  fake.setSurfaceLog([]);
  const st = m.create({ w: 200, h: 200, scale: 1 });
  const frame = (t, vu) => {
    const lg = [];
    st.draw(fake.Canvas(lg, "screen"), { notes: [], scopes: [], rows: [], energy: 0, channels: [0, 1], vu, instrument: [1, 1], order: 0, row: 0, title: "", time: t });
    return lg.filter((l) => l[1] === "drawImageRect" && l[2] === "sprite");
  };
  const calm = frame(0, [0, 0]);
  assert.strictEqual(calm.length, 48, "one dot per point of the grid");
  assert.ok(calm.every((l) => l[3].x === 0), "flat: all dots of the lowest level");
  const sizes = calm.map((l) => l[4].w);
  assert.ok(sizes.every((v, i) => i === 0 || v >= sizes[i - 1] - 1e-9), "far (small) dots first");
  // one frame of a loud first channel brings in two new rows (60 rows a second)
  const loud = frame(1 / 30, [1, 0]);
  assert.strictEqual(loud.length, 48);
  const meanY = (ls) => ls.reduce((t, l) => t + l[4].y + l[4].h / 2, 0) / ls.length;
  const half = (ls, near) => (near ? ls.slice(24) : ls.slice(0, 24));
  assert.ok(meanY(half(loud, true)) < meanY(half(calm, true)) - 2, "the near dots rise");
  assert.ok(Math.abs(meanY(half(loud, false)) - meanY(half(calm, false))) < 0.5, "the far rows are still flat");
  console.log("ok dotPlane");
}

// ---- bump: the picture through a lighting shader drawn straight onto the view (scaled from the
// picture's pixels, so the screen's GPU works it out, not the CPU on a surface in memory); without
// the shader (a device that cannot make it) the picture as it is
{
  bad({ featherplayVisual: 1, name: "x", layers: [{ type: "feedback", layers: [{ type: "bump", layers: [{ type: "clear" }] }] }] }, "a bump layer cannot be inside");
  bad({ featherplayVisual: 1, name: "x", layers: [{ type: "bump", layers: [{ type: "ripple", layers: [{ type: "clear" }] }] }] }, "cannot be inside");
  bad({ featherplayVisual: 1, name: "x", layers: [{ type: "bump", glow: 1, layers: [{ type: "clear" }] }] }, "glow");
  const preset = { featherplayVisual: 1, name: "b", layers: [{ type: "bump", x: 0.25, y: 0.5, height: 0.5, reach: 1, depth: 80, ambient: 2, shine: 0.4, resolution: 100, layers: [{ type: "clear", color: "#808080" }] }] };
  const frame = { notes: [], scopes: [], rows: [], energy: 0, channels: [0], vu: [0], instrument: [1], order: 0, row: 0, title: "", time: 0 };
  const run = () => {
    const slog = [], lg = [];
    fake.setSurfaceLog(slog);
    loadPreset(preset).create({ w: 200, h: 100, scale: 1 }).draw(fake.Canvas(lg, "screen"), frame);
    return { slog, lg };
  };
  const lit = run();
  assert.ok(!lit.slog.some((l) => l[3] && l[3].shader && l[3].shader.runtime), "no shader on a surface");
  const shaded = lit.lg.find((l) => l[1] === "drawRect" && l[3].shader && l[3].shader.runtime);
  assert.ok(shaded, "the shader is drawn on the view");
  // the 100 x 50 picture's pixels, scaled to the 200 x 100 view
  assert.deepStrictEqual(lit.lg.map((l) => l[1]), ["save", "scale", "drawRect", "restore"]);
  assert.deepStrictEqual([lit.lg[1][2], lit.lg[1][3], shaded[2]], [2, 2, { x: 0, y: 0, w: 100, h: 50 }]);
  // light at 25 px across, 25 down, 25 high (half the short side), depth capped at 50, ambient at 1, reach 100 px
  assert.deepStrictEqual(shaded[3].shader.uniforms, [25, 25, 25, 50, 1, 0.4, 100]);
  assert.strictEqual(shaded[3].shader.children[0].fm, 0, "the picture is read pixel by pixel");
  fake.setRuntimeEffects(false);
  const plain = run();
  fake.setRuntimeEffects(true);
  assert.ok(!plain.slog.some((l) => l[3] && l[3].shader && l[3].shader.runtime), "no shader");
  assert.deepStrictEqual(plain.lg.map((l) => l[1]), ["drawImageRect"], "the picture as it is");
  console.log("ok bump");
}
