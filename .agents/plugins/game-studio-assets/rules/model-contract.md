---
trigger: glob
globs: '**/models/**/*.json, **/scripts/*.mjs'
description: 8-digit troop code, packed GLB contract, and Drive storage rules for NgoaLongWeb3D-GameAssets.
---

- Troop code (`<TT><LL><NNNN>`): `01` Infantry, `02` Archers, `03` Cavalry, `04` Spearman, `05` Strategist; `LL` = `01..99`; `NNNN` = `0001..9999`.
- Packed `models/<slug>/<slug>.glb`: `1` `Armature` (28 Mixamo bones), `1` `Material_0` (`2048×2048` WebP PBR, `EXT_texture_webp`), `3` exclusive LODs (`LOD0_High > LOD1_Medium > LOD2_Low > 0`), `17` PascalCase clips (`Idle_1..3`, `Move_1..2`, `Attack_1..3`, `Skill_1..3`, `Hit_1..3`, `Death_1..3`), optional rigid props (`1024×1024` WebP), optional `VFX_*` empty sockets (`0` tris).
- Never commit raw Meshy downloads or `*.glb` / `*.blend` binaries. Host binaries privately on Google Drive (`1YXFx9D2ASIjo9_ETiAYgYWvvCWLAjgye`); keep `meta.json`, `reference.png`, and `manifest.json` in GitHub.
- Rebuild and verify with `pnpm build:manifest` / `pnpm validate:models`.
