# -*- coding: utf-8 -*-
"""make-theme-preview.py —— 把导出的主题包做成一张"这就是输出"的说明图

拆开 .cur 的 7 档条目、逐个解码，排版成：
  左：文件清单
  右上：17 个槽位在浅/深底色上的样子（含热点红叉）
  下：装到桌面上的模拟效果

用法：python test/make-theme-preview.py
"""
import io
import os
import struct
import zipfile
from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(ROOT, "out")
ZIP = os.path.join(OUT, "downloads", "我的光标.zip")
WORK = os.path.join(OUT, "theme-demo")
PREVIEW = os.path.join(OUT, "theme-preview.png")

FONT_REG = r"C:\Windows\Fonts\msyh.ttc"
FONT_BOLD = r"C:\Windows\Fonts\msyhbd.ttc"


def font(size, bold=False):
    path = FONT_BOLD if bold and os.path.exists(FONT_BOLD) else FONT_REG
    try:
        return ImageFont.truetype(path, size)
    except Exception:
        return ImageFont.load_default()


def decode_cur(path):
    """返回 (entries, best_image, best_width, (hx, hy, base_w))"""
    with open(path, "rb") as f:
        data = f.read()
    _reserved, _kind, count = struct.unpack_from("<HHH", data, 0)
    entries = []
    for i in range(count):
        d = 6 + 16 * i
        w, h = data[d], data[d + 1]
        hx, hy = struct.unpack_from("<HH", data, d + 4)
        size, off = struct.unpack_from("<II", data, d + 8)
        entries.append({
            "w": w or 256, "h": h or 256, "hx": hx, "hy": hy,
            "len": size, "off": off,
            "png": data[off:off + 4] == b"\x89PNG"
        })

    png_entries = [e for e in entries if e["png"]]
    if png_entries:
        best = max(png_entries, key=lambda e: e["w"])
        blob = data[best["off"]:best["off"] + best["len"]]
        img = Image.open(io.BytesIO(blob)).convert("RGBA")
        return entries, img, best["w"], (best["hx"], best["hy"], best["w"])

    dib = max(entries, key=lambda e: e["w"])
    off = dib["off"]
    _hs, bw, bh, _planes, _bpp, _comp, _isz = struct.unpack_from("<IiiHHII", data, off)
    h = abs(bh) // 2
    w = bw
    row = w * 4
    xor = data[off + 40: off + 40 + row * h]
    img = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    px = img.load()
    for y in range(h):
        src_row = (h - 1 - y) * row
        for x in range(w):
            b, g, r, a = xor[src_row + x * 4: src_row + x * 4 + 4]
            px[x, y] = (r, g, b, a)
    return entries, img, w, (dib["hx"], dib["hy"], w)


def checker(w, h=None, dark=False):
    h = h or w
    img = Image.new("RGB", (w, h), (246, 244, 238) if not dark else (26, 26, 32))
    d = ImageDraw.Draw(img)
    step = max(6, w // 8)
    for y in range(0, h, step):
        for x in range(0, w, step):
            if (x // step + y // step) % 2 == 0:
                d.rectangle([x, y, x + step - 1, y + step - 1],
                            fill=(232, 228, 220) if not dark else (34, 34, 42))
    return img


def paste_cursor(canvas, img, size, pos, hotspot=None):
    if size != img.width:
        img = img.resize((size, size), Image.LANCZOS)
    canvas.alpha_composite(img, (int(pos[0]), int(pos[1])))
    if hotspot:
        hx, hy = hotspot
        cx, cy = int(pos[0]) + hx, int(pos[1]) + hy
        d = ImageDraw.Draw(canvas)
        d.line([cx - 5, cy, cx + 5, cy], fill=(255, 60, 60, 235), width=1)
        d.line([cx, cy - 5, cx, cy + 5], fill=(255, 60, 60, 235), width=1)


LABEL_CN = {
    "Arrow": "正常选择", "Help": "帮助", "AppStarting": "后台运行", "Wait": "忙碌",
    "Crosshair": "精确选择", "IBeam": "文本", "NWPen": "手写", "No": "不可用",
    "SizeNS": "垂直调整", "SizeWE": "水平调整", "SizeNWSE": "对角↖↘", "SizeNESW": "对角↗↙",
    "SizeAll": "移动", "UpArrow": "候选", "Hand": "链接", "Pin": "位置", "Person": "人员"
}


def main():
    os.makedirs(WORK, exist_ok=True)
    if not os.path.exists(ZIP):
        raise SystemExit("先跑 test/export-demo.js 生成 zip")
    with zipfile.ZipFile(ZIP) as z:
        infos = z.infolist()
        z.extractall(WORK)

    W, H = 1600, 1240
    canvas = Image.new("RGBA", (W, H), (246, 244, 239, 255))
    d = ImageDraw.Draw(canvas)

    zip_size = os.path.getsize(ZIP) / 1024
    d.text((44, 32), "点「下载整套主题 .zip」之后，你手里就是这一包",
           font=font(30, True), fill=(28, 27, 25))
    d.text((44, 76), "我的光标.zip · %.0f KB · 17 个光标（各 7 档）+ scheme.json + 安装脚本 + 说明" % zip_size,
           font=font(15), fill=(110, 106, 97))

    # ---------------- 左：文件清单 ----------------
    left = (44, 126, 430, 880)
    d.rounded_rectangle(left, radius=14, fill=(255, 255, 255), outline=(228, 223, 212))
    y = left[1] + 16
    d.text((left[0] + 18, y), "包里的东西", font=font(16, True), fill=(60, 58, 53))
    y += 30
    cursors = [i for i in infos if i.filename.startswith("Cursors/")]
    d.text((left[0] + 18, y), "Cursors/", font=font(14, True), fill=(70, 68, 62))
    d.text((left[0] + 100, y), "%d 个光标 · 每个 32–256 共 7 档" % len(cursors),
           font=font(12), fill=(110, 106, 97))
    y += 24
    for info in cursors:
        d.text((left[0] + 30, y), info.filename.split("/")[-1], font=font(12), fill=(70, 68, 62))
        y += 18
    y += 8
    for info in infos:
        if info.filename.startswith("Cursors/"):
            continue
        d.text((left[0] + 18, y), info.filename, font=font(12, True), fill=(60, 58, 53))
        d.text((left[0] + 250, y), "%.1f KB" % (info.file_size / 1024), font=font(12), fill=(120, 116, 108))
        y += 20
    y += 8
    for line in ["安装：双击 安装.cmd，或右键 install.inf → 安装",
                 "卸载：双击 卸载.cmd（还原装之前的指针设置）"]:
        d.text((left[0] + 18, y), line, font=font(11), fill=(120, 116, 108))
        y += 18

    y += 14
    d.line([left[0] + 18, y, left[2] - 18, y], fill=(228, 223, 212))
    y += 14
    d.text((left[0] + 18, y), "为什么每档都塞 7 个尺寸？", font=font(13, True), fill=(60, 58, 53))
    y += 22
    for line in ["1280×720 + 100% 缩放：系统用 32px",
                 "1920×1080 + 125%：用 48px",
                 "4K + 150%：用 96 或 128px",
                 "所以同一套光标在不同屏幕上都不糊"]:
        d.text((left[0] + 18, y), line, font=font(11), fill=(110, 106, 97))
        y += 18

    # ---------------- 右上：17 个槽位 ----------------
    slots = [c.filename.split("/")[-1].rsplit(".", 1)[0] for c in cursors]
    grid_x, grid_y = 466, 126
    cols, cell_w, cell_h = 4, 268, 150
    tile_w, tile_h = 236, 140
    x, y = grid_x, grid_y
    for idx, name in enumerate(slots):
        dark = idx % 2 == 1
        canvas.alpha_composite(checker(tile_w, tile_h, dark=dark).convert("RGBA"), (x, y))
        _entries, img, best, hs = decode_cur(os.path.join(WORK, "Cursors", name + ".cur"))
        show = 64
        hx = int(hs[0] * show / hs[2])
        hy = int(hs[1] * show / hs[2])
        paste_cursor(canvas, img, show, (x + (tile_w - show) // 2, y + 10), (hx, hy))
        d.text((x + 12, y + 80), LABEL_CN.get(name, name), font=font(14, True),
               fill=(255, 255, 255) if dark else (40, 39, 35))
        d.text((x + 12, y + 100), name, font=font(10),
               fill=(190, 186, 178) if dark else (120, 116, 108))
        x += cell_w
        if (idx + 1) % cols == 0:
            x = grid_x
            y += cell_h

    # ---------------- 下：桌面模拟 ----------------
    desk = (44, 900, W - 44, H - 40)
    dw, dh = desk[2] - desk[0], desk[3] - desk[1]
    wall = Image.new("RGB", (dw, dh))
    wd = ImageDraw.Draw(wall)
    for i in range(dh):
        t = i / dh
        wd.line([(0, i), (dw, i)], fill=(int(22 + 26 * t), int(26 + 18 * t), int(46 + 38 * t)))
    canvas.paste(wall, (desk[0], desk[1]))

    win = (desk[0] + 40, desk[1] + 34, desk[0] + dw - 40, desk[1] + dh - 34)
    d.rounded_rectangle(win, radius=12, fill=(252, 251, 247), outline=(210, 205, 194))
    d.rectangle((win[0], win[1], win[2], win[1] + 32), fill=(240, 238, 232))
    for i, col in enumerate([(255, 95, 86), (255, 189, 46), (39, 201, 63)]):
        d.ellipse((win[0] + 12 + i * 18, win[1] + 11, win[0] + 22 + i * 18, win[1] + 21), fill=col)
    d.text((win[0] + 76, win[1] + 7), "记事本 —— 装完主题后，光标就是这么变的",
           font=font(13), fill=(90, 86, 78))

    body = font(17)
    lines = ["把鼠标移到这段文字上：文本光标会变成你的图；",
             "移到链接上：手型会变成你的图；",
             "系统忙的时候：忙碌光标也是你的图。"]
    ly = win[1] + 52
    tx = win[0] + 36
    for line in lines:
        d.text((tx, ly), line, font=body, fill=(52, 50, 46))
        ly += 34
    link = "https://example.com/cursor"
    d.text((tx, ly + 8), link, font=body, fill=(43, 108, 176))
    d.line([tx, ly + 34, tx + d.textlength(link, font=body), ly + 34], fill=(43, 108, 176), width=1)

    arrow_img = decode_cur(os.path.join(WORK, "Cursors", "Arrow.cur"))[1]
    ibeam_img = decode_cur(os.path.join(WORK, "Cursors", "IBeam.cur"))[1]
    hand_img = decode_cur(os.path.join(WORK, "Cursors", "Hand.cur"))[1]

    cx = win[0] + 760
    paste_cursor(canvas, ibeam_img, 32, (cx, win[1] + 48))
    paste_cursor(canvas, hand_img, 32, (cx + 70, win[1] + 82))
    paste_cursor(canvas, arrow_img, 32, (cx + 140, win[1] + 116))
    d.text((cx - 2, win[1] + 86), "文本", font=font(12), fill=(110, 106, 97))
    d.text((cx + 66, win[1] + 120), "手型", font=font(12), fill=(110, 106, 97))
    d.text((cx + 136, win[1] + 154), "箭头（32px 实际大小）", font=font(12), fill=(110, 106, 97))

    tip = ("每个 .cur 里塞了 32/48/64/96/128/192/256 七张图，系统按缩放自己挑："
           "4K 屏开 150% 也会用 192 或 256，不会糊。")
    d.text((win[0] + 36, win[3] - 40), tip, font=font(12), fill=(110, 106, 97))

    canvas.convert("RGB").save(PREVIEW, quality=92)
    print("saved", PREVIEW, canvas.size)


if __name__ == "__main__":
    main()
