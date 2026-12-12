// The built-in visual presets (JSON, see docs/visual-presets.md): all the effects of the Visual
// view. They draw exactly like the code versions they replaced (copper, milk, bobs, rain,
// aurora; kept in tests/visual-presets/reference for the test that checks it:
// tests/visual-presets/run.js). A built-in preset can be exported from the settings, as the
// start of one's own. scope.json (waveform) and kaleido.json (shape) are new and have no code version. (Swirl, the feedback warp, is a
// sample in docs/visuals: it looked too much like milk to be built in.) superscope, tracker-fire and
// liquid-neon are louder ones after Winamp's MilkDrop and AVS (a 3-D superscope, a fire, a liquid warp).
// prism shows hue (on the waveform, points and sparks); full-course puts blur, hue, tint and the
// built-in beat and bar together. ripple is water over a picture (the two-buffer ripple), stirred by
// the notes. starfield, echo, mosaic, interference, dot-plane and bump show the classic effects of those
// names (stars flying out of the middle, MilkDrop's video echo, AVS's mosaic, interferences, dot
// plane and bump).
import bump from "./bump.json";
import dotPlane from "./dot-plane.json";
import echo from "./echo.json";
import interference from "./interference.json";
import mosaic from "./mosaic.json";
import starfield from "./starfield.json";
import fullCourse from "./full-course.json";
import prism from "./prism.json";
import ripple from "./ripple.json";
import aurora from "./aurora.json";
import liquidNeon from "./liquid-neon.json";
import superscope from "./superscope.json";
import trackerFire from "./tracker-fire.json";
import bobs from "./bobs.json";
import copper from "./copper.json";
import milk from "./milk.json";
import kaleido from "./kaleido.json";
import rain from "./rain.json";
import scope from "./scope.json";

export const BUILTIN_PRESETS: Record<string, unknown> = { copper, milk, bobs, rain, aurora, scope, kaleido,
  superscope, "tracker-fire": trackerFire, "liquid-neon": liquidNeon, prism,
  "full-course": fullCourse, ripple, starfield, echo, mosaic, interference, "dot-plane": dotPlane, bump };
