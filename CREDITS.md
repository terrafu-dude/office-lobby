# Office-lobby — asset credits & sources

The office floor, furniture and characters are built from the following
third-party sprite packs. Keep this file accurate whenever a new asset pack is
added, and ship these credits (see M6 "Credit & attribution").

All packs are from **LimeZu** on itch.io. Every LICENSE.txt ships with the
downloaded pack (kept alongside the source files below); the summaries here
come from those files.

---

## Modern Office — Revamped (office furniture / tilesets)

- **Author:** LimeZu
- **Source:** <https://limezu.itch.io/modernoffice>
- **Version in use:** `Modern_Office_Revamped_v1.2`
- **Local files (Downloads):** `Modern_Office_Revamped_v1.2/`
- **48×48 assets we use:**
  - `Modern_Office_48x48.png` (full sheet)
  - `1_Room_Builder_Office/Room_Builder_Office_48x48.png`
  - `4_Modern_Office_singles/48x48/` (339 single tiles)
- **License (LICENSE.txt):** CAN use/edit in commercial or non-commercial
  projects; CAN'T resell or edit-and-resell. Credits appreciated.

## Modern Interiors — RPG Tileset (interiors, décor, characters)

- **Author:** LimeZu
- **Source:** <https://limezu.itch.io/moderninteriors>
- **Version in use (full, purchased):** `Modern_Interiors_v41.4` — local
  `Downloads/moderninteriors-win/`
- **48×48 assets we use:**
  - `1_Interiors/Interiors_48x48.png`
  - `1_Interiors/Room_Builder_48x48.png`
  - per-design 48×48 folders under `6_Home_Designs/*/48x48`
  - singles: `1_Interiors/Theme_Sorter_*_48x48*`
- **License (full version, LICENSE.txt):** CAN use/edit in commercial or
  non-commercial projects; CAN'T resell or edit-and-resell; **credits required**
  (link to limezu.itch.io).

> **License gate — do not mix packs blindly.** The *free* subset
> (`Modern_Interiors_Free_v2.2`, ~1% of the full asset) is **non-commercial
> only** (its LICENSE.txt forbids commercial use; the paid full version lifts
> that). The office-lobby app is self-hosted/local; it is fine either way, but
> if it ever ships commercially it MUST use the paid pack, not the free one.

## Bot-look designer — Character Generator 2.0 (to re-implement)

We will later **inspect and re-implement** a bot-look designer for the office
(the tool that composes a character from pieces: Body + Eyes + Outfit +
Hairstyle + Accessory). It is inspired by **Character Generator 2.0**:

- **Tool author:** **MrSwordsman** (itch: `LegendarySwordsman2`) —
  <https://legendaryswordsman2.itch.io/character-generator>
- **Itch page:** <https://legendaryswordsman2.itch.io/character-generator>
- **Source (to inspect):** upstream
  <https://github.com/Legendaryswordsman2/Character-Generator-2.0>; macOS-port
  fork <https://github.com/stas-bool/Character-Generator-2.0>
- **Tool license: GNU GPL v3** (copyleft). See the ⚠️ licensing note below.
- **Local files (Downloads):** `Character Generator 2.0 Linux Build/` —
  `Character Pieces/` holds the 48×48 pieces (`Bodies`, `Eyes`, `Outfits`,
  `Hairstyles`, `Accessories`, × `_kids`, 1,438 pngs across 16/32/48 sizes).

> **⚠️ Licensing gate for the re-implementation (critical):**
> 1. **GPL copyleft** — the Character Generator 2.0 *source* is GPL v3. If we
>    **copy or derive** from it, our office-lobby must also be released under
>    **GPL v3 with source**. A **clean-room re-implementation** (study the
>    composition idea, write our own in-browser composer) is not a derivative
>    and keeps our own license. Prefer clean-room; do not vendor the Unity code.
> 2. **Paid sprites, never redistribute** — the Modern Interiors character
>    pieces are © LimeZu / paid. **Do not commit the raw pieces to the repo.**
>    Every user/builder must own their own Modern Interiors copy. In the app,
>    the designer loads pieces from the user's local Modern Interiors install
>    (or we ship neutral/placeholder pieces), never bundling LimeZu's art.
> These two constraints shape the M3 bot-look-designer milestone.

---

## Standard credit line (to display/ship)

> Office & interior art by **LimeZu** (<https://limezu.itch.io>) · Character
> generator tool by **0a3r** (<https://0a3r.itch.io/modern-interiors-character-generation-tool>).

Vendored engine: Phaser 3 (MIT) — <https://phaser.io>.
