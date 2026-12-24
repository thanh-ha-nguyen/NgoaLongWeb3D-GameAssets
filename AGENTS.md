---
description: Core asset pipeline rules, 8-digit troop codes, glTF2 multi-LOD standards, and preview/Drive archive guardrails for NgoaLongWeb3D-GameAssets.
---

# NgoaLongWeb3D-GameAssets Workspace Rules

## 1. Purpose & Plugin (`game-studio-assets`)

- Packs, validates, and locally previews 3D character and building `.glb` assets under `models/characters/<8-digit>/` (`models/characters/manifest.json`) and `models/buildings/<kebab-slug>/` (`models/buildings/manifest.json`). Uploads **only `*.glb`** (single `<slug>.glb` for characters; 3-file Meshopt `<slug>.{low,medium,high}.glb` for buildings) plus quad `.blend` (on Blender path) to Google Drive (`NgoaLongWeb3D-GameAssets/`, root ID `1YXFx9D2ASIjo9_ETiAYgYWvvCWLAjgye`, via `gdrive`); keeps `meta.json`, `reference.png`, and `manifest.json` in GitHub.
- Agent: [`artist`](./.agents/plugins/game-studio-assets/agents/artist.md) (skills: [`prepare-refs`](./.agents/plugins/game-studio-assets/skills/prepare-refs/SKILL.md) · [`generate-meshy`](./.agents/plugins/game-studio-assets/skills/generate-meshy/SKILL.md) · [`pack-glb`](./.agents/plugins/game-studio-assets/skills/pack-glb/SKILL.md) · [`assemble-blender`](./.agents/plugins/game-studio-assets/skills/assemble-blender/SKILL.md) · [`archive-asset`](./.agents/plugins/game-studio-assets/skills/archive-asset/SKILL.md)).
- Scoped rules: [`model-contract.md`](./.agents/plugins/game-studio-assets/rules/model-contract.md) (`models/**/*.json`, `scripts/*.mjs`) · [`studio-ui.md`](./.agents/plugins/game-studio-assets/rules/studio-ui.md) (`src/**/*.ts`, `src/**/*.tsx`). Run `pnpm validate:plugins` after editing plugin files.

## 2. Gates & Verification

- **Before commit/push**: `pnpm format && pnpm check && pnpm build`.
- **Preview & Drive Gate**: Verify visually in **live interactive preview** (`pnpm dev`, `http://localhost:<port>/?model=<slug>`). Never substitute static 3D screenshots. Keep Drive sharing Restricted/Private unless explicitly asked.
