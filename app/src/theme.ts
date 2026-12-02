// Themes: colours, corner rounding and borders. The pattern text is monospace in all.
import { Platform } from "react-native";

export type ThemeName = "dark" | "amiga" | "mui" | "light";

export type Theme = {
  name: ThemeName;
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
  /** 3D frames (light top-left, dark bottom-right) in place of flat borders */
  bevel?: { light: string; dark: string };
  statusBar: "light" | "dark";
};

export const THEMES: Record<ThemeName, Theme> = {
  dark: {
    name: "dark", bg: "#0E1216", panel: "#161C22", panel2: "#1C242B", text: "#E8EEF2", dim: "#8E9DA8", faint: "#3C4852",
    acc: "#5FD3B5", note: "#F2B36B", onAcc: "#0E1216", patBg: "#0A0D10", rowNow: "#24413B", rowBeat: "#11161A", chipOn: "#1E3A35",
    radius: 12, border: 0, borderColor: "transparent", statusBar: "light",
  },
  amiga: {
    name: "amiga", bg: "#0055AA", panel: "#003F80", panel2: "#00336A", text: "#FFFFFF", dim: "#D2DEEE", faint: "#4D6F9F",
    acc: "#FF8800", note: "#FFFFFF", onAcc: "#000000", patBg: "#000000", rowNow: "#0055AA", rowBeat: "#0A0A1A", chipOn: "#003F80",
    radius: 0, border: 2, borderColor: "#FFFFFF", statusBar: "light",
  },
  // Amiga's MUI look: grey panels with 3D bevelled frames, black text, blue selection
  mui: {
    name: "mui", bg: "#A8A8A8", panel: "#B8B8B8", panel2: "#9C9C9C", text: "#000000", dim: "#262626", faint: "#7A7A7A",
    acc: "#3B5BA5", note: "#000000", onAcc: "#FFFFFF", patBg: "#CFCFCF", rowNow: "#8CA3D6", rowBeat: "#C2C2C2", chipOn: "#8CA3D6",
    radius: 0, border: 2, borderColor: "#505050", bevel: { light: "#EEEEEE", dark: "#4A4A4A" }, statusBar: "dark",
  },
  light: {
    name: "light", bg: "#F4F1EA", panel: "#FFFFFF", panel2: "#ECE7DC", text: "#1F2328", dim: "#5A656D", faint: "#C9C2B4",
    acc: "#1F7A6B", note: "#9A4F12", onAcc: "#FFFFFF", patBg: "#FFFFFF", rowNow: "#D3EBE4", rowBeat: "#F6F2EA", chipOn: "#D3EBE4",
    radius: 12, border: 0, borderColor: "transparent", statusBar: "dark",
  },
};

/** colours for the most used instruments in the overview (told apart by lightness too) */
export const INSTRUMENT_COLORS = ["#5FD3B5", "#F2B36B", "#8FB8FF", "#E58FB5", "#C9E27A", "#B49BFF", "#F07B6B", "#7FD4F0"];

export const MONO = Platform.select({ ios: "Menlo", default: "monospace" });

/** a frame's border: raised (buttons, panels) or recessed (lists, the pattern) */
export function frame(t: Theme, kind: "raised" | "recessed" = "raised") {
  if (!t.bevel) return { borderWidth: t.border, borderColor: t.borderColor };
  const [a, b] = kind === "raised" ? [t.bevel.light, t.bevel.dark] : [t.bevel.dark, t.bevel.light];
  return { borderWidth: t.border, borderTopColor: a, borderLeftColor: a, borderBottomColor: b, borderRightColor: b };
}
