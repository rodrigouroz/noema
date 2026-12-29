"""Regenerate public/fonts/Inter.woff2 and Newsreader.woff2 from source TTFs.

Usage (from repo root, with fonttools + brotli installed):
  python3 scripts/subset-fonts.py /path/to/Inter.ttf /path/to/Newsreader.ttf
"""
import os
import subprocess
import sys
import tempfile
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

COMMON = "U+0020-007E,U+00A0-00FF,U+2013-2014,U+2018-2019,U+201C-201D,U+2022,U+2026,U+20AC"
SPECS = [
    ("public/fonts/Inter.woff2", COMMON + ",U+2197", {"wght": (400, 700), "opsz": 14}, "kern,liga,calt,tnum,ccmp,mark,mkmk,locl"),
    ("public/fonts/Newsreader.woff2", COMMON, {"wght": (570, 650), "opsz": (26, 54)}, "kern,liga,calt,ccmp,mark,mkmk,locl"),
]

if len(sys.argv) != 3:
    sys.exit(__doc__)

for src, (dst, unicodes, axes, features) in zip(sys.argv[1:], SPECS):
    with tempfile.NamedTemporaryFile(suffix=".ttf", delete=False) as tmp:
        tmp_path = tmp.name
    try:
        subprocess.run(
            [sys.executable, "-m", "fontTools.subset", src, f"--output-file={tmp_path}", f"--unicodes={unicodes}", f"--layout-features={features}"],
            check=True,
        )
        font = instancer.instantiateVariableFont(TTFont(tmp_path), axes, inplace=False, optimize=True)
        font.flavor = "woff2"
        font.save(dst)
        print(f"{dst}: {os.path.getsize(dst):,} bytes")
    finally:
        if os.path.exists(tmp_path):
            os.remove(tmp_path)
