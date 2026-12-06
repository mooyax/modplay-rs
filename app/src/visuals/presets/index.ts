// Visuals written as presets (JSON, see docs/visual-presets.md). For now the JSON versions of
// three built-in visuals, offered next to the code versions to compare them.
import { loadPreset } from "../preset/preset";
import type { VisualModule } from "../types";
import bobs from "./bobs.json";
import copper from "./copper.json";
import milk from "./milk.json";

export const PRESETS: VisualModule[] = [copper, milk, bobs].map((p) => loadPreset(p));
