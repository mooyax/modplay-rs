// Glyphs for text drawn in the visuals: a system font with katakana if there is one, and the
// pools of characters the pattern rain mixes with the pattern's own text.
import { Skia, type SkFont } from "@shopify/react-native-skia";
import { Platform } from "react-native";

export const KANA = "ｱｲｳｴｵｶｷｸｹｺｻｼｽｾｿﾀﾁﾂﾃﾄﾅﾆﾇﾈﾉﾊﾋﾌﾍﾎﾏﾐﾑﾒﾓﾔﾕﾖﾗﾘﾙﾚﾛﾜﾝ";
export const HEX = "0123456789ABCDEF-#";

/** a system font with katakana if there is one (else the glyphs are tracker text only) */
export function pickFont(size: number): { font: SkFont; kana: boolean } {
  const mgr = Skia.FontMgr.System();
  const families = Platform.OS === "ios" ? ["Hiragino Sans", "Menlo"] : ["Noto Sans CJK JP", "sans-serif", "monospace"];
  for (const fam of families) {
    try {
      const tf = mgr.matchFamilyStyle(fam, { weight: 400 });
      if (!tf) continue;
      const font = Skia.Font(tf, size);
      const kana = (font.getGlyphIDs("ｱ")[0] ?? 0) !== 0;
      if (kana || fam === families[families.length - 1]) return { font, kana };
    } catch {
      // try the next one
    }
  }
  return { font: Skia.Font(undefined, size), kana: false };
}
