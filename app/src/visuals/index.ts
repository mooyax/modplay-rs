// The effects of the "Visual" view, in the order they are offered.
import { bobs } from "./bobs";
import { copper } from "./copper";
import { milk } from "./milk";
import { rain } from "./rain";
import type { VisualModule } from "./types";

export const VISUALS: VisualModule[] = [copper, milk, bobs, rain];
export const visualById = (id: string) => VISUALS.find((v) => v.id === id) ?? VISUALS[0];
