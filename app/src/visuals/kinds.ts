// What each instrument of a song is: "drums", "bass", "lead", "pad" or "other".
// The player's core guesses it from how the patterns use the instrument and how its sample
// sounds (app/core/src/kinds.rs) and lists it in the song info. A player built before that
// has no "kinds": then the instrument names are all there is (the same words as kinds.rs).

export const KINDS = ["drums", "bass", "lead", "pad", "other"] as const;
export type Kind = (typeof KINDS)[number];

export function kindFromName(name: string): Kind | null {
  const low = name.toLowerCase();
  const words = low.split(/[^a-z0-9]+/).filter(Boolean);
  const word = (list: string[]) => words.some((w) => list.includes(w));
  const part = (list: string[]) => list.some((k) => low.includes(k));
  // drums before bass: "bass drum"
  if (part(["kick", "snare", "hihat", "hi-hat", "hi hat", "cymbal", "crash", "drum", "perc", "clap", "shaker", "tambourine", "cowbell", "conga", "bongo", "timbale", "jingle", "rimshot", "bass dr"])
    || word(["bd", "sd", "hh", "hat", "chh", "ohh", "ride", "tom", "toms", "rim", "cym", "tamb", "kik", "snr"]))
    return "drums";
  if (part(["bass"]) || word(["bas", "sub", "808"])) return "bass";
  if (part(["pad", "string", "choir", "ahs", "aahs", "oohs", "organ", "strng", "atmos", "ambient", "warm"]) || word(["str", "strs", "chord", "chords"])) return "pad";
  if (part(["lead", "flute", "whistle", "recorder", "guitar", "sax", "trumpet", "clarinet", "piano", "oboe", "violin", "brass", "horn", "bell", "chime", "pluck", "pizz", "solo", "marimba", "vibra", "xylo", "harp", "synth", "melody", "arp"])
    || word(["gtr", "pno", "ep", "keys", "sqr", "saw", "tri"]))
    return "lead";
  return null;
}

/** The kind of every instrument (index = instrument number - 1) */
export function songKinds(info: { samples: string[]; kinds?: string[] }): Kind[] {
  if (info.kinds && info.kinds.length === info.samples.length) return info.kinds.map((k) => ((KINDS as readonly string[]).includes(k) ? (k as Kind) : "other"));
  return info.samples.map((n) => kindFromName(n) ?? "other");
}
