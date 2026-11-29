#!/usr/bin/env python3
"""Extract the curated LimeZu Modern Office 48x48 tiles from the full sheet
into assets/third-party/modern-office/, and copy the full sheet for provenance.

Modern Office license: free to use/edit (commercial or non), credits appreciated
(LimeZu, https://limezu.itch.io/modernoffice). See CREDITS.md.
"""
import os, shutil
from PIL import Image

SRC = "/home/david/Downloads/Modern_Office_Revamped_v1.2/Modern_Office_48x48.png"
DST = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "assets/third-party/modern-office")
CELL = 48

im = Image.open(SRC).convert("RGBA")

# (output_name, row, col)
PICKS = [
    ("floor_1.png", 11, 0),
    ("floor_2.png", 11, 1),
    ("wall_1.png", 0, 0),
    ("desk_1.png", 7, 10),
    ("desk_2.png", 6, 0),
    ("chair_1.png", 3, 0),
    ("rug_1.png", 18, 0),
    ("plant_1.png", 5, 0),
    ("plant_2.png", 25, 0),
    ("shelf_1.png", 20, 0),
    ("cooler_1.png", 14, 0),
]

os.makedirs(DST, exist_ok=True)
for name, r, c in PICKS:
    cell = im.crop((c*CELL, r*CELL, (c+1)*CELL, (r+1)*CELL))
    cell.save(os.path.join(DST, name))
    print(name, "r%d c%d" % (r, c))

# keep the full sheet for provenance (floor/geometry reference)
shutil.copy(SRC, os.path.join(DST, "Modern_Office_48x48_full.png"))
print("copied full sheet")
