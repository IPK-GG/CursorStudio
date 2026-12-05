"""用真正的 Windows API 验收生成的光标文件。

1. LoadCursorFromFileW 返回非 NULL 的 HCURSOR —— user32 完整解析了这个文件；
   GetIconInfo 把热点读回来，验证 .cur 目录项里 wPlane/wBitCount 的写法是对的。
2. LoadImageW(IMAGE_CURSOR, cx, cy) 指定尺寸加载 —— 验证 Windows 真的能解码
   大尺寸的 PNG 压缩条目，而不是悄悄回退到 32px。
"""
import ctypes
import ctypes.wintypes as wt
import os
import sys

try:
    # GitHub Actions 的 Windows runner 默认用本地代码页，中文输出会炸
    sys.stdout.reconfigure(encoding='utf-8')
except Exception:
    pass
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "out")

user32 = ctypes.WinDLL("user32", use_last_error=True)
gdi32 = ctypes.WinDLL("gdi32", use_last_error=True)

IMAGE_CURSOR = 2
LR_LOADFROMFILE = 0x0010


class ICONINFO(ctypes.Structure):
    _fields_ = [
        ("fIcon", wt.BOOL),
        ("xHotspot", wt.DWORD),
        ("yHotspot", wt.DWORD),
        ("hbmMask", wt.HBITMAP),
        ("hbmColor", wt.HBITMAP),
    ]


class BITMAP(ctypes.Structure):
    _fields_ = [
        ("bmType", wt.LONG),
        ("bmWidth", wt.LONG),
        ("bmHeight", wt.LONG),
        ("bmWidthBytes", wt.LONG),
        ("bmPlanes", wt.WORD),
        ("bmBitsPixel", wt.WORD),
        ("bmBits", ctypes.c_void_p),
    ]


user32.LoadCursorFromFileW.restype = wt.HANDLE
user32.LoadCursorFromFileW.argtypes = [wt.LPCWSTR]
user32.LoadImageW.restype = wt.HANDLE
user32.LoadImageW.argtypes = [wt.HINSTANCE, wt.LPCWSTR, wt.UINT, ctypes.c_int, ctypes.c_int, wt.UINT]
user32.GetIconInfo.restype = wt.BOOL
user32.GetIconInfo.argtypes = [wt.HANDLE, ctypes.POINTER(ICONINFO)]
user32.DestroyCursor.restype = wt.BOOL
user32.DestroyCursor.argtypes = [wt.HANDLE]
gdi32.GetObjectW.restype = ctypes.c_int
gdi32.GetObjectW.argtypes = [wt.HANDLE, ctypes.c_int, ctypes.c_void_p]
gdi32.DeleteObject.argtypes = [wt.HANDLE]

failures = []


def icon_info(h):
    info = ICONINFO()
    if not user32.GetIconInfo(h, ctypes.byref(info)):
        return None, None
    bmp = BITMAP()
    gdi32.GetObjectW(info.hbmColor, ctypes.sizeof(BITMAP), ctypes.byref(bmp))
    size = (bmp.bmWidth, bmp.bmHeight)
    if info.hbmMask:
        gdi32.DeleteObject(info.hbmMask)
    if info.hbmColor:
        gdi32.DeleteObject(info.hbmColor)
    return (info.xHotspot, info.yHotspot), size


def load_cursor_file(name, expect_hotspot):
    path = os.path.join(OUT, name)
    if not os.path.exists(path):
        failures.append("%s: 文件不存在" % name)
        print("  [FAIL] %s 文件不存在" % name)
        return
    cur = user32.LoadCursorFromFileW(path)
    if not cur:
        failures.append("%s: LoadCursorFromFile 返回 NULL" % name)
        print("  [FAIL] %s 载入失败" % name)
        return
    hs, size = icon_info(cur)
    user32.DestroyCursor(cur)
    ok = hs == expect_hotspot and size == (32, 32)
    print("  [%s] %-16s 载入成功 尺寸=%s 热点=%s 期望=%s" % ("OK  " if ok else "FAIL", name, size, hs, expect_hotspot))
    if not ok:
        failures.append("%s: 热点 %s / 尺寸 %s" % (name, hs, size))


def load_cursor_at(name, cx, cy):
    path = os.path.join(OUT, name)
    h = user32.LoadImageW(None, path, IMAGE_CURSOR, cx, cy, LR_LOADFROMFILE)
    if not h:
        failures.append("%s: LoadImage(%dx%d) 失败" % (name, cx, cy))
        print("  [FAIL] LoadImage(%s, %dx%d) 返回 NULL" % (name, cx, cy))
        return
    hs, size = icon_info(h)
    user32.DestroyCursor(h)
    ok = size == (cx, cy)
    print("  [%s] LoadImage(%s, %dx%d) -> 位图 %s 热点=%s" % ("OK  " if ok else "FAIL", name, cx, cy, size, hs))
    if not ok:
        failures.append("%s: 请求 %dx%d 实际拿到 %s（PNG 条目没被采用？）" % (name, cx, cy, size))


def check_zip(name):
    path = os.path.join(OUT, name)
    try:
        with zipfile.ZipFile(path) as z:
            bad = z.testzip()
            names = z.namelist()
        if bad:
            failures.append("%s: CRC 校验失败 %s" % (name, bad))
            print("  [FAIL] %s CRC 错：%s" % (name, bad))
        else:
            print("  [OK  ] %-16s %d 个条目，CRC 通过：%s" % (name, len(names), names))
    except Exception as e:
        failures.append("%s: %s" % (name, e))
        print("  [FAIL] %s %s" % (name, e))


print("== 1. LoadCursorFromFile：能否载入、热点对不对 ==")
for f in ("all-dib.cur", "mixed-png.cur", "single32.cur", "spin.ani"):
    load_cursor_file(f, (8, 3))

print()
print("== 2. LoadImage 指定尺寸：大尺寸 PNG 条目是否真的被解码 ==")
for want in (48, 96, 128, 192, 256):
    load_cursor_at("mixed-png.cur", want, want)

print()
print("== 3. ZIP 结构与 CRC ==")
check_zip("theme.zip")

print()
if failures:
    print("!! 失败项")
    for f in failures:
        print("  -", f)
    sys.exit(1)
print("全部通过：Windows 能载入生成的光标，热点、尺寸、PNG 大图都正确")
