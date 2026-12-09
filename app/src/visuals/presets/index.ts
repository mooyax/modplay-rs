// The built-in visual presets (JSON, see docs/visual-presets.md): all the effects of the Visual
// view. They draw exactly like the code versions they replaced (copper, milk, bobs, rain,
// aurora; kept in tests/visual-presets/reference for the test that checks it:
// tests/visual-presets/run.js). A built-in preset can be exported from the settings, as the
// start of one's own. swirl.json (the feedback warp) scope.json (waveform) and kaleido.json (shape) are new and have no code version.
// hyperwarp, superscope, neon-mandala, tracker-fire and liquid-neon are louder effects after
// Winamp's MilkDrop and AVS (a zoom tunnel, a 3-D superscope, a mirror, a fire, a liquid warp).
import aurora from "./aurora.json";
import hyperwarp from "./hyperwarp.json";
import liquidNeon from "./liquid-neon.json";
import neonMandala from "./neon-mandala.json";
import superscope from "./superscope.json";
import trackerFire from "./tracker-fire.json";
import bobs from "./bobs.json";
import copper from "./copper.json";
import milk from "./milk.json";
import kaleido from "./kaleido.json";
import rain from "./rain.json";
import scope from "./scope.json";
import swirl from "./swirl.json";

export const BUILTIN_PRESETS: Record<string, unknown> = { copper, milk, bobs, rain, aurora, swirl, scope, kaleido,
  hyperwarp, superscope, "neon-mandala": neonMandala, "tracker-fire": trackerFire, "liquid-neon": liquidNeon };
