// Sample visual presets (JSON, see docs/visual-presets.md): the copper bars, the MilkDrop style
// and the vector bobs written as presets (they draw exactly like the built-in ones). They are
// not in the list until added from the settings ("Add the samples"), the same way as a preset
// file is imported: they show what a preset can do and are a start for one's own.
import bobs from "./bobs.json";
import copper from "./copper.json";
import milk from "./milk.json";

export const SAMPLE_PRESETS: unknown[] = [copper, milk, bobs];
