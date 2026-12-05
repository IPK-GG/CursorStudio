"""给 node-test.js 生成几张大尺寸 PNG，用来验证 CUR 里的 PNG 压缩条目。"""
import os
from PIL import Image, ImageDraw

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "out", "png")
os.makedirs(OUT, exist_ok=True)

for size in (80, 96, 128, 192, 256):
    im = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    cx = size / 2
    top = size * 0.06
    head_bottom = size * 0.62
    stem_w = size * 0.20
    base_y = size * 0.94
    d.polygon([(cx, top), (cx + size * 0.42, head_bottom), (cx - size * 0.42, head_bottom)],
              fill=(240, 200, 60, 255))
    d.rectangle([cx - stem_w / 2, head_bottom - 1, cx + stem_w / 2, base_y],
                fill=(240, 200, 60, 255))
    im.save(os.path.join(OUT, "arrow-%d.png" % size))
    print("wrote arrow-%d.png %s" % (size, im.size))
