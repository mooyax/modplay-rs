# Featherplay Amiga font: Topaz Unicode KS13 (Latin, ISC) + PixelMplus12 (Japanese, M+ FONT LICENSE).
# PixelMplus12 draws on 12 square pixels per 1000-unit em; Topaz on 100-unit-wide (200-tall) pixels
# in a 1600-unit em. Each PixelMplus pixel becomes 100 x 100 units, snapped to the grid, so both
# stay sharp at the same sizes.
import sys
from fontTools.ttLib import TTFont
from fontTools.ttLib.tables._g_l_y_f import Glyph, GlyphCoordinates
from fontTools.ttLib.tables import ttProgram

topaz_path, pm_path, out_path, style = sys.argv[1:5]
T = TTFont(topaz_path)
P = TTFont(pm_path)
tg, pg = T["glyf"], P["glyf"]
tcmap = T.getBestCmap()
pcmap = P.getBestCmap()
PX = 1000 / 12          # a PixelMplus pixel
Y0 = -117               # its lowest row
def sx(x): return round(x / PX) * 100
def sy(y): return round((y - Y0) / PX) * 100 - 100   # rows land on ..., -100, 0, 100, ...

order = T.getGlyphOrder()
added = {}
for cp, gname in sorted(pcmap.items()):
    if cp in tcmap or cp < 0x80:
        continue
    src = pg[gname]
    new = Glyph()
    if src.numberOfContours == 0:
        new.numberOfContours = 0
    else:
        coords, ends, flags = src.getCoordinates(pg)
        new.coordinates = GlyphCoordinates([(sx(x), sy(y)) for x, y in coords])
        new.endPtsOfContours = list(ends)
        new.flags = bytearray(flags)
        new.numberOfContours = len(ends)
        new.program = ttProgram.Program()
        new.program.fromBytecode(b"")
    name = f"pm_{cp:04X}"
    tg.glyphs[name] = new
    order.append(name)
    adv = P["hmtx"][gname][0]
    T["hmtx"].metrics[name] = (round(adv / PX) * 100, 0)
    added[cp] = name
T.setGlyphOrder(order)
for g in added.values():
    tg[g].recalcBounds(tg)
    T["hmtx"].metrics[g] = (T["hmtx"].metrics[g][0], getattr(tg[g], "xMin", 0))
for table in T["cmap"].tables:
    if table.isUnicode():
        for cp, name in added.items():
            if table.format in (4,) and cp > 0xFFFF:
                continue
            table.cmap[cp] = name
# a format 12 table, so every code point is found
from fontTools.ttLib.tables._c_m_a_p import cmap_format_12
if not any(t.format == 12 for t in T["cmap"].tables):
    t12 = cmap_format_12(12); t12.platformID, t12.platEncID, t12.language = 3, 10, 0
    t12.cmap = dict(T.getBestCmap()); t12.cmap.update(added)
    T["cmap"].tables.append(t12)
T["maxp"].numGlyphs = len(order)
fam = "Featherplay Amiga"
full = f"{fam} {style}" if style != "Regular" else fam
ps = f"FeatherplayAmiga-{style}"
notice = ("Latin: Topaz Unicode KS13 by Screwtape (ISC licence). Japanese: PixelMplus12 by itouhiro, "
          "Copyright (C) 2002-2013 M+ FONTS PROJECT (M+ FONT LICENSE). Merged for Featherplay.")
nm = T["name"]
nm.names = [r for r in nm.names if r.nameID not in (0, 1, 2, 3, 4, 6, 13, 16, 17)]
for pid, eid, lang in ((3, 1, 0x409), (1, 0, 0)):
    for nid, val in ((0, notice), (1, fam), (2, style), (3, f"{ps} 1.0"), (4, full), (6, ps), (13, notice)):
        nm.setName(val, nid, pid, eid, lang)
T["OS/2"].xAvgCharWidth = 800
T.save(out_path)
print(out_path, "added", len(added), "glyphs; total", len(order))
