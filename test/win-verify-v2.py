"""win-verify-v2.py —— 用真正的 Windows API 验收 v2 引擎产出的文件

1. LoadCursorFromFileW 载入 Arrow.cur / Wait.ani：user32 完整解析了文件；
   GetIconInfo 读回热点，和 .cur 目录项里写的值逐字节对齐。
2. LoadImageW 指定 48/96/128/192/256：确认大尺寸 PNG 条目真的被解码，而不是悄悄退回 32px。
3. 主题 zip：条目齐全、CRC 通过、install.inf 的方案串是 17 段、留空的槽位是空段。
"""
import ctypes
import ctypes.wintypes as wt
import os
import re
import struct
import sys

try:
    # GitHub Actions 的 Windows runner 默认用本地代码页，中文输出会炸
    sys.stdout.reconfigure(encoding='utf-8')
except Exception:
    pass
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "out", "v2")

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


def check(name, cond, extra=""):
    if cond:
        print("  [OK  ] %s%s" % (name, (" | " + extra) if extra else ""))
    else:
        failures.append(name)
        print("  [FAIL] %s%s" % (name, (" | " + extra) if extra else ""))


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


def read_cur_dir(path):
    """返回 [(w, h, hx, hy, size, offset), ...]"""
    with open(path, "rb") as f:
        data = f.read()
    reserved, kind, count = struct.unpack_from("<HHH", data, 0)
    assert kind == 2, "不是光标文件"
    entries = []
    for i in range(count):
        d = 6 + 16 * i
        w, h, _colors, _r = struct.unpack_from("<BBBB", data, d)
        hx, hy = struct.unpack_from("<HH", data, d + 4)
        size, offset = struct.unpack_from("<II", data, d + 8)
        entries.append((w or 256, h or 256, hx, hy, size, offset))
    return entries, data


def is_png(data, offset):
    return data[offset:offset + 2] == b"\x89P"


print("== 1. 引擎产出的 Arrow.cur ==")
cur_path = os.path.join(OUT, "Arrow.cur")
check("文件存在", os.path.exists(cur_path))
entries, cur_data = read_cur_dir(cur_path)
sizes = [e[0] for e in entries]
check("七档尺寸齐全", sizes == [32, 48, 64, 96, 128, 192, 256], str(sizes))
check("大尺寸用 PNG 条目", is_png(cur_data, entries[4][5]), "128px 条目")
check("小尺寸用 DIB", struct.unpack_from("<I", cur_data, entries[0][5])[0] == 40, "32px 条目")

h = user32.LoadCursorFromFileW(cur_path)
check("LoadCursorFromFile 成功", bool(h))
if h:
    hs, size = icon_info(h)
    user32.DestroyCursor(h)
    exp = (entries[0][2], entries[0][3])
    check("载入后是 32×32", size == (32, 32), str(size))
    check("热点与目录项一致", hs == exp, "%s vs 目录项 %s" % (hs, exp))

print()
print("== 2. 指定尺寸解码（PNG 条目是否被采用） ==")
for want in (48, 96, 128, 192, 256):
    h = user32.LoadImageW(None, cur_path, IMAGE_CURSOR, want, want, LR_LOADFROMFILE)
    if not h:
        check("LoadImage %d" % want, False, "返回 NULL")
        continue
    hs, size = icon_info(h)
    user32.DestroyCursor(h)
    check("LoadImage %dx%d" % (want, want), size == (want, want), "拿到 %s" % (size,))

print()
print("== 3. 引擎产出的 Wait.ani ==")
ani_path = os.path.join(OUT, "Wait.ani")
with open(ani_path, "rb") as f:
    ani = f.read()
check("RIFF/ACON 头", ani[:4] == b"RIFF" and ani[8:12] == b"ACON")
check("体积可控（< 1MB）", len(ani) < 1024 * 1024, "%.1f KB" % (len(ani) / 1024))
h = user32.LoadCursorFromFileW(ani_path)
check("LoadCursorFromFile 载入 .ani", bool(h))
if h:
    hs, size = icon_info(h)
    user32.DestroyCursor(h)
    check(".ani 首帧 32×32", size == (32, 32), str(size))

print()
print("== 4. 主题 zip ==")
zip_path = os.path.join(OUT, "theme-v2.zip")
with zipfile.ZipFile(zip_path) as z:
    bad = z.testzip()
    names = z.namelist()
    check("CRC 全部通过", bad is None, str(bad))
    need = ["Cursors/Arrow.cur", "Cursors/Hand.cur", "Cursors/Wait.ani",
            "scheme.json", "install.ps1", "install.inf", "安装.cmd", "卸载.cmd", "使用说明.txt"]
    missing = [n for n in need if n not in names]
    check("九个文件齐全", not missing, "缺 %s" % missing if missing else "%d 个条目" % len(names))

    inf = z.read("install.inf").decode("utf-8-sig")
    check("install.inf 有 [Version]", "[Version]" in inf)
    check("install.inf 注册方案", "Control Panel\\Cursors\\Schemes" in inf)
    line = [l for l in inf.splitlines() if "Cursors\\Schemes" in l]
    quoted = re.findall(r'"([^"]*)"', line[0]) if line else []
    seg = quoted[-1] if quoted else ""
    parts = seg.split(",")
    check("方案串是 17 段", len(parts) == 17, "parts=%d" % len(parts))
    bound = [p for p in parts if p]
    check("只填了已绑定的 3 个槽位", len(bound) == 3, str(bound))

    ps1 = z.read("install.ps1").decode("utf-8-sig")
    check("install.ps1 用 (default) 写默认值", "'(default)'" in ps1)
    check("install.ps1 含 17 槽位顺序", "'SizeNWSE'" in ps1 and "'Person'" in ps1)

print()
if failures:
    print("!! 失败项：%s" % ", ".join(failures))
    sys.exit(1)
print("全部通过：引擎产出的光标能被 Windows 真正载入，热点/尺寸/PNG 条目/主题包都正确")
