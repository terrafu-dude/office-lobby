#!/usr/bin/env python3
"""Import the *3D Voxel Office Pack* furniture art into this build.

The pack is **not** distributed with this repository: the assets are third-party
art and are not ours to redistribute. Keep your own copy of the pack and run:

    python3 tools/import-catalog.py                       # ~/Downloads/3D Voxel Office Pack - Obj File
    python3 tools/import-catalog.py --pack /path/to/pack
    python3 tools/import-catalog.py --check
    python3 tools/import-catalog.py --clean

``dashboard/web/assets/catalog/catalog.json`` is this repo's own metadata
(ids, footprints, mount/support attributes) and stays committed; the importer
only materialises the art it refers to, all git-ignored:

    <Category>/<Name>.model.json   {"obj": <text>, "mtl": <text>}
    <Category>/<Name>.png          palette texture
    README.txt                     the pack's readme, verbatim
    IMPORT.json                    sizes + sha256

Without this step the app still runs: every catalog model renders as a blocky
placeholder sized from its footprint (see buildModelItem in app.js).
"""

from __future__ import annotations

import argparse
import hashlib
import json
import shutil
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
DEFAULT_OUT = REPO / "dashboard/web/assets/catalog"
DEFAULT_PACK = Path.home() / "Downloads" / "3D Voxel Office Pack - Obj File"


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def load_catalog(out: Path) -> dict:
    path = out / "catalog.json"
    if not path.exists():
        raise SystemExit("error: {} not found — this repo must contain catalog.json".format(path))
    return json.loads(path.read_text())


def do_check(out: Path) -> int:
    cat = load_catalog(out)
    models = cat.get("models", [])
    missing_obj, missing_tex = [], []
    for m in models:
        if not (out / m["obj"]).exists():
            missing_obj.append(m["id"])
        if m.get("tex") and not (out / m["tex"]).exists():
            missing_tex.append(m["id"])
    print("catalog art in {}: {}/{} models".format(out, len(models) - len(missing_obj), len(models)))
    if missing_obj:
        print("  missing model.json: {} (first: {})".format(len(missing_obj), missing_obj[0]))
    if missing_tex:
        print("  missing texture:    {} (first: {})".format(len(missing_tex), missing_tex[0]))
    if missing_obj or missing_tex:
        print("run: python3 tools/import-catalog.py --pack '<3D Voxel Office Pack - Obj File>'")
        print("(the app renders placeholders until then)")
        return 1
    return 0


def do_import(pack: Path, out: Path, clean: bool) -> int:
    if not pack.exists():
        raise SystemExit("error: pack folder not found: {}\n  pass --pack '<path to 3D Voxel Office Pack - Obj File>'".format(pack))
    cat = load_catalog(out)
    models = cat.get("models", [])
    if clean:
        for p in out.rglob("*"):
            if p.is_file() and (p.suffix in (".png", ".model.json") or p.name in ("README.txt", "IMPORT.json")):
                p.unlink()

    manifest = {"pack": "3D Voxel Office Pack", "author": "MariaIsMe (Alyanna Maramag)",
                "license": "CC BY 4.0", "source": pack.name, "models": {}, "files": {}}
    ok = skipped = 0
    for m in models:
        obj_rel = m["obj"]                       # <Category>/<Name>.model.json
        base = obj_rel[:-len(".model.json")]
        src_obj = pack / (base + ".obj")
        src_mtl = pack / (base + ".mtl")
        dst = out / obj_rel
        if not src_obj.exists():
            print("  ! missing in pack: {}".format(src_obj.relative_to(pack)))
            skipped += 1
            continue
        payload = {"obj": src_obj.read_text(encoding="utf-8", errors="replace"),
                   "mtl": src_mtl.read_text(encoding="utf-8", errors="replace") if src_mtl.exists() else ""}
        dst.parent.mkdir(parents=True, exist_ok=True)
        dst.write_text(json.dumps(payload))
        manifest["models"][m["id"]] = {"model_json": dst.stat().st_size}
        ok += 1
        tex_rel = m.get("tex")
        if tex_rel:
            src_tex = pack / tex_rel
            if src_tex.exists():
                (out / tex_rel).parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(src_tex, out / tex_rel)
            else:
                print("  ! missing texture: {}".format(tex_rel))

    rdme = pack / "README.txt"
    if rdme.exists():
        shutil.copyfile(rdme, out / "README.txt")

    (out / "IMPORT.json").write_text(json.dumps(manifest, indent=2) + "\n")
    total = sum(manifest["models"][k]["model_json"] for k in manifest["models"])
    print("imported {} models ({} MB of model data) into {}{}".format(
        ok, round(total / (1 << 20), 1), out, "" if not skipped else " ({} skipped)".format(skipped)))
    print("these files are git-ignored — the repo ships no third-party art.")
    return 0 if ok else 2


def main() -> int:
    ap = argparse.ArgumentParser(description="Import the 3D Voxel Office Pack art into the local build.")
    ap.add_argument("--pack", default=str(DEFAULT_PACK), help="pack folder (default: %(default)s)")
    ap.add_argument("--out", default=str(DEFAULT_OUT), help="catalog directory (default: %(default)s)")
    ap.add_argument("--clean", action="store_true", help="remove previously imported art first")
    ap.add_argument("--check", action="store_true", help="only report whether the art is present")
    args = ap.parse_args()
    out = Path(args.out).resolve()
    if args.check:
        return do_check(out)
    return do_import(Path(args.pack).expanduser(), out, args.clean)


if __name__ == "__main__":
    raise SystemExit(main())
