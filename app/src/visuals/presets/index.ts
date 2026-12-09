// The built-in visual presets (JSON, see docs/visual-presets.md): all the effects of the Visual
// view. They draw exactly like the code versions they replaced (copper, milk, bobs, rain,
// aurora; kept in tests/visual-presets/reference for the test that checks it:
// tests/visual-presets/run.js). A built-in preset can be exported from the settings, as the
// start of one's own. scope.json (waveform) and kaleido.json (shape) are new and have no code version. (Swirl, the feedback warp, is a
// sample in docs/visuals: it looked too much like milk to be built in.)
import aurora from "./aurora.json";
import bobs from "./bobs.json";
import copper from "./copper.json";
import milk from "./milk.json";
import kaleido from "./kaleido.json";
import rain from "./rain.json";
import scope from "./scope.json";

export const BUILTIN_PRESETS: Record<string, unknown> = { copper, milk, bobs, rain, aurora, scope, kaleido };
