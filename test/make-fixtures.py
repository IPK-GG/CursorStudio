"""make-fixtures.py —— 造几张"真实感"测试图，验证不同背景都能处理

生成到 test/fixtures/：
  1. gradient-face.png   渐变背景 + 白色笑脸（考验渐变洪泛）
  2. noisy-logo.png      彩色噪点背景 + 黄色星标（考验复杂背景）
  3. alpha-heart.png     透明背景 + 红心（透明通道直通）
  4. photo-ish.png       类照片：柔和阴影 + 木质纹理感 + 主体
"""
import os
import random
from PIL import Image, ImageDraw, ImageFilter

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "fixtures")
os.makedirs(OUT, exist_ok=True)

S = 320


def gradient_face():
    img = Image.new("RGB", (S, S), (255, 255, 255))
    d = ImageDraw.Draw(img)
    for y in range(S):
        t = y / (S - 1)
        r = int(90 + 100 * t)
        g = int(150 + 60 * (1 - t))
        b = int(230 - 40 * t)
        d.line([(0, y), (S, y)], fill=(r, g, b))
    d.ellipse([70, 70, 250, 250], fill=(255, 252, 240))
    d.ellipse([110, 130, 140, 160], fill=(40, 40, 50))
    d.ellipse([180, 130, 210, 160], fill=(40, 40, 50))
    d.arc([120, 150, 200, 215], start=20, end=160, fill=(40, 40, 50), width=8)
    img.save(os.path.join(OUT, "gradient-face.png"))


def noisy_logo():
    random.seed(7)
    img = Image.new("RGB", (S, S))
    d = ImageDraw.Draw(img)
    for _ in range(2600):
        x, y = random.randrange(S), random.randrange(S)
        r = random.randrange(3, 12)
        c = (random.randrange(30, 200), random.randrange(30, 200), random.randrange(30, 200))
        d.ellipse([x, y, x + r, y + r], fill=c)
    img = img.filter(ImageFilter.GaussianBlur(1.2))
    d = ImageDraw.Draw(img)
    cx, cy = 160, 160
    pts = []
    for i in range(10):
        import math
        ang = -math.pi / 2 + i * math.pi / 5
        rad = 78 if i % 2 == 0 else 32
        pts.append((cx + rad * math.cos(ang), cy + rad * math.sin(ang)))
    d.polygon(pts, fill=(255, 208, 60))
    d.polygon([(p[0], p[1]) for p in pts], outline=(150, 100, 0), width=4)
    img.save(os.path.join(OUT, "noisy-logo.png"))


def alpha_heart():
    img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.ellipse([60, 70, 160, 170], fill=(230, 60, 90, 255))
    d.ellipse([160, 70, 260, 170], fill=(230, 60, 90, 255))
    d.polygon([(62, 140), (258, 140), (160, 260)], fill=(230, 60, 90, 255))
    img.save(os.path.join(OUT, "alpha-heart.png"))


def photo_ish():
    img = Image.new("RGB", (S, S), (196, 168, 132))
    d = ImageDraw.Draw(img)
    for y in range(S):
        base = 190 + int(18 * (y / S))
        d.line([(0, y), (S, y)], fill=(base, base - 24, base - 56))
    for x in range(0, S, 26):
        d.line([(x, 0), (x + 10, S)], fill=(176, 150, 118), width=2)
    # 主体：深色咖啡杯
    d.ellipse([110, 210, 220, 240], fill=(60, 48, 40))
    d.rounded_rectangle([105, 120, 215, 225], radius=12, fill=(250, 246, 238))
    d.rounded_rectangle([120, 135, 200, 210], radius=8, fill=(96, 62, 40))
    d.arc([200, 140, 250, 200], start=-70, end=70, fill=(250, 246, 238), width=12)
    img = img.filter(ImageFilter.GaussianBlur(0.6))
    img.save(os.path.join(OUT, "photo-ish.png"))


gradient_face()
noisy_logo()
alpha_heart()
photo_ish()
print("fixtures ->", OUT)
for f in sorted(os.listdir(OUT)):
    print("  ", f, os.path.getsize(os.path.join(OUT, f)), "B")
