// The effects of the "Visual" view, in the order they are offered.
import { aurora } from "./aurora";
import { bobs } from "./bobs";
import { copper } from "./copper";
import { milk } from "./milk";
import { PRESETS } from "./presets";
import { rain } from "./rain";
import type { VisualModule } from "./types";

export const VISUALS: VisualModule[] = [copper, milk, bobs, rain, aurora, ...PRESETS];
export const visualById = (id: string) => VISUALS.find((v) => v.id === id) ?? VISUALS[0];
