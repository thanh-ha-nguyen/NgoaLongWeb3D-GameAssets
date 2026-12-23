---
name: assemble-blender
description: Scriptless Blender MCP assembly of Meshy quad assets and props, Mixamo Rig tuning, >=85% concept-match 6-view QA, quad .blend save, and game-ready triangulated GLB export.
---

# Assemble Blender (`assemble-blender`)

**Scriptless** Blender MCP workflow — zero custom cutout or CLI packing scripts. Run autonomously (recommended with `/goal` interactively).

## 1. Clean Scene & Assembly (`0` cr)

1. Verify connection (`get_addon_status`, `get_scene_info`), then initialize a **clean empty scene** (zero default cubes, stray meshes, cameras, or lights).
2. Import body, clips, and props; strip stray helpers (e.g., `Icosphere`).
3. Apply real **Meshy** or **Mixamo Rig** (`bl_ext.blender_org.mixamo_rig` + retargeted Mixamo `.fbx`) animations **first**, then fine-tune poses/grips.
4. Normalize scale, facing, and ground pivot; parent props to bones, curl/IK-lock grips, and add empty `VFX_*` locators.
5. **Blender 5.3+**: Bind `action_slot` on `animation_data` and NLA strips.

## 2. ≥ 85% Concept-Match QA

Check 6-view (`T-Pose`) and key-pose `look` renders against the `prepare-refs` full-concept QA sheet (silhouette, props, clipping). Iterate until **≥ 85%** match.

## 3. Save Working Source & Export Game-Ready GLB

1. Save the clean, editable **quad-topology `.blend`** source file for future updates.
2. Export a **triangulated `.glb`** without mutating the working quad `.blend`:
   - **Topology**: Triangulate on export (no n-gons or loose verts/edges; `SHORTEST_DIAGONAL` on Blender 5.3+).
   - **Transforms & origin**: Scale `1.0`, consistent forward axis, feet grounded at floor plane.
   - **LODs & materials**: Strictly decreasing triangle-count LOD tiers per repo budgets; minimal merged materials.
   - **Packed PBR textures**: Power-of-two maps (baseColor, metallic-roughness, normal, emissive), embedded WebP/PNG.
   - **Rig hygiene**: Normalized weights (max `4` bone influences/vertex), baked/sampled clips with repo-exact names, zero stray cameras/lights/helpers.
3. Record repo metadata (`meta.json`, `dynamicParts`, `vfx`), then proceed to `archive-asset`.
