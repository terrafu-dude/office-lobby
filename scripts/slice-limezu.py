#!/usr/bin/env python3
"""Slice the LimeZu Modern Office 48x48 sheet into cells + make a labeled contact sheet."""
import os, sys
from PIL import Image, ImageDraw

SRC = "/home/david/Downloads/Modern_Office_Revamped_v1.2/Modern_Office_48x48.png"
CELL = 48

im = Image.open(SRC).convert("RGBA")
W, H = im.size
cols, rows = W // CELL, H // CELL
print(f"sheet {W}x{H} -> {cols} cols x {rows} rows ({cols*rows} cells)")

out = "/home/david/.hermes/cache/scratch/limezu-cells"
os.makedirs(out, exist_ok=True)
lab = {}

FONT_SMALL = 11
for r in range(rows):
    for c in range(cols):
        cell = im.crop((c*CELL, r*CELL, (c+1)*CELL, (r+1)*CELL))
        fn = f"tile_r{r:02d}_c{c:02d}.png"
        cell.save(os.path.join(out, fn))
        lab[(r, c)] = fn

# contact sheet of the rows we care about, each cell with its label below
pick_rows = [0,1,2,3,4,5,6,7,8,9,10,11,12,13,18,19,25]
strip_pad, label_h = 2, 14
strip_w = cols * (CELL + strip_pad) + strip_pad
strip_h = len(pick_rows) * (CELL + strip_pad + label_h) + strip_pad
canvas = Image.new("RGBA", (strip_w, strip_h), (20, 22, 30, 255))
d = ImageDraw.Draw(canvas)
y = strip_pad
for name, r in enumerate(pick_rows):
    d.text((strip_pad, y), f"row {r:02d}", fill=(255, 255, 255, 255))
    for c in range(cols):
        x = strip_pad + c * (CELL + strip_pad)
        cell = im.crop((c*CELL, r*CELL, (c+1)*CELL, (r+1)*CELL))
        canvas.alpha_composite(cell, (x, y + label_h + 2))
        d.text((x + 2, y), str(c), fill=(255, 200, 100, 255))
    y += CELL + strip_pad + label_h + 2
canvas.convert("RGB").save("/home/david/.hermes/cache/browser-use/workspace/limezu_contact.png")
print("contact sheet saved")
# also save a couple of flat color-catcher crops for the selected picks later
