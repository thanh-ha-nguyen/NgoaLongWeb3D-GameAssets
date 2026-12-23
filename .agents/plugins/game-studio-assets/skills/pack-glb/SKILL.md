---
name: pack-glb
description: Pack multi-LOD rigged & animated GLBs with pure Node (@gltf-transform + meshoptimizer + sharp, zero Blender), attach bone-parented props with fist curl, configure VFX_* sockets, and update meta.json / manifest.json.
---

# Pack GLB (`pack-glb`)

Pure-Node packer (`@gltf-transform` + `meshoptimizer` + `sharp`) — **zero Blender required**.

## 1. Contract (`<TT><LL><NNNN>`)

- **Slug**: `TT` (`01` Infantry, `02` Archers, `03` Cavalry, `04` Spearman, `05` Strategist; `06+` reserved) + `LL` (`01–99`) + `NNNN` (`0001–9999`).
- **Output `models/<slug>/<slug>.glb`** (~3.6–4.5 MB, gitignored): `1` `Armature` (28 Mixamo bones), `1` `Material_0` (`2048×2048` WebP PBR, `EXT_texture_webp`), `3` exclusive LODs (`LOD0_High` ~20k, `LOD1_Medium` ~9k, `LOD2_Low` ~3.6k tris), `17` PascalCase clips (`Idle_1..3`, `Move_1..2`, `Attack_1..3`, `Skill_1..3`, `Hit_1..3`, `Death_1..3`), optional rigid props (`Weapon_*`, `Shield_*`, `Dynamic_*`, ~2–3k tris, `1024×1024` WebP), optional `VFX_*` empty sockets (`0` tris, `0` cr).

## 2. Pack Base Character (`0` cr)

```bash
pnpm pack:model -- --slug <slug> --input-dir <raw-dir> --ref-png <step1-png> --name-vi "<vi>" --name-en "<en>"
```

When packing in parallel (e.g., `/swarm`), pass `--out-root /tmp/ngoalong-packed/<slug>`, then move into `models/<slug>/` and run `pnpm build:manifest`.

## 3. Attach Props & Dynamic Parts (`0` cr)

Canonical prop space: origin `(0, 0, 0)` = hand grip (or shield inner forearm `minX = 0`), `+Y` = up along shaft/shield, `+X` = forward edge/face, `±Z` = lateral thickness.

```bash
pnpm attach:weapon -- --slug <slug> --right-hand-glb <raw.glb> --right-hand-preset melee-1h-right --right-hand-normalize vertical --right-hand-height 1.15 --right-hand-grip-frac 0.2 --curl-right-fist --credits-add 20
pnpm attach:weapon -- --slug <slug> --head-glb <plume.glb> --head-preset head-plume --head-normalize plume --head-height 0.90 --head-grip-frac 0.14 --credits-add 20
pnpm attach:weapon -- --slug <slug> --back-glb <back.glb> --back-preset back-prop --back-normalize vertical --back-height 0.80 --credits-add 20
```

- **Presets (`scripts/weapon-attachment.mjs`)**: `melee-1h-right`, `melee-2h-right`, `staff-right`, `melee-1h-left`, `bow-left`, `shield-left`, `shield-right`, `head-plume` (`mixamorig:Head`), `back-prop` (`mixamorig:Spine2`).
- **Tuning**: `--*-offset x,y,z`, `--*-rot rx,ry,rz`, `--*-scale n`, `AssetStudio` Prop Tuner (`src/propTuner.ts`).
- **Fist curl**: Always pass `--curl-right-fist` / `--curl-left-fist` for held props (double-curl guarded). For **2H weapons (`melee-2h-right`)**, upscale (`~1.40–1.50 m`), pass `--curl-left-fist`, and use true 2H clips from `generate-meshy`.
- **`--credits-add <n>`**: Book-keeping only (increments `meta.json` `credits`; spends `0` cr). Omit when iterating offsets.

## 4. Optional `VFX_*` Locator Sockets (`0` cr, `0` tris)

Parent empty nodes to Mixamo bones and record matching entries in `models/<slug>/meta.json` (runtime animates across clips and scales by LOD):

```json
"vfx": [
  {
    "nodeName": "VFX_LightningArc",
    "bone": "mixamorig:Spine2",
    "effect": "lightning-arc",
    "color": "#5be7ff",
    "params": { "start": [-0.35, 0.3, -0.15], "end": [0.35, 0.3, -0.15] }
  }
]
```
