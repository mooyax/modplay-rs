// The effects of the "Visual" view, in the order they are offered: the built-in ones, then the
// visual presets the user has added. All of them are presets (JSON, see preset/preset.ts and
// docs/visual-presets.md); the built-in ones are in presets/*.json. (The code versions they
// replaced are kept in tests/visual-presets/reference, for the test that checks they draw the same.)
import { loadPreset } from "./preset/preset";
import { BUILTIN_PRESETS } from "./presets";
import type { VisualModule } from "./types";

const preset = (id: string) => loadPreset(BUILTIN_PRESETS[id], { builtin: true });

export const BUILTIN_VISUALS: VisualModule[] = ["copper", "milk", "bobs", "rain", "aurora", "swirl", "scope", "kaleido",
  "hyperwarp", "superscope", "neon-mandala", "tracker-fire", "liquid-neon"].map(preset);
export const allVisuals = (custom: VisualModule[]) => [...BUILTIN_VISUALS, ...custom];
export const visualById = (id: string, custom: VisualModule[] = []) => allVisuals(custom).find((v) => v.id === id) ?? BUILTIN_VISUALS[0];
