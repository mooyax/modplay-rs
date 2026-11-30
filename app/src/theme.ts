// Themes: colours, corner rounding and borders. The pattern text is monospace in all.
import { Platform } from "react-native";

export type ThemeName = "dark" | "amiga" | "dos" | "light";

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
  dos: {
    name: "dos", bg: "#000080", panel: "#0000A8", panel2: "#00006E", text: "#FFFFFF", dim: "#C0C0C0", faint: "#4040C0",
    acc: "#FFFF55", note: "#55FFFF", onAcc: "#000080", patBg: "#000040", rowNow: "#008080", rowBeat: "#00005A", chipOn: "#0000A8",
    radius: 0, border: 1, borderColor: "#AAAAAA", statusBar: "light",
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
