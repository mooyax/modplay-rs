// Tests of the JS side of the modplay module (node tests/modplay-module/run.js, from app/):
// - scopes() asks the player only about channels the loaded song has: the players built
//   before featheraudio PR #1 / modplay-rs PR #6 end the app on any other channel, and the
//   screens can still ask with the last song's channels for a frame after the next song loads
// - a song that fails to load leaves the last song's channels; unload / shutdown leave none
// The same tests run on src/modplay.ts, the app's wrapper with the same guard, over a module
// without one (as the iOS 1.0.0 build's module is: its updates get the guard from the wrapper).
// It compiles both with tsc into a temporary folder first, with a stand-in player.
const { execFileSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const assert = require("assert");
const here = __dirname;
const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "modplay-module-"));
execFileSync(process.execPath, [require.resolve("typescript/bin/tsc"), "-p", path.join(here, "tsconfig.json"), "--outDir", outDir], { stdio: "inherit" });

// the stand-in player: the songs by name and their channel counts; like the old native
// players, it fails (here: throws) when asked for a channel the song does not have
const SONGS = { "big.it": 24, "small.xm": 4, "four.mod": 4 };
let channels = 0;
const asked = [];
const native = {
  load(uri) {
    if (!(uri in SONGS)) throw new Error(`cannot load ${uri}`);
    channels = SONGS[uri];
    return JSON.stringify({ title: uri, format: "test", timing: "test", channels, orders: [0], samples: [], usedChannels: [0], volumeColumn: false, protracker: false, fileSize: 1, rate: 48000 });
  },
  unload() {
    channels = 0;
  },
  shutdown() {
    channels = 0;
  },
  scopes(chans) {
    asked.push(chans.slice());
    for (const ch of chans) if (!(Number.isInteger(ch) && ch >= 0 && ch < channels)) throw new Error(`the player ended the app: scope of channel ${ch} (${channels} in the song)`);
    // each channel's 40 points are its channel number, to see that they come back in order
    return chans.flatMap((ch) => new Array(40).fill(ch / 100));
  },
};
const Module = require("module");
const orig = Module._resolveFilename;
Module._resolveFilename = function (req, ...a) {
  if (req === "expo-modules-core") return "expo-modules-core";
  return orig.call(this, req, ...a);
};
require.cache["expo-modules-core"] = { id: "expo-modules-core", filename: "expo-modules-core", loaded: true, exports: { requireNativeModule: () => native } };
const flat = new Array(40).fill(0);
const of = (ch) => new Array(40).fill(ch / 100);

function check(M) {
// nothing loaded: every channel is flat, and the player is not asked
asked.length = 0;
channels = 0;
assert.deepStrictEqual(M.scopes([0, 1]), [flat, flat]);
assert.strictEqual(asked.length, 0);

// the song's channels come from the player, in the order asked
M.load("big.it");
assert.deepStrictEqual(M.scopes([3, 0, 23]), [of(3), of(0), of(23)]);

// the next song has fewer channels; the screen still asks with the last song's
M.load("small.xm");
asked.length = 0;
const all24 = Array.from({ length: 24 }, (_, i) => i);
const sc = M.scopes(all24);
assert.strictEqual(sc.length, 24);
assert.deepStrictEqual(sc.slice(0, 4), [of(0), of(1), of(2), of(3)]);
for (let ch = 4; ch < 24; ch++) assert.deepStrictEqual(sc[ch], flat, `channel ${ch} is flat`);
assert.deepStrictEqual(asked, [[0, 1, 2, 3]], "only the song's channels reach the player");

// channels no song has
asked.length = 0;
assert.deepStrictEqual(M.scopes([-1, 1.5, NaN, 64, 2 ** 32, 1]), [flat, flat, flat, flat, flat, of(1)]);
assert.deepStrictEqual(asked, [[1]]);

// only channels the song does not have: the player is not asked at all
asked.length = 0;
assert.deepStrictEqual(M.scopes([10, 11]), [flat, flat]);
assert.strictEqual(asked.length, 0);
assert.deepStrictEqual(M.scopes([]), []);

// a song that fails to load leaves the last one (and its channels)
assert.throws(() => M.load("broken.xm"), /cannot load/);
assert.deepStrictEqual(M.scopes([3]), [of(3)]);

// unload and shutdown leave no song
M.unload();
assert.deepStrictEqual(M.scopes([0]), [flat]);
M.load("four.mod");
assert.deepStrictEqual(M.scopes([0]), [of(0)]);
M.shutdown();
assert.deepStrictEqual(M.scopes([0]), [flat]);
}

check(require(path.join(outDir, "modules/modplay/src/index.js")));

// the wrapper, over a module with no guard (it hands everything straight to the player)
const bare = {
  load: (uri) => JSON.parse(native.load(uri)),
  unload: () => native.unload(),
  shutdown: () => native.shutdown(),
  scopes: (chans) => {
    const f = native.scopes(chans);
    return chans.map((_, i) => f.slice(i * 40, i * 40 + 40));
  },
};
const moduleIndex = path.join(outDir, "modules/modplay/src/index.js");
require.cache[moduleIndex] = { id: moduleIndex, filename: moduleIndex, loaded: true, exports: bare };
check(require(path.join(outDir, "src/modplay.js")));

fs.rmSync(outDir, { recursive: true, force: true });
console.log("modplay module and src/modplay.ts: all tests passed");
