# Credits

## 3D models — “3D Voxel Office Pack”

- **Author:** MariaIsMe (Alyanna Maramag)
- **License:** [Creative Commons Attribution 4.0 International (CC BY 4.0)](https://creativecommons.org/licenses/by/4.0/)
- **Source:** itch.io — *3D Voxel Office Pack*
- **Author links:** [Twitter @EggnCheesePls](https://twitter.com/EggnCheesePls) · [Instagram @alyanna.maramag](https://www.instagram.com/alyanna.maramag/)
- **Used in:** `dashboard/web/assets/catalog/` (office furniture in the Three.js office)
- **Modifications:** the models are **unmodified**. They are imported at native scale and rendered with their original palette textures. `tools/build-catalog.py` only measures bounding boxes (to derive grid footprints) and copies the `.obj`/`.mtl`/`.png` files.
- The pack's own `README.txt` is kept alongside the models at `dashboard/web/assets/catalog/README.txt`.

## Fonts

- **Press Start 2P** — by CodeMan38 — [SIL Open Font License 1.1](https://scripts.sil.org/OFL).
  Used for headings, HUD labels and short strings. Vendored at `dashboard/web/assets/fonts/press-start-2p-400.woff2` (latin subset), license at `OFL-PressStart2P.txt`.
- **Silkscreen** — by Jason Kottke — [SIL Open Font License 1.1](https://scripts.sil.org/OFL).
  Used for body text and lists. Vendored at `dashboard/web/assets/fonts/silkscreen-400.woff2` / `silkscreen-700.woff2`, license at `OFL-Silkscreen.txt`.
- Both fonts are served from this plugin — the app makes **no request to Google Fonts or any CDN** at runtime.

## Characters — Voxel Office Crew

The animated agents in the office are from the **Voxel Office Crew** asset pack.

- **Author:** Wild Ember Goods — <https://wild-ember-goods.itch.io>
- **Pack:** *Voxel Office Crew* — 10 animated voxel office characters
- **License:** see [`dashboard/web/assets/crew/LICENSE.txt`](dashboard/web/assets/crew/LICENSE.txt) (bundled verbatim with the assets). Summary:
  - ✅ Use in unlimited personal and commercial projects (games, apps, videos, prototypes)
  - ✅ Modify, recolor and combine with other art
  - ✅ Credit appreciated but **not required** — we credit anyway, as above
  - ❌ Do not resell, redistribute or share the assets (modified or not) as an asset pack, model pack, sprite sheet or standalone files
  - ❌ Not for NFTs, and not for training AI models
  - ❌ Do not claim the original artwork as your own
- **Used in:** `dashboard/web/assets/crew/` — the five characters cast in the office
  (`Atlas` → default, `Byte` → coder, `Nova` → researcher, `Sentry` → sysop, `Quill` → writer).
  All ten are used when a fleet has more profiles.
- **Not distributed with this repository.** Consistent with the licence, the character
  files are a build input: run `python3 tools/import-crew.py --zip <your pack zip>` to
  populate `dashboard/web/assets/crew/` (git-ignored). The pack's `LICENSE.txt` is copied
  there verbatim by that script. Without it the scene falls back to the built-in figures.
- **Modifications:** none to the artwork. The app only imports the GLBs and drives their
  bundled clips (`idle`, `walk`, `sit`, `sit_type`, plus `run`/`wave`/`cheer`/`talk` available).
- **Format note:** the files keep their original GLB bytes but are stored with a `.json`
  extension, because the Hermes dashboard only serves an allowlist of static suffixes
  (`.json` yes, `.glb` no). `dashboard/web/crew.js` reads them as binary containers; nothing
  is converted or re-encoded. The pack's own `README.txt` is bundled alongside the assets.

## Software

- [three.js](https://threejs.org/) — MIT (vendored at `web/vendor/three.min.js`).
