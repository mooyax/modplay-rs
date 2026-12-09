# Fonts

`FeatherplayAmiga-Regular.ttf` and `FeatherplayAmiga-Bold.ttf` are the Amiga theme's font:
[Topaz Unicode](https://gitlab.com/Screwtapello/topaz-unicode) KS13 by Screwtape (Latin, regular
and bold) merged with PixelMplus12 Bold by itouhiro (Japanese, from M+ BITMAP FONTS,
http://itouhiro.hatenablog.com/entry/20130602/font).

Built with `tools/fonts/merge.py` (fontTools):

    python3 tools/fonts/merge.py topaz_unicode_ks13_regular.ttf PixelMplus12-Bold.ttf FeatherplayAmiga-Regular.ttf Regular
    python3 tools/fonts/merge.py topaz_unicode_ks13_bold.ttf    PixelMplus12-Bold.ttf FeatherplayAmiga-Bold.ttf    Bold

Licences: `LICENSE-topaz-unicode.txt` (ISC) and `LICENSE-mplus-en.txt` / `LICENSE-mplus-ja.txt`
(M+ FONT LICENSE). The app shows both on its licences page (`src/fontLicense.ts`).
