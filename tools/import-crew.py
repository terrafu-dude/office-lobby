#!/usr/bin/env python3
"""Import the *Voxel Office Crew* character pack into this build.

The pack is NOT distributed with this repository: its licence forbids
redistributing the assets (as an asset pack or as standalone files). Keep your
own copy of the original zip and run this importer to populate the local build:

    python3 tools/import-crew.py                 # uses ~/Downloads/Voxel_Office_Crew.zip
    python3 tools/import-crew.py --zip /path/to/Voxel_Office_Crew.zip
    python3 tools/import-crew.py --clean         # wipe the output first
    python3 tools/import-crew.py --check         # verify a build is present

What it writes (git-ignored, see .gitignore):

    dashboard/web/assets/crew/<Name>.json   the GLB bytes, unchanged
    dashboard/web/assets/crew/LICENSE.txt   the pack licence, verbatim
    dashboard/web/assets/crew/README.txt    the pack readme, verbatim
    dashboard/web/assets/crew/IMPORT.json   sizes + sha256 of each file

Why ``.json``: the Hermes dashboard serves plugin assets from an allowlist of
extensions (``.json`` yes, ``.glb`` no). ``dashboard/web/crew.js`` reads the
response as an ArrayBuffer, so the extension is only there to satisfy the
allowlist — nothing is converted or re-encoded.

The app degrades gracefully without this step: agents fall back to the built-in
procedural figures.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import sys
import zipfile
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
DEFAULT_OUT = REPO / "dashboard/web/assets/crew"
DEFAULT_ZIP = Path.home() / "Downloads" / "Voxel_Office_Crew.zip"
PACK_ROOT = "Voxel_Office_Crew"
CHARACTERS = ["Atlas", "Nova", "Forge", "Quill", "Dock", "Echo", "Byte", "Sentry", "Pulse", "Tally"]


def fail(msg: str) -> "NoReturn":  # type: ignore[name-defined]
    print("error: " + msg, file=sys.stderr)
    raise SystemExit(2)


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def member(zf: zipfile.ZipFile, suffix: str) -> str | None:
    """Find a pack member by suffix, tolerating a different top-level folder."""
    hits = [n for n in zf.namelist() if n.replace("\\", "/").endswith(suffix)]
    return sorted(hits)[0] if hits else None


def do_check(out: Path) -> int:
    missing = [n for n in CHARACTERS if not (out / (n + ".json")).exists()]
    have = [n for n in CHARACTERS if (out / (n + ".json")).exists()]
    print("crew build in {}: {} of {} characters".format(out, len(have), len(CHARACTERS)))
    if missing:
        print("missing: " + ", ".join(missing))
        print("run: python3 tools/import-crew.py --zip <Voxel_Office_Crew.zip>")
        return 1
    for extra in ("LICENSE.txt", "README.txt"):
        print("  {}: {}".format(extra, "ok" if (out / extra).exists() else "MISSING"))
    return 0


def do_import(zip_path: Path, out: Path, clean: bool) -> int:
    if not zip_path.exists():
        fail("zip not found: {}\n  pass --zip <path to Voxel_Office_Crew.zip>".format(zip_path))
    if not zipfile.is_zipfile(zip_path):
        fail("not a zip file: {}".format(zip_path))

    with zipfile.ZipFile(zip_path) as zf:
        names = zf.namelist()
        glbs = {}
        for name in CHARACTERS:
            hit = member(zf, "/Models/GLB/{}.glb".format(name)) or member(zf, "{}.glb".format(name))
            if hit:
                glbs[name] = hit
        if not glbs:
            fail("no Models/GLB/*.glb found in {} — is this the Voxel Office Crew zip?".format(zip_path))
        lic = member(zf, "/LICENSE.txt") or member(zf, "LICENSE.txt")
        if not lic:
            fail("LICENSE.txt missing from the pack — refusing to import without the licence terms")
        rdme = member(zf, "/README.txt") or member(zf, "README.txt")

        if clean and out.exists():
            for p in out.iterdir():
                if p.name == "README.md":      # our own explanation file stays
                    continue
                if p.is_file():
                    p.unlink()
                else:
                    shutil.rmtree(p)
        out.mkdir(parents=True, exist_ok=True)

        manifest = {"pack": "Voxel Office Crew", "author": "Wild Ember Goods",
                    "license": "see LICENSE.txt", "source_zip": zip_path.name,
                    "characters": {}, "files": {}}
        total = 0
        for name in CHARACTERS:
            src = glbs.get(name)
            if not src:
                print("  ! {} not in the zip — skipped".format(name))
                continue
            dst = out / (name + ".json")     # GLB bytes, allowlist-friendly suffix
            with zf.open(src) as fh, dst.open("wb") as fw:
                shutil.copyfileobj(fh, fw)
            size = dst.stat().st_size
            total += size
            manifest["characters"][name] = {"bytes": size, "sha256": sha256(dst)}
            print("  {} <- {} ({:.0f} KB)".format(dst.name, src, size / 1024))

        for src, dst_name in ((lic, "LICENSE.txt"), (rdme, "README.txt")):
            if not src:
                continue
            with zf.open(src) as fh, (out / dst_name).open("wb") as fw:
                shutil.copyfileobj(fh, fw)
            print("  {} <- {}".format(dst_name, src))

        (out / "IMPORT.json").write_text(json.dumps(manifest, indent=2) + "\n")

    print("\nimported {} characters ({:.1f} MB) into {}".format(
        len(manifest["characters"]), total / (1 << 20), out))
    print("these files are git-ignored — the repo ships no pack art.")
    print("serve them with the plugin: they land under assets/crew/ automatically.")
    return 0


def main() -> int:
    ap = argparse.ArgumentParser(description="Import the Voxel Office Crew pack into the local build.")
    ap.add_argument("--zip", default=os.environ.get("CREW_ZIP", str(DEFAULT_ZIP)),
                    help="path to the original Voxel_Office_Crew.zip (default: %(default)s)")
    ap.add_argument("--out", default=str(DEFAULT_OUT), help="output directory (default: %(default)s)")
    ap.add_argument("--clean", action="store_true", help="remove previously imported files first")
    ap.add_argument("--check", action="store_true", help="only report whether a build is present")
    args = ap.parse_args()

    out = Path(args.out).resolve()
    if args.check:
        return do_check(out)
    return do_import(Path(args.zip).expanduser(), out, args.clean)


if __name__ == "__main__":
    raise SystemExit(main())
