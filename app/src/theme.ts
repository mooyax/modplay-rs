// Themes: colours, corner rounding, borders and (optionally) a bitmap font. The pattern text is
// monospace in all (the Amiga theme's Topaz is monospace too).
import { PixelRatio, Platform, StyleSheet } from "react-native";

/**
 * A theme: a module of data only (no code), so it can also come from a file the user opens
 * (a theme file: this object as JSON, with "featherplayTheme": 1). Built-in themes are listed
 * in BUILTIN_THEMES; to add one, add an entry there.
 */
export type Theme = {
  id: string;
  name: { ja: string; en: string };
  author?: string;
  bg: string;
  panel: string;
  panel2: string;
  text: string;
  dim: string;
  /** empty pattern fields, unlit meters */
  faint: string;
  acc: string;
  /** notes in the pattern */
  note: string;
  /** text on an `acc` background */
  onAcc: string;
  patBg: string;
  rowNow: string;
  rowBeat: string;
  chipOn: string;
  radius: number;
  border: number;
  borderColor: string;
  /**
   * 3D frames (light top-left, dark bottom-right) in place of flat borders. With halfLight and
   * halfDark, a second, inner line in between colours softens the frame (MUI's half shine/shadow);
   * "stepped" corners are rounded off in steps of whole pixels, as on the Amiga.
   */
  bevel?: { light: string; dark: string; halfLight?: string; halfDark?: string; corner?: "square" | "stepped" };
  statusBar: "light" | "dark";
  /**
   * A built-in bitmap font for all text: "amiga" is Topaz (the Amiga's system font) with
   * Japanese from PixelMplus12. Sizes are rounded so every font pixel covers whole device pixels.
   */
  font?: "amiga";
};

export const COLOR_KEYS = ["bg", "panel", "panel2", "text", "dim", "faint", "acc", "note", "onAcc", "patBg", "rowNow", "rowBeat", "chipOn", "borderColor"] as const;

export const BUILTIN_THEMES: Theme[] = [
  {
    id: "dark", name: { ja: "ダーク", en: "Dark" },
    bg: "#0E1216", panel: "#161C22", panel2: "#1C242B", text: "#E8EEF2", dim: "#8E9DA8", faint: "#3C4852",
    acc: "#5FD3B5", note: "#F2B36B", onAcc: "#0E1216", patBg: "#0A0D10", rowNow: "#24413B", rowBeat: "#11161A", chipOn: "#1E3A35",
    radius: 12, border: 0, borderColor: "transparent", statusBar: "light",
  },
  {
    id: "amiga", name: { ja: "Amiga", en: "Amiga" },
    bg: "#0055AA", panel: "#003F80", panel2: "#00336A", text: "#FFFFFF", dim: "#D2DEEE", faint: "#4D6F9F",
    acc: "#FF8800", note: "#FFFFFF", onAcc: "#000000", patBg: "#000000", rowNow: "#0055AA", rowBeat: "#0A0A1A", chipOn: "#003F80",
    radius: 0, border: 2, borderColor: "#FFFFFF", statusBar: "light", font: "amiga",
  },
  // Amiga's MUI look: grey panels with 3D bevelled frames, black text, blue selection
  {
    id: "mui", name: { ja: "MUI", en: "MUI" },
    bg: "#A8A8A8", panel: "#B8B8B8", panel2: "#9C9C9C", text: "#000000", dim: "#262626", faint: "#7A7A7A",
    acc: "#3B5BA5", note: "#000000", onAcc: "#FFFFFF", patBg: "#CFCFCF", rowNow: "#8CA3D6", rowBeat: "#C2C2C2", chipOn: "#8CA3D6",
    radius: 0, border: 2, borderColor: "#505050",
    bevel: { light: "#FFFFFF", halfLight: "#D4D4D4", dark: "#2E2E2E", halfDark: "#7E7E7E", corner: "stepped" }, statusBar: "dark",
  },
  {
    id: "light", name: { ja: "ライト", en: "Light" },
    bg: "#F4F1EA", panel: "#FFFFFF", panel2: "#ECE7DC", text: "#1F2328", dim: "#5A656D", faint: "#C9C2B4",
    acc: "#1F7A6B", note: "#9A4F12", onAcc: "#FFFFFF", patBg: "#FFFFFF", rowNow: "#D3EBE4", rowBeat: "#F6F2EA", chipOn: "#D3EBE4",
    radius: 12, border: 0, borderColor: "transparent", statusBar: "dark",
  },
];

export const findTheme = (id: string, extra: Theme[] = []) => [...BUILTIN_THEMES, ...extra].find((t) => t.id === id) ?? BUILTIN_THEMES[0];

const COLOR = /^(#[0-9a-fA-F]{3,8}|transparent|rgba?\([\d\s.,%]+\))$/;

/** A theme file's JSON -> a theme (missing values from Dark), or an error message. */
export function parseTheme(json: string): Theme | string {
  let o: any;
  try {
    o = JSON.parse(json);
  } catch {
    return "not JSON";
  }
  if (!o || typeof o !== "object" || o.featherplayTheme !== 1) return 'not a theme file ("featherplayTheme": 1)';
  const base = BUILTIN_THEMES[0];
  const id = String(o.id ?? "").trim();
  if (!/^[A-Za-z0-9_-]{1,40}$/.test(id)) return "id: letters, digits, - or _ (up to 40)";
  if (BUILTIN_THEMES.some((t) => t.id === id)) return `id "${id}" is a built-in theme`;
  const name = typeof o.name === "string" ? { ja: o.name, en: o.name } : { ja: String(o.name?.ja ?? o.name?.en ?? id), en: String(o.name?.en ?? o.name?.ja ?? id) };
  const t: Theme = { ...base, id, name: { ja: name.ja.slice(0, 30), en: name.en.slice(0, 30) }, author: o.author ? String(o.author).slice(0, 60) : undefined, bevel: undefined };
  for (const k of COLOR_KEYS) {
    if (o[k] === undefined) continue;
    if (typeof o[k] !== "string" || !COLOR.test(o[k].trim())) return `${k}: not a colour`;
    (t as any)[k] = o[k].trim();
  }
  if (o.radius !== undefined) t.radius = Math.max(0, Math.min(24, Number(o.radius) || 0));
  if (o.border !== undefined) t.border = Math.max(0, Math.min(4, Number(o.border) || 0));
  if (o.bevel && COLOR.test(String(o.bevel.light)) && COLOR.test(String(o.bevel.dark))) {
    t.bevel = { light: o.bevel.light, dark: o.bevel.dark };
    if (COLOR.test(String(o.bevel.halfLight)) && COLOR.test(String(o.bevel.halfDark))) {
      t.bevel.halfLight = o.bevel.halfLight;
      t.bevel.halfDark = o.bevel.halfDark;
    }
    if (o.bevel.corner === "stepped") t.bevel.corner = "stepped";
  }
  t.statusBar = o.statusBar === "dark" ? "dark" : "light";
  if (o.font === "amiga") t.font = "amiga";
  return t;
}

/** A theme as a theme file (to share, or to start a new theme from). */
export function themeFile(t: Theme): string {
  const { id, name, author, ...rest } = t;
  return JSON.stringify({ featherplayTheme: 1, id, name, author: author ?? "", ...rest }, null, 2) + "\n";
}

/** colours for the most used instruments in the overview (told apart by lightness too) */
export const INSTRUMENT_COLORS = ["#5FD3B5", "#F2B36B", "#8FB8FF", "#E58FB5", "#C9E27A", "#B49BFF", "#F07B6B", "#7FD4F0"];

export const MONO = Platform.select({ ios: "Menlo", default: "monospace" });

/** the families of the built-in fonts, as App loads them */
export const FONTS = { amiga: { regular: "FeatherplayAmiga", bold: "FeatherplayAmiga-Bold" } } as const;

const CJK = /[\u3000-\u9fff\uf900-\ufaff\uff00-\uffef]/;
const BOLD = new Set(["bold", "600", "700", "800", "900"]);

/**
 * The style that puts a text in the theme's font, or undefined (no font, or not loaded yet).
 * The font is 16 units wide per em: a size of n × 16 device pixels keeps it sharp. Latin (Topaz,
 * whose capitals fill 7/8 of the em) gets about 0.82 of the asked size, so it looks as big as the
 * system font; a text with Japanese (12 of the 16 units) gets about 1.05 of it. Never more than
 * 1.25 × for latin-only text, so pattern columns sized for Menlo still fit (Topaz is 0.5 em wide).
 */
export function fontStyle(t: Theme, style: any, text: string) {
  if (!t.font) return undefined;
  const s = StyleSheet.flatten(style) ?? {};
  const fs = typeof s.fontSize === "number" ? s.fontSize : 14;
  const r = PixelRatio.get();
  const cjk = CJK.test(text);
  let n = Math.max(1, Math.round(((cjk ? 1.05 : 0.82) * fs * r) / 16));
  while (!cjk && n > 1 && (n * 16) / r > 1.25 * fs) n--;
  const size = (n * 16) / r;
  const f = FONTS[t.font];
  return {
    fontFamily: BOLD.has(String(s.fontWeight)) ? f.bold : f.regular,
    fontWeight: "normal" as const,
    fontStyle: "normal" as const,
    fontSize: size,
    letterSpacing: 0,
    lineHeight: typeof s.lineHeight === "number" ? Math.max(s.lineHeight, size) : undefined,
  };
}

/** the strings in a Text's children (to tell whether it has Japanese) */
export function textOf(c: any): string {
  if (c == null || typeof c === "boolean") return "";
  if (typeof c === "string" || typeof c === "number") return String(c);
  if (Array.isArray(c)) return c.map(textOf).join("");
  return c.props ? textOf(c.props.children) : "";
}

/**
 * One "Amiga pixel" for bevels: about 1.25 dp (an Amiga pixel as seen on a monitor, held at a
 * phone's distance), rounded to whole device pixels (2 at least) so the lines are never blurred.
 */
export const AP = Math.max(2, Math.round(PixelRatio.get() * 1.25)) / PixelRatio.get();

/** how wide a bevelled frame is: two lines with half colours or stepped corners, else one */
export const bevelWidth = (t: Theme) => (!t.bevel ? 0 : t.bevel.corner === "stepped" || (t.bevel.halfLight && t.bevel.halfDark) ? 2 * AP : AP);

/**
 * a frame's border. In a theme with `bevel`, this only keeps the room (a transparent border):
 * the bevel itself is drawn by <BevelEdge> (ui.tsx), the frame's last child.
 */
export function frame(t: Theme, _kind: "raised" | "recessed" = "raised") {
  if (!t.bevel) return { borderWidth: t.border, borderColor: t.borderColor };
  return { borderWidth: bevelWidth(t), borderColor: "transparent" };
}
