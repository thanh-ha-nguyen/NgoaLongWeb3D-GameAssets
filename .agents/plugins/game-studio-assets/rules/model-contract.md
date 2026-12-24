---
trigger: glob
globs: '**/models/**/*.json, **/scripts/*.mjs'
description: 8-digit character troop codes, 3-file Meshopt building contracts, and Drive storage rules for NgoaLongWeb3D-GameAssets.
---

- **Characters (`models/characters/<TT><LL><NNNN>/`, `models/characters/manifest.json`)**:
  - Troop code: `01` Infantry, `02` Archers, `03` Cavalry, `04` Spearman, `05` Strategist; `LL` = `01..99`; `NNNN` = `0001..9999`.
  - Packed `<slug>.glb`: `1` `Armature` (28 Mixamo bones), `1` `Material_0` (`2048×2048` WebP PBR, `EXT_texture_webp`), `3` exclusive LODs (`LOD0_High > LOD1_Medium > LOD2_Low > 0`), `17` PascalCase clips (`Idle_1..3`, `Move_1..2`, `Attack_1..3`, `Skill_1..3`, `Hit_1..3`, `Death_1..3`), optional rigid props (`1024×1024` WebP), optional `VFX_*` empty sockets (`0` tris).
- **Buildings (`models/buildings/<kebab-slug>/`, `models/buildings/manifest.json`)**:
  - Export **3 separate Meshopt-compressed WebP PBR GLBs** (`EXT_meshopt_compression` + `EXT_texture_webp`):
    - `<slug>.low.glb` (`LOD2_*`, `512px` WebP, `<= 0.5 MB`, target `~150–350 KB`)
    - `<slug>.medium.glb` (`LOD1_*`, `1024px` Core / `512px` secondary WebP, `<= 1.5 MB`, target `~600 KB–1.2 MB`)
    - `<slug>.high.glb` (`LOD0_*`, `2048px` Core / `1024px` secondary WebP, `<= 4.5 MB`, target `~2–4 MB`)
  - Strict triangle decrease across tiers (`high > medium > low > 0`), each containing toggleable modular sub-meshes (`*_Core`, `*_Courtyard`, `*_SnowCore`, `*_SnowCourtyard`).
  - Record per-tier `glbDriveId` and `fileSizeBytes` inside `meta.json` (`lods.{high,medium,low}`) plus `blendDriveId` for the editable quad `.blend`.
- **Storage**: Never commit raw Meshy downloads or `*.glb` / `*.blend*` binaries. Host binaries privately on Google Drive (`1YXFx9D2ASIjo9_ETiAYgYWvvCWLAjgye`); keep `meta.json`, `reference.png`, and `manifest.json` in GitHub.
- Rebuild and verify with `pnpm build:manifest` / `pnpm validate:models`.
