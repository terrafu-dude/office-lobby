#!/usr/bin/env python3
"""Import the "3D Voxel Office Pack" OBJ models into the office catalog.

Reads the pack from Downloads, copies obj/mtl/png (excluding Fragments/), measures
each model's bounding box, derives a grid footprint (1 cell = 1 world unit) and a
'uniform fit' scale so a model never overflows its cells, guesses a role used by
the scene's interactables, and writes assets/catalog/catalog.json.
"""
import json
import math
import os
import re
import shutil

SRC = "/home/david/Downloads/3D Voxel Office Pack - Obj File"
DST = "plugins/office-lobby/dashboard/web/assets/catalog"

ROLES = [
    (r"^Chairs/Office_Couch", "lobby"),
    (r"^Chairs/Office_Chair", "chair"),
    (r"^Tables/Office_Table_Coffee", "coffee-table"),
    (r"^Tables/Office_Table", "desk"),
    (r"^Cubicles/", "cubicle"),
    (r"^Misc/Electronics/Office_Misc_Printer", "copy"),
    (r"^Misc/Electronics/Office_Misc_PC", "typewriter"),
    (r"^Misc/Coffee/Office_Misc_Coffee_Machine", "cooler"),
    (r"^Misc/Office_Misc_Cabinet", "study"),
    (r"^Misc/Office_Misc_Plant", "plant"),
]


def role_for(rel):
    for pat, role in ROLES:
        if re.search(pat, rel):
            return role
    return None


def bbox(path):
    xs, ys, zs = [], [], []
    with open(path, errors="ignore") as fh:
        for line in fh:
            if line.startswith("v "):
                _, x, y, z = line.split()[:4]
                xs.append(float(x)); ys.append(float(y)); zs.append(float(z))
    if not xs:
        return None
    return max(xs) - min(xs), max(ys) - min(ys), max(zs) - min(zs)


def label(name):
    n = re.sub(r"^Office_(Misc_)?", "", name).replace("_", " ")
    return n.strip()


def main():
    shutil.rmtree(DST, ignore_errors=True)
    os.makedirs(DST, exist_ok=True)
    entries = []
    for root, _dirs, files in os.walk(SRC):
        if "Fragments" in root.split(os.sep):
            continue
        for fname in files:
            if not fname.endswith(".obj"):
                continue
            src_obj = os.path.join(root, fname)
            rel = os.path.relpath(src_obj, SRC).replace(os.sep, "/")
            if rel.startswith("Fragments/"):
                continue
            b = bbox(src_obj)
            if not b:
                continue
            sx, sy, sz = b
            w = max(1, int(round(sx)))
            h = max(1, int(round(sz)))
            fit = min(1.0, (w / sx if sx else 1.0), (h / sz if sz else 1.0))
            # Copy the model as .model.json (OBJ + MTL text): the dashboard's
            # plugin-asset allowlist serves .json, not .obj/.mtl, so we wrap the
            # source text and the client parses it. Textures are .png.
            base_rel = rel[:-4]
            out_path = os.path.join(DST, base_rel)
            os.makedirs(os.path.dirname(out_path), exist_ok=True)
            with open(src_obj, errors="ignore") as fh:
                obj_text = fh.read()
            mtl_path = os.path.join(root, fname[:-4] + ".mtl")
            mtl_text = ""
            if os.path.exists(mtl_path):
                with open(mtl_path, errors="ignore") as fh:
                    mtl_text = fh.read()
            with open(out_path + ".model.json", "w", encoding="utf-8") as fh:
                json.dump({"obj": obj_text, "mtl": mtl_text}, fh)
            png_src = os.path.join(root, fname[:-4] + ".png")
            if os.path.exists(png_src):
                shutil.copy2(png_src, out_path + ".png")
            entries.append({
                "id": base_rel,
                "label": label(os.path.basename(rel)[:-4]),
                "category": rel.split("/")[0],
                "obj": base_rel + ".model.json",
                "tex": base_rel + ".png",
                "size": [round(sx, 3), round(sy, 3), round(sz, 3)],
                "cells": [w, h],
                "fit": round(fit, 4),
                "role": role_for(rel),
            })
    entries.sort(key=lambda e: (e["category"], e["label"]))
    catalog = {
        "pack": "3D Voxel Office Pack",
        "author": "MariaIsMe",
        "license": "CC BY 4.0",
        "source": "https://itch.io (3D Voxel Office Pack)",
        "models": entries,
    }
    with open(os.path.join(DST, "catalog.json"), "w") as fh:
        json.dump(catalog, fh, indent=1)
    readme = os.path.join(SRC, "README.txt")
    if os.path.exists(readme):
        shutil.copy2(readme, os.path.join(DST, "README.txt"))
    by_role = {}
    for e in entries:
        by_role[e["role"]] = by_role.get(e["role"], 0) + 1
    print(f"imported {len(entries)} models -> {DST}")
    print("roles:", json.dumps(by_role, sort_keys=False, default=str))


if __name__ == "__main__":
    main()
