// The built-in visual presets (JSON, see docs/visual-presets.md): all the effects of the Visual
// view. They draw exactly like the code versions they replaced (copper.ts, milk.ts, bobs.ts,
// rain.ts, aurora.ts, kept for the test that checks it:
// tests/visual-presets/run.js). A built-in preset can be exported from the settings, as the
// start of one's own. swirl.json is new with the feedback warp and has no code version.
import aurora from "./aurora.json";
import bobs from "./bobs.json";
import copper from "./copper.json";
import milk from "./milk.json";
import rain from "./rain.json";
import swirl from "./swirl.json";

export const BUILTIN_PRESETS: Record<string, unknown> = { copper, milk, bobs, rain, aurora, swirl };
