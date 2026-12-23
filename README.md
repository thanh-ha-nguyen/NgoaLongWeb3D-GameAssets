# NgoaLongWeb3D — Game Assets

[![CI](https://github.com/thanh-ha-nguyen/NgoaLongWeb3D-GameAssets/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/thanh-ha-nguyen/NgoaLongWeb3D-GameAssets/actions/workflows/ci.yml)
[![Plugin CI](https://github.com/thanh-ha-nguyen/NgoaLongWeb3D-GameAssets/actions/workflows/plugin-ci.yml/badge.svg?branch=main)](https://github.com/thanh-ha-nguyen/NgoaLongWeb3D-GameAssets/actions/workflows/plugin-ci.yml)

Packed multi-LOD 3D character `.glb` asset repository and GitHub Pages human preview showcase for [NgoaLongWeb3D](https://github.com/thanh-ha-nguyen/NgoaLongWeb3D).

## 8-Digit Troop Code Convention (`<TT><LL><NNNN>`)

Each character lives under `models/<slug>/` where `<slug>` is an 8-digit code:

| Digits           | Meaning                 | Values                                                                                     |
| :--------------- | :---------------------- | :----------------------------------------------------------------------------------------- |
| **1–2 (`TT`)**   | Troop Type              | `01` Infantry, `02` Archers, `03` Cavalry, `04` Spearman, `05` Strategist (`06+` reserved) |
| **3–4 (`LL`)**   | Troop Level             | `01` – `99`                                                                                |
| **5–8 (`NNNN`)** | Auto-Increment Troop ID | `0001` – `9999`                                                                            |

Example: `05070001` = Strategist (`05`), Level `7` (`07`), ID `0001` — **Cửu U Pháp Tôn** (_Nine-Nether Archmage_).

## Packed `.glb` Contract

- **Storage**: `*.glb` binaries are hosted privately on **Google Drive** (`NgoaLongWeb3D-GameAssets/<slug>/<slug>.glb`, root ID `1YXFx9D2ASIjo9_ETiAYgYWvvCWLAjgye`) and ignored by Git (`models/**/*.glb`). Lightweight `meta.json` (recording `glbDriveId` and `fileSizeBytes`), `reference.png`, and `manifest.json` stay in GitHub for quick reference.
- **3 Exclusive Skinned LODs** sharing `Armature` (`28` Mixamo bones), 1 shared `2048×2048` WebP PBR material (`EXT_texture_webp`), and optional rigid bone-attached weapon/shield meshes (`Weapon_RightHand`, `Weapon_LeftHand`, `Shield_LeftHand` with `1024×1024` WebP PBR maps):
  - `LOD0_High` (`~20,000` tris)
  - `LOD1_Medium` (`~9,000` tris)
  - `LOD2_Low` (`~3,600` tris)
- **Embedded Animation Clips** (PascalCase matching `NgoaLongWeb3D` runtime):
  - `Idle_1`, `Idle_2`, `Idle_3`
  - `Move_1`, `Move_2`
  - `Attack_1`, `Attack_2`, `Attack_3`
  - `Skill_1`, `Skill_2`, `Skill_3`
  - `Hit_1`, `Hit_2`, `Hit_3`
  - `Death_1`, `Death_2`, `Death_3`

## Local Workflow & Commands

```bash
pnpm install
pnpm dev              # Live preview showcase with model dropdown & LOD/clip controls
pnpm cutout:ref ...   # Eroded-core RGBA cutouts & 6-view turnaround stitching
pnpm pack:model ...   # Pack raw Meshy GLBs into models/<slug>/<slug>.glb & update manifest.json
pnpm attach:weapon ... # Attach normalized weapon/shield GLBs to hand/forearm bones
pnpm pull:glbs        # Download missing/outdated *.glb binaries from Google Drive (gdrive CLI or GDRIVE_ACCESS_TOKEN)
pnpm build:manifest   # Rebuild models/manifest.json (supports --require-glbs)
pnpm check            # Typecheck + oxlint + prettier + manifest/GLB validation
```

## CI, Keyless Google Drive Pulls & Previews

- **Keyless GCP Workload Identity Federation (OIDC)**: `ci.yml`, `pages-main.yml`, and `pages-preview.yml` authenticate via `google-github-actions/auth@v2` (`drive.readonly` short-lived `access_token`) using repo secrets `GCP_WIF_PROVIDER` and `GCP_SERVICE_ACCOUNT`, then run `pnpm pull:glbs` to fetch `*.glb` binaries from Google Drive (no static JSON keys, no Git LFS).
- **PR Preview**: Opening/updating a PR deploys an isolated preview to `https://thanh-ha-nguyen.github.io/NgoaLongWeb3D-GameAssets/pr/<PR#>/` (automatically cleaned up when the PR closes).
- **Main Catalog / Release**: Merging to `main` publishes the root showcase at `https://thanh-ha-nguyen.github.io/NgoaLongWeb3D-GameAssets/`, and `NgoaLongWeb3D`'s `pnpm pull:assets` downloads released GLBs using the same `glbDriveId` references in `models/manifest.json`.
- **Agent Plugin**: [`.agents/plugins/game-studio-assets/`](./.agents/plugins/game-studio-assets/) bundles the unified `artist` agent, 5 modular stage skills, glob-scoped rules, and asset safety hooks (validated by `pnpm validate:plugins` in Plugin CI).
