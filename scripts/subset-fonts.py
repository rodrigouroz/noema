"""Regenerate Noema's woff2 font subsets from source TTFs.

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
# and general punctuation. Loaded on normal pages.
COMMON = (
    "U+0020-007E,"
    "U+00A0-00A1,U+00A3,U+00A5,U+00A7,U+00A9-00AB,U+00AD-00AE,U+00B0-00B1,U+00B4,U+00B7,U+00BA-00BB,U+00BF,"
    "U+00C0-00C4,U+00C7-00CF,U+00D1-00D6,U+00D9-00DC,"
    "U+00DF-00E4,U+00E7-00EF,U+00F1-00F6,U+00F9-00FC,U+00FF,"
    "U+2013-2014,U+2018-2019,U+201C-201D,U+2022,U+2026,U+20AC"
)
# Remaining Latin-1 Supplement codepoints (disjoint from COMMON). Served as separate
# @font-face subsets so normal pages do not download them unless used.
LATIN1_EXT = (
    "U+00A2,U+00A4,U+00A6,U+00A8,U+00AC,U+00AF,"
    "U+00B2-00B3,U+00B5-00B6,U+00B8-00B9,U+00BC-00BE,"
    "U+00C5-00C6,U+00D0,U+00D7-00D8,U+00DD-00DE,"
    "U+00E5-00E6,U+00F0,U+00F7-00F8,U+00FD-00FE"
)
# Preserve copyright (0), license description (13), and license URL (14) alongside
# required naming records (1, 2, 4, 6) for SIL OFL compliance.
KEEP_NAME_IDS = (0, 1, 2, 4, 6, 13, 14)

# Keep full upper/default axis ranges so gvar/avar corner coordinates are preserved
# without integer rounding drift (Inter default opsz=14 wght=400; Newsreader default opsz=18 wght=400).
SPECS = [
    (0, "public/fonts/Inter.woff2", COMMON + ",U+2197", {"wght": (400, 900), "opsz": (14, 32)}, "kern,liga,calt,tnum,ccmp,mark,mkmk,locl"),
    (0, "public/fonts/Inter-latin1-ext.woff2", LATIN1_EXT, {"wght": (400, 900), "opsz": (14, 32)}, "kern,liga,calt,tnum,ccmp,mark,mkmk,locl"),
    (1, "public/fonts/Newsreader.woff2", COMMON, {"wght": (400, 800), "opsz": (18, 72)}, "kern,liga,calt,ccmp,mark,mkmk,locl"),
    (1, "public/fonts/Newsreader-latin1-ext.woff2", LATIN1_EXT, {"wght": (400, 800), "opsz": (18, 72)}, "kern,liga,calt,ccmp,mark,mkmk,locl"),
]

if len(sys.argv) != 3:
    sys.exit(__doc__)

srcs = sys.argv[1:]
for src_idx, dst, unicodes, axes, features in SPECS:
    src = srcs[src_idx]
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
                n for n in font["name"].names if n.nameID in KEEP_NAME_IDS and n.platformID == 3 and n.langID == 0x409
            ]
        font.flavor = "woff2"
        font.save(dst)
        print(f"{dst}: {os.path.getsize(dst):,} bytes")
    finally:
        if os.path.exists(tmp_path):
            os.remove(tmp_path)
