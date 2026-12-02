# Credits

## 3D models — “3D Voxel Office Pack”

- **Author:** MariaIsMe (Alyanna Maramag)
- **License:** [Creative Commons Attribution 4.0 International (CC BY 4.0)](https://creativecommons.org/licenses/by/4.0/)
- **Source:** itch.io — *3D Voxel Office Pack*
- **Author links:** [Twitter @EggnCheesePls](https://twitter.com/EggnCheesePls) · [Instagram @alyanna.maramag](https://www.instagram.com/alyanna.maramag/)
- **Used in:** `plugins/office-lobby/dashboard/web/assets/catalog/` (office furniture in the Three.js office)
- **Modifications:** the models are **unmodified**. They are imported at native scale and rendered with their original palette textures. `tools/build-catalog.py` only measures bounding boxes (to derive grid footprints) and copies the `.obj`/`.mtl`/`.png` files.
- The pack's own `README.txt` is kept alongside the models at `plugins/office-lobby/dashboard/web/assets/catalog/README.txt`.

## Software

- [three.js](https://threejs.org/) — MIT (vendored at `web/vendor/three.min.js`).
