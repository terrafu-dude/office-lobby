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

## Software

- [three.js](https://threejs.org/) — MIT (vendored at `web/vendor/three.min.js`).
