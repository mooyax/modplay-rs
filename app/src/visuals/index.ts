// The effects of the "Visual" view, in the order they are offered: the built-in ones, then the
// visual presets the user has added (JSON files, see preset/preset.ts). The copper bars, the
// MilkDrop style, the vector bobs and the pattern rain are presets themselves (presets/*.json);
// the aurora is still code, until presets have the layers it needs.
import { aurora } from "./aurora";
import { loadPreset } from "./preset/preset";
import { BUILTIN_PRESETS } from "./presets";
import type { VisualModule } from "./types";

const preset = (id: string) => loadPreset(BUILTIN_PRESETS[id], { builtin: true });

export const BUILTIN_VISUALS: VisualModule[] = [preset("copper"), preset("milk"), preset("bobs"), preset("rain"), aurora];
export const allVisuals = (custom: VisualModule[]) => [...BUILTIN_VISUALS, ...custom];
export const visualById = (id: string, custom: VisualModule[] = []) => allVisuals(custom).find((v) => v.id === id) ?? BUILTIN_VISUALS[0];
