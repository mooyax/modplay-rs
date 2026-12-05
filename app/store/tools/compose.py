import sys, os
from PIL import Image, ImageDraw, ImageFont, ImageFilter
SRC, OUT = sys.argv[1], sys.argv[2]
os.makedirs(OUT, exist_ok=True)
CAP = {
 "ja": ["曲の中身が、見える。", "音符に合わせて動くビジュアル", "多チャンネルの曲もひと目で", "横にすれば全画面", "手持ちの曲もすぐ聴ける", "Amiga も MUI も。\nテーマで着せ替え"],
 "en": ["See inside every song.", "Visuals that move\nwith the notes", "Big multichannel songs\nat a glance", "Turn it sideways\nfor full screen", "Play your own files\nright away", "Amiga, MUI and more.\nChange the look."],
}
NAMES = ["1-detail", "2-bobs", "3-notes", "4-fullscreen", "5-library", "6-settings"]
JP = "/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc"
def font(lang, size):
    return ImageFont.truetype(JP, size, index=0)  # index 0 = JP in NotoSansCJK
def bg(w, h):
    top, bot = (7, 27, 60), (16, 52, 96)
    im = Image.new("RGB", (w, h))
    d = ImageDraw.Draw(im)
    for y in range(h):
        t = y / h
        d.line([(0, y), (w, y)], fill=tuple(int(a + (b - a) * t) for a, b in zip(top, bot)))
    return im
def rounded(im, r):
    m = Image.new("L", im.size, 0)
    ImageDraw.Draw(m).rounded_rectangle([0, 0, im.size[0] - 1, im.size[1] - 1], r, fill=255)
    return m
for plat, (W, H) in [("ios", (1320, 2868)), ("android", (1440, 2560))]:
    for lang in ["ja", "en"]:
        for i, n in enumerate(NAMES):
            shot = Image.open(f"{SRC}/{plat}-{lang}-{n}.png").convert("RGB")
            canvas = bg(W, H)
            d = ImageDraw.Draw(canvas)
            cap = CAP[lang][i]
            size = int(W * (0.075 if lang == "ja" else 0.072))
            f = font(lang, size)
            # shrink until every line fits
            while max(d.textlength(l, font=f) for l in cap.split("\n")) > W * 0.88:
                size -= 4; f = font(lang, size)
            # the caption band is two lines high whatever the caption, so every screenshot sits alike
            band_top, band_h = int(H * 0.05), int(W * 0.072 * 2.6)
            box = d.multiline_textbbox((0, 0), cap, font=f, align="center", spacing=int(size * 0.25))
            ty = band_top + (band_h - (box[3] - box[1])) / 2 - box[1]
            d.multiline_text((W / 2, ty), cap, font=f, fill=(255, 255, 255), anchor="ma", align="center", spacing=int(size * 0.25))
            # the screenshot, scaled to fit below the caption
            y0 = band_top + band_h + int(H * 0.035)
            avail_h = H - y0 - int(H * 0.03)
            s = min(avail_h / shot.height, W * 0.84 / shot.width)
            sw, sh = int(shot.width * s), int(shot.height * s)
            shot = shot.resize((sw, sh), Image.LANCZOS)
            x0 = (W - sw) // 2
            r = int(sw * (0.09 if plat == "ios" else 0.05))
            shadow = Image.new("L", (W, H), 0)
            ImageDraw.Draw(shadow).rounded_rectangle([x0, y0 + 12, x0 + sw, y0 + sh + 12], r, fill=150)
            shadow = shadow.filter(ImageFilter.GaussianBlur(28))
            canvas.paste(Image.new("RGB", (W, H), (0, 0, 0)), (0, 0), shadow)
            # a thin frame
            ImageDraw.Draw(canvas).rounded_rectangle([x0 - 6, y0 - 6, x0 + sw + 6, y0 + sh + 6], r + 6, fill=(30, 40, 55))
            canvas.paste(shot, (x0, y0), rounded(shot, r))
            canvas.save(f"{OUT}/{plat}-{lang}-{n}.png", optimize=True)
            print(plat, lang, n)
