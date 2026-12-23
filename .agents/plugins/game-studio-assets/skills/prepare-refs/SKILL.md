---
name: prepare-refs
description: Triage a 2D character concept into 4 element categories and generate approved stylized 3D PBR weaponless T-pose turnarounds and isolated hand-free prop references (Gate #1).
---

# Prepare References (`prepare-refs`)

```text
0. 4-Category Concept Triage (0 cr) -> 1A. Turnaround (+ QA Sheet) -> 1B. Isolated Props -> [Gate #1: Approve]
```

## 1. Concept Triage (`0` cr)

Classify every element before generating references so Meshy never bakes frozen VFX or split-skinning tears into the body:

| Category          | Examples                                 | Step 1 Rule                                                                                              | Downstream Handling                                                                                        |
| :---------------- | :--------------------------------------- | :------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------- |
| **Core Body**     | Armor, limbs, helmet, boots              | Keep in weaponless T-pose turnaround                                                                     | Base skinned mesh                                                                                          |
| **Rigid / Float** | Weapons, shields, staves, solid halos    | Omit from body; isolate hand-free (1B)                                                                   | Separate prop (`+20` cr) attached to bone                                                                  |
| **Dynamic Drape** | Plumes, long capes, ribbons, banners     | **2A** (short, `0` cr): keep on body. **2B** (crosses bone zones, `+20` cr): omit from 1A, isolate in 1B | **2A**: `dynamicParts` vertex sway. **2B**: `Dynamic_HelmetPlume` (`Head`) / `Dynamic_BackProp` (`Spine2`) |
| **Ephemeral VFX** | Lightning, flames, smoke, trails, sparks | **Strip completely** from 1A/1B                                                                          | Empty `VFX_*` locator socket (`0` tris, `0` cr) + `vfx` metadata                                           |
| **Emissives**     | Visor slits, glowing runes, molten veins | Keep on body                                                                                             | Optional `emissivePulse` note on `Material_0`                                                              |

## 2. Shared Style & Pose Rules

- **Stylized 3D PBR**: Soft even studio lighting, clean PBR materials, **zero thick 2D cartoon outlines**, zero floor shadows, compact _Ngọa Long_ proportions (`~3.5–4` heads tall).
- **Weaponless neutral-hand T-pose**: Arms strictly horizontal (`90°`), clear leg/boot separation, **relaxed open palms** (palms down, thumbs forward, fingers gently separated).
- **Zero ephemeral VFX** anywhere in Meshy input refs.

## 3. Generate Reference Pack

### Node-Packed Path (`#808080` + RGBA Cutouts)

- **1A (`1920×1080` RGBA turnaround)**: 1-shot `2×3` orthographic grid (`FRONT`, `BACK`, `LEFT`/`RIGHT`, `TOP`, `BOTTOM`) on flat uniform `#808080`. High-detail fallback: generate anchored views from `front` + concept, then stitch:
  ```bash
  pnpm cutout:ref -- --stitch-dir <dir> --out <reference.png> --checker-out <preview.png>
  ```
- **Cutout**: Convert `#808080` renders via eroded-core `r=4` BFS:
  ```bash
  pnpm cutout:ref -- --in <raw-sheet> --out <reference.png> --checker-out <preview.png>
  ```
  Verify `channels === 4`, `hasAlpha === true`, corner `alpha === 0`, and inspect the checkerboard preview.
- **1B (Isolated hand-free props)**: Upright tip-up / pommel-down on `#808080`, normalized to `1024×1024` RGBA:
  ```bash
  pnpm cutout:ref -- --in <raw-prop> --out <prop.png> --keep-largest --normalize-square 1024 --checker-out <prop-preview.png>
  ```

### Blender MCP Path (Flat Studio Backdrops, No Cutout Scripts)

Choose a flat contrasting backdrop: **green** (`#00B140` / `#00FF00`) default, **magenta/blue** for green/cyan emissives, **mid-gray** (`#808080`) for neutral PBR metals. Produce:

1. **Full-concept 6-view QA sheet** (`FRONT`, `BACK`, `LEFT`, `RIGHT`, `TOP`, `BOTTOM`, props/halo intact) — QA target only.
2. **Weaponless neutral-hand T-pose sheet** (`90°` arms, open palms, clear leg separation).
3. **Isolated hand-free prop refs** (one per rigid/floating prop, upright, zero hands/VFX).

## 4. Gate #1

Present all turnaround/QA sheets (+ checkerboard check for Node path) and every isolated prop ref to the user. **Wait for explicit approval** before invoking `generate-meshy`.
