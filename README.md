# NgoaLongWeb3D — Game Assets

[![CI](https://github.com/thanh-ha-nguyen/NgoaLongWeb3D-GameAssets/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/thanh-ha-nguyen/NgoaLongWeb3D-GameAssets/actions/workflows/ci.yml)
[![Plugin CI](https://github.com/thanh-ha-nguyen/NgoaLongWeb3D-GameAssets/actions/workflows/plugin-ci.yml/badge.svg?branch=main)](https://github.com/thanh-ha-nguyen/NgoaLongWeb3D-GameAssets/actions/workflows/plugin-ci.yml)

Packed multi-LOD 3D character and building `.glb` asset repository and GitHub Pages human preview showcase for [NgoaLongWeb3D](https://github.com/thanh-ha-nguyen/NgoaLongWeb3D).

## Repository Layout

- **Characters (`models/characters/<TT><LL><NNNN>/`, `models/characters/manifest.json`)** — 8-digit troop code (`01` Infantry, `02` Archers, `03` Cavalry, `04` Spearman, `05` Strategist; `LL` `01–99`; `NNNN` `0001–9999`).
  - Example: `05070001` = Strategist (`05`), Level `7` (`07`), ID `0001` — **Cửu U Pháp Tôn** (_Nine-Nether Archmage_).
- **Buildings (`models/buildings/<kebab-slug>/`, `models/buildings/manifest.json`)** — Static Citadel buildings exported as 3 independent Meshopt-compressed WebP PBR LOD files (`<slug>.low.glb`, `<slug>.medium.glb`, `<slug>.high.glb`).
  - Example: `main-hall` — **Thành Chính** (_Main Keep_).

## Packed `.glb` Contracts

- **Storage**: `*.glb` and editable quad `*.blend` binaries are hosted privately on **Google Drive** (root ID `1YXFx9D2ASIjo9_ETiAYgYWvvCWLAjgye`) and ignored by Git (`models/**/*.glb`, `models/**/*.blend*`). Lightweight `meta.json`, `reference.png`, and category `manifest.json` files stay in GitHub.
- **Character `.glb`**: 3 exclusive skinned LODs (`LOD0_High` ~20k, `LOD1_Medium` ~9k, `LOD2_Low` ~3.6k tris) sharing `Armature` (`28` Mixamo bones), `2048×2048` WebP PBR (`EXT_texture_webp`), optional rigid bone-attached props (`1024×1024` WebP), and `17` PascalCase clips (`Idle_1..3`, `Move_1..2`, `Attack_1..3`, `Skill_1..3`, `Hit_1..3`, `Death_1..3`).
- **Building 3-file Meshopt `.glb`**:
  - `<slug>.low.glb` (`LOD2_*`, `512px` WebP, `EXT_meshopt_compression`, `<= 0.5 MB`, target `~150–350 KB`)
  - `<slug>.medium.glb` (`LOD1_*`, `1024px` Core / `512px` secondary WebP, `<= 1.5 MB`, target `~600 KB–1.2 MB`)
  - `<slug>.high.glb` (`LOD0_*`, `2048px` Core / `1024px` secondary WebP, `<= 4.5 MB`, target `~2–4 MB`)
  - Each tier contains independently toggleable sub-meshes: `*_Core`, `*_Courtyard`, `*_SnowCore`, `*_SnowCourtyard`.

## Local Workflow & Commands

```bash
pnpm install
pnpm dev              # Live AssetStudio with Characters/Buildings switcher & LOD/Snow/Courtyard controls
pnpm cutout:ref ...   # Eroded-core RGBA cutouts & 6-view turnaround stitching
pnpm pack:model ...   # Pack raw Meshy GLBs into models/characters/<slug>/<slug>.glb
pnpm pack:building ... # Split & pack raw 3-LOD building GLB into <slug>.{low,medium,high}.glb (Meshopt + WebP)
pnpm attach:weapon ... # Attach normalized weapon/shield GLBs to hand/forearm bones
pnpm pull:glbs        # Download missing/outdated *.glb binaries from Google Drive (gdrive CLI or GDRIVE_ACCESS_TOKEN)
pnpm build:manifest   # Rebuild models/characters/manifest.json & models/buildings/manifest.json
pnpm check            # Typecheck + oxlint + prettier + manifest validation
```

## CI, Keyless Google Drive Pulls & Previews

- **Keyless GCP Workload Identity Federation (OIDC)**: `ci.yml`, `pages-main.yml`, and `pages-preview.yml` authenticate via `google-github-actions/auth@v2` (`drive.readonly` short-lived `access_token`) using repo secrets `GCP_WIF_PROVIDER` and `GCP_SERVICE_ACCOUNT`, then run `pnpm pull:glbs` to fetch `*.glb` binaries from Google Drive (no static JSON keys, no Git LFS).
- **PR Preview**: Opening/updating a PR deploys an isolated preview to `https://thanh-ha-nguyen.github.io/NgoaLongWeb3D-GameAssets/pr/<PR#>/` (automatically cleaned up when the PR closes).
- **Main Catalog / Release**: Merging to `main` publishes the root showcase at `https://thanh-ha-nguyen.github.io/NgoaLongWeb3D-GameAssets/`, and `NgoaLongWeb3D`'s `pnpm pull:assets` downloads released character & building GLBs using the `glbDriveId` references in both category manifests.
- **Agent Plugin**: [`.agents/plugins/game-studio-assets/`](./.agents/plugins/game-studio-assets/) bundles the unified `artist` agent, 5 modular stage skills, glob-scoped rules, and asset safety hooks (validated by `pnpm validate:plugins` in Plugin CI).
