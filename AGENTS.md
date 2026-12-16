---
description: Core asset pipeline rules, 8-digit troop naming convention, glTF2 multi-LOD standards, and preview/CI guardrails for NgoaLongWeb3D-GameAssets.
---

# NgoaLongWeb3D-GameAssets Workspace Rules

## 1. Purpose & Skill Entry Point

- **`NgoaLongWeb3D-GameAssets`** stores released packed 3D character `.glb` assets, metadata, and the GitHub Pages human preview showcase consumed by [`thanh-ha-nguyen/NgoaLongWeb3D`](https://github.com/thanh-ha-nguyen/NgoaLongWeb3D) (`pnpm pull:assets`).
- Activate **[`artist`](./.agents/skills/artist/SKILL.md)** whenever designing, generating, packing, or submitting a new 3D character asset.

## 2. Asset Naming & Packed `.glb` Contract

- **8-Digit Troop Code (`<TT><LL><NNNN>`)**: Every character folder under `models/` and `.glb` filename uses 8 digits (`01` Infantry, `02` Archers, `03` Cavalry, `04` Spearman, `05` Strategist; `LL` = `01..99` level; `NNNN` = `0001..9999` auto-increment ID, e.g. `05070001`).
- **One Single Optimized `.glb` (`models/<slug>/<slug>.glb`)**:
  - Tracked via **Git LFS** (`.gitattributes`: `*.glb filter=lfs diff=lfs merge=lfs -text`).
  - Contains `1` shared skeleton (`Armature`, `28` Mixamo bones), `1` shared `Material_0` with embedded `2048×2048` WebP PBR maps (`EXT_texture_webp`), `3` exclusive skinned LODs (`LOD0_High`, `LOD1_Medium`, `LOD2_Low` with strictly decreasing triangle counts `high > medium > low > 0`), and `17` PascalCase clips (`Idle_1..3`, `Move_1..2`, `Attack_1..3`, `Skill_1..3`, `Hit_1..3`, `Death_1..3`), plus optional rigid bone-attached weapon/shield child nodes (`Weapon_RightHand`, `Weapon_LeftHand`, `Shield_LeftHand` with `1024×1024` WebP PBR maps).
  - Never commit raw 185 MB per-clip Meshy downloads into git; pack them locally with `pnpm pack:model` (`scripts/pack-model.mjs` using `@gltf-transform` + `meshoptimizer` + `sharp`, zero Blender required), attach standalone weapons/shields with `pnpm attach:weapon` (`scripts/attach-weapon.mjs`), and keep `models/manifest.json` synced via `pnpm build:manifest`.

## 3. Showcase Code & Quality Gate

- **TypeScript Strictness (`tsconfig.app.json`)**: `erasableSyntaxOnly: true` (no `enum`), `verbatimModuleSyntax: true`, `noUnusedLocals: true`, `noUnusedParameters: true`, explicit `.ts`/`.tsx` relative extensions.
- **Oxlint (`oxlint --deny-warnings`)**: Zero warnings; `.tsx` files only export React components; never mutate hook returns or call `setState` synchronously inside `useEffect`.
- **Verification**: Before committing or pushing, run `pnpm format && pnpm check && pnpm build` (`tsc -b --noEmit`, `oxlint --deny-warnings`, `prettier --check .`, `pnpm validate:models`, and Vite bundle build).

## 4. Human Preview Gates (No Static 3D Screenshots)

- Verify 3D models visually via the **live interactive preview** (`pnpm dev` locally, then `https://thanh-ha-nguyen.github.io/NgoaLongWeb3D-GameAssets/pr/<PR#>/` deployed automatically by `.github/workflows/pages-preview.yml`).
- Never capture or embed static 3D screenshots as verification substitutes.
- Squash intermediate `.glb` revisions before pushing feature branches to conserve Git LFS bandwidth.
