import sys
from PIL import Image, ImageDraw, ImageFont, ImageFilter
W, H = 1024, 500
icon = Image.open(sys.argv[1]).convert("RGBA")
shot = Image.open(sys.argv[2]).convert("RGB")
out = sys.argv[3]
im = Image.new("RGB", (W, H)); d = ImageDraw.Draw(im)
for x in range(W):
    t = x / W
    d.line([(x, 0), (x, H)], fill=tuple(int(a + (b - a) * t) for a, b in zip((7, 27, 60), (16, 52, 96))))
ic = icon.resize((150, 150), Image.LANCZOS)
m = Image.new("L", ic.size, 0); ImageDraw.Draw(m).rounded_rectangle([0, 0, 149, 149], 34, fill=255)
im.paste(ic, (70, 95), m)
B = ImageFont.truetype("/usr/share/fonts/opentype/inter/Inter-Bold.otf", 68)
R = ImageFont.truetype("/usr/share/fonts/opentype/noto/NotoSansCJK-Medium.ttc", 30, index=0)
d.text((70, 275), "Featherplay", font=B, fill="white")
d.text((72, 362), "Amiga MOD / XM / S3M / IT", font=R, fill=(170, 200, 235))
d.text((72, 404), "Free · No ads · No tracking", font=R, fill=(170, 200, 235))
# the phone, cut off at the bottom edge
s = 430 / shot.width * 0.62
sw, sh = int(shot.width * s), int(shot.height * s)
ph = shot.resize((sw, sh), Image.LANCZOS)
x0, y0 = 690, 64
sh_ = Image.new("L", (W, H), 0); ImageDraw.Draw(sh_).rounded_rectangle([x0, y0 + 10, x0 + sw, y0 + sh + 10], 30, fill=160)
im.paste((0, 0, 0), (0, 0), sh_.filter(ImageFilter.GaussianBlur(20)))
pm = Image.new("L", ph.size, 0); ImageDraw.Draw(pm).rounded_rectangle([0, 0, sw - 1, sh - 1], 30, fill=255)
im.paste(ph, (x0, y0), pm)
im.save(out)
