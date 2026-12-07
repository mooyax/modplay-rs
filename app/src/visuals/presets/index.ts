// The built-in visual presets (JSON, see docs/visual-presets.md): the copper bars, the MilkDrop
// style, the vector bobs and the pattern rain. They draw exactly like the code versions they
// replaced (copper.ts, milk.ts, bobs.ts, rain.ts, kept for the test that checks it:
// tests/visual-presets/run.js). A built-in preset can be exported from the settings, as the
// start of one's own.
import bobs from "./bobs.json";
import copper from "./copper.json";
import milk from "./milk.json";
import rain from "./rain.json";

export const BUILTIN_PRESETS: Record<string, unknown> = { copper, milk, bobs, rain };
