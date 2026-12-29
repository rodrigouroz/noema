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

# Basic Latin, Spanish + common PT/FR/IT/DE loanword accents, core Latin-1 punct/symbols,
# and general punctuation. Unused Latin-1 symbols/Nordic-Icelandic letters fall back via
# CSS unicode-range.
COMMON = (
    "U+0020-007E,"
    "U+00A0-00A1,U+00A3,U+00A5,U+00A7,U+00A9-00AB,U+00AD-00AE,U+00B0-00B1,U+00B4,U+00B7,U+00BA-00BB,U+00BF,"
    "U+00C0-00C4,U+00C7-00CF,U+00D1-00D6,U+00D9-00DC,"
    "U+00DF-00E4,U+00E7-00EF,U+00F1-00F6,U+00F9-00FC,U+00FF,"
    "U+2013-2014,U+2018-2019,U+201C-201D,U+2022,U+2026,U+20AC"
)
# Keep full upper/default axis ranges so gvar/avar corner coordinates are preserved
# without integer rounding drift (Inter default opsz=14 wght=400; Newsreader default opsz=18 wght=400).
SPECS = [
    ("public/fonts/Inter.woff2", COMMON + ",U+2197", {"wght": (400, 900), "opsz": (14, 32)}, "kern,liga,calt,tnum,ccmp,mark,mkmk,locl"),
    ("public/fonts/Newsreader.woff2", COMMON, {"wght": (400, 800), "opsz": (18, 72)}, "kern,liga,calt,ccmp,mark,mkmk,locl"),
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
        if "STAT" in font:
            del font["STAT"]
        if "name" in font:
            font["name"].names = [
                n for n in font["name"].names if n.nameID in (1, 2, 4, 6) and n.platformID == 3 and n.langID == 0x409
            ]
        font.flavor = "woff2"
        font.save(dst)
        print(f"{dst}: {os.path.getsize(dst):,} bytes")
    finally:
        if os.path.exists(tmp_path):
            os.remove(tmp_path)
