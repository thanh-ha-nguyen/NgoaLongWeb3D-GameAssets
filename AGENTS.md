---
description: Core asset pipeline rules, 8-digit troop naming convention, glTF2 multi-LOD standards, and local preview / Google Drive archive guardrails for NgoaLongWeb3D-GameAssets.
---

# NgoaLongWeb3D-GameAssets Workspace Rules

## 1. Purpose & Skill Entry Point

- **`NgoaLongWeb3D-GameAssets`** packs, validates, and locally previews 3D character `.glb` assets, uploading **only `<slug>.glb`** to **Google Drive** (`NgoaLongWeb3D-GameAssets/<slug>/<slug>.glb`, root folder ID `1YXFx9D2ASIjo9_ETiAYgYWvvCWLAjgye`) via the `gdrive` plugin while keeping `meta.json`, `reference.png`, and `manifest.json` in GitHub for quick reference.
- Activate **[`artist`](./.agents/skills/artist/SKILL.md)** whenever designing, generating, packing, or submitting a new 3D character asset.

## 2. Asset Naming & Packed `.glb` Contract

- **8-Digit Troop Code (`<TT><LL><NNNN>`)**: Every character folder under `models/` and `.glb` filename uses 8 digits (`01` Infantry, `02` Archers, `03` Cavalry, `04` Spearman, `05` Strategist; `LL` = `01..99` level; `NNNN` = `0001..9999` auto-increment ID, e.g. `05070001`).
- **One Single Optimized `.glb` (`models/<slug>/<slug>.glb`)**:
  - Stored locally for preview/validation; **only `<slug>.glb`** is uploaded to Google Drive (`NgoaLongWeb3D-GameAssets/<slug>/<slug>.glb`) via `gdrive`, while `meta.json`, `reference.png`, and `manifest.json` remain in GitHub for quick reference.
  - Contains `1` shared skeleton (`Armature`, `28` Mixamo bones), `1` shared `Material_0` with embedded `2048×2048` WebP PBR maps (`EXT_texture_webp`), `3` exclusive skinned LODs (`LOD0_High`, `LOD1_Medium`, `LOD2_Low` with strictly decreasing triangle counts `high > medium > low > 0`), and `17` PascalCase clips (`Idle_1..3`, `Move_1..2`, `Attack_1..3`, `Skill_1..3`, `Hit_1..3`, `Death_1..3`), plus optional rigid bone-attached weapon/shield/emitter child nodes (`Weapon_RightHand`, `Weapon_LeftHand`, `Shield_LeftHand` with `1024×1024` WebP PBR maps) and optional bone-parented empty `VFX_*` locator sockets (`0` tris, driven procedurally at runtime).
  - Never commit raw 185 MB per-clip Meshy downloads into git; prepare transparent RGBA reference sheets & isolated props via `pnpm cutout:ref` (`scripts/cutout-reference.mjs` using eroded-core `r=4` BFS cutout + 6-view turnaround stitching), pack models locally with `pnpm pack:model` (`scripts/pack-model.mjs` using `@gltf-transform` + `meshoptimizer` + `sharp`, zero Blender required), attach standalone weapons/shields with `pnpm attach:weapon` (`scripts/attach-weapon.mjs`), and keep `models/manifest.json` synced via `pnpm build:manifest`.

## 3. Showcase Code & Quality Gate

- **TypeScript Strictness (`tsconfig.app.json`)**: `erasableSyntaxOnly: true` (no `enum`), `verbatimModuleSyntax: true`, `noUnusedLocals: true`, `noUnusedParameters: true`, explicit `.ts`/`.tsx` relative extensions.
- **Oxlint (`oxlint --deny-warnings`)**: Zero warnings; `.tsx` files only export React components; never mutate hook returns or call `setState` synchronously inside `useEffect`.
- **Verification**: Before committing or pushing, run `pnpm format && pnpm check && pnpm build` (`tsc -b --noEmit`, `oxlint --deny-warnings`, `prettier --check .`, `pnpm validate:models`, and Vite bundle build).

## 4. Human Preview & Google Drive Archive Gate (No Static 3D Screenshots)

- Verify 3D models visually via the **live interactive local preview** (`pnpm dev`, `http://localhost:<port>/?model=<slug>`).
- Never capture or embed static 3D screenshots as verification substitutes.
- Upload **only `<slug>.glb`** to Google Drive (`NgoaLongWeb3D-GameAssets/<slug>/<slug>.glb`) using the `gdrive` plugin with Restricted/Private sharing unless the user explicitly asks to share; keep `meta.json`, `reference.png`, and `manifest.json` in GitHub.
