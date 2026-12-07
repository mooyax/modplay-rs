// The effects of the "Visual" view, in the order they are offered: the built-in ones, then the
// visual presets the user has added (JSON files, see preset/preset.ts).
import { aurora } from "./aurora";
import { bobs } from "./bobs";
import { copper } from "./copper";
import { milk } from "./milk";
import { rain } from "./rain";
import type { VisualModule } from "./types";

export const BUILTIN_VISUALS: VisualModule[] = [copper, milk, bobs, rain, aurora];
export const allVisuals = (custom: VisualModule[]) => [...BUILTIN_VISUALS, ...custom];
export const visualById = (id: string, custom: VisualModule[] = []) => allVisuals(custom).find((v) => v.id === id) ?? BUILTIN_VISUALS[0];
