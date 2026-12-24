---
description: Core asset pipeline rules, 8-digit troop codes, glTF2 multi-LOD standards, and preview/Drive archive guardrails for NgoaLongWeb3D-GameAssets.
---

# NgoaLongWeb3D-GameAssets Workspace Rules

## 1. Purpose & Plugin (`game-studio-assets`)

- Packs, validates, and locally previews 3D character and building `.glb` assets under `models/characters/<8-digit>/` (`models/characters/manifest.json`) and `models/buildings/<kebab-slug>/` (`models/buildings/manifest.json`). Uploads **only `*.glb`** (single `<slug>.glb` for characters; 3-file Meshopt `<slug>.{low,medium,high}.glb` for buildings) plus quad `.blend` (on Blender path) to Google Drive (`NgoaLongWeb3D-GameAssets/`, root ID `1YXFx9D2ASIjo9_ETiAYgYWvvCWLAjgye`, via `gdrive`); keeps `meta.json`, `reference.png`, and `manifest.json` in GitHub.
- Agent: [`artist`](./.agents/plugins/game-studio-assets/agents/artist.md) (skills: [`deliver-asset`](./.agents/plugins/game-studio-assets/skills/deliver-asset/SKILL.md) · [`prepare-refs`](./.agents/plugins/game-studio-assets/skills/prepare-refs/SKILL.md) · [`generate-meshy`](./.agents/plugins/game-studio-assets/skills/generate-meshy/SKILL.md) · [`pack-glb`](./.agents/plugins/game-studio-assets/skills/pack-glb/SKILL.md) · [`assemble-blender`](./.agents/plugins/game-studio-assets/skills/assemble-blender/SKILL.md) · [`archive-asset`](./.agents/plugins/game-studio-assets/skills/archive-asset/SKILL.md)).
- Scoped rules: [`model-contract.md`](./.agents/plugins/game-studio-assets/rules/model-contract.md) (`models/**/*.json`, `scripts/*.mjs`) · [`studio-ui.md`](./.agents/plugins/game-studio-assets/rules/studio-ui.md) (`src/**/*.ts`, `src/**/*.tsx`). Run `pnpm validate:plugins` after editing plugin files.

## 2. Gates & Verification

- **Before commit/push**: `pnpm format && pnpm check && pnpm build`.
- **Autonomous mode (`deliver-asset`)**: Enforce live Meshy balance + Task `Budget: <N> cr` gate (over budget → `Backlog` + `status:blocked`), verify live preview (`0` errors), upload privately to Drive (Restricted), open Ready PR → `In review` (`team-lead` merges & unblocks dependents).
