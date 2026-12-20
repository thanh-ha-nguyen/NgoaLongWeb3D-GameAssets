---
name: 3d-artist
description: Generic, concise, scriptless 3D character artist workflow using image generation (flat studio backdrops + 6-view QA sheet), Meshy AI (quad topology, auto-rig, animations, autonomous Meshy Bridge check), Blender MCP (clean scene init, assembly, ≥85% concept-match QA, game-ready triangulated GLB export), live interactive preview, and archiving both .glb and .blend.
---

# 3D Artist (`3d-artist`)

Generic, **scriptless** 3D character production workflow pairing **Meshy AI** (generation, auto-rig, animations) with **Blender MCP** (assembly, visual QA, export).

- **Defer project contracts**: Follow the active repo's `AGENTS.md` for naming codes, LOD budgets, clip lists, metadata schemas, and archive destinations.
- **No external scripting tools**: Do not rely on custom cutout or CLI packing scripts inside this workflow; feed clean studio-backdrop references directly to Meshy and export straight from Blender.
- **Human-gated spend & verification**: Confirm exact Meshy tools and credit costs before any paid call. Verify final 3D assets in a **live interactive preview** (never treat static renders alone as final approval).

```text
0. Triage -> 1. Ref Pack [Gate 1] -> 2. Meshy (Quad) + Rig/Anim [Gate 2]
  -> 3. Blender Clean Scene + Assemble + QA >=85% -> 4. Game-Ready Tri GLB + Preview [Gate 3]
  -> 5. Archive (.glb + .blend)
```

---

## Step 0 — Concept Triage (`0` cr)

Classify every element in the 2D concept before generating references:

| Category              | Examples                               | Handling                                                        |
| :-------------------- | :------------------------------------- | :-------------------------------------------------------------- |
| **Core Body**         | Armor, limbs, helmet, boots            | Include in weaponless T-pose turnaround                         |
| **Rigid / Floating**  | Weapons, shields, staves, solid halos  | Omit from body; generate isolated hand-free ref                 |
| **Dynamic Draping**   | Long capes, plumes crossing bone zones | Detach as separate prop when crossing joints; else note sway    |
| **Ephemeral VFX**     | Lightning, flames, smoke, trails       | Strip from all Meshy refs; add empty `VFX_*` locators in Step 3 |
| **Surface Emissives** | Visor slits, glowing runes, trim       | Keep on body texture                                            |

---

## Step 1 — Reference Pack (`0` cr) → Gate #1

Generate stylized 3D PBR orthographic references (soft even studio lighting, no thick 2D cartoon outlines, zero floor shadows) on a **flat, uniform, contrasting studio backdrop**:

- **Green screen** (`#00B140` / `#00FF00`) by default for non-green subjects.
- **Magenta/blue screen** when the subject has green or cyan emissives (prevents chroma spill).
- **Neutral mid-gray** (`#808080`) when avoiding color bounce on neutral PBR metals.

Produce:

1. **Full-Concept 6-View QA Sheet**: Assembled character with props/halo intact (`FRONT`, `BACK`, `LEFT`, `RIGHT`, `TOP`, `BOTTOM`). Used **only** as the Step 3 visual QA target.
2. **Weaponless Neutral-Hand T-Pose Sheet**: Arms horizontal (`90°`), open relaxed palms, clear leg separation.
3. **Isolated Hand-Free Prop Refs**: One per held or floating solid prop (upright, zero hands/VFX).

**Gate #1**: Present all references to the user and obtain approval before Step 2.

---

## Step 2 — Meshy Generate (`quad`), Rig & Animate → Gate #2

**Gate #2**: Check credit balance and confirm exact tools, models, parameters, and credit cost with the user before any paid Meshy call.

1. **Generate in `quad` topology** (for clean Blender editing, skinning, and decimation):
   - Base body: `image_to_3d` with `pose_mode: "t-pose"`, `topology: "quad"`, `should_remesh: true` (required on `meshy-7.5`), PBR enabled.
   - Each separate prop: `image_to_3d` with `topology: "quad"`, PBR enabled, **omit `pose_mode`**.
2. **Auto-rig & animations**: Check rigging, auto-rig (Mixamo skeleton), and inspect `list_animations` (`0` cr). Use matching Meshy clips; if none fit, switch to Blender's **Mixamo Rig** (`bl_ext.blender_org.mixamo_rig`) in Step 3.
3. **Autonomous Meshy Bridge check**: Check whether Blender has the official Meshy plugin (`bl_ext.user_default.meshy`) enabled and `bpy.context.window_manager.meshy_bridge_props.bridge_running == True`:
   - If **running**: transfer assets directly from Meshy to Blender.
   - If **off / unavailable**: fall back to `download_model` into `/tmp` (`format: "blend"` or `"fbx"` to preserve quads; `"glb"` triangulates) and import into Blender.

---

## Step 3 — Autonomous Blender Assembly & ≥ 85% QA (`0` cr)

Run this step autonomously (recommended with `/goal` when invoked interactively):

1. **Fresh scene init**: Verify Blender is connected (`get_addon_status`, `get_scene_info`), then reset/initialize a **clean empty scene** with zero leftover meshes, default cubes, or stray objects.
2. **Import & assemble**: Import body, clips, and props; strip stray helpers (e.g., `Icosphere`). Always apply real **Meshy** or **Mixamo Rig** (`bl_ext.blender_org.mixamo_rig` + retargeted Mixamo `.fbx`) animations first — only fine-tune poses/grips in Blender after. Normalize scale, facing, and ground pivot; parent props to bones, curl/IK-lock grips, and add `VFX_*` locators. On Blender 5.3+, bind `action_slot` on `animation_data` and NLA strips.
3. **≥ 85% concept-match QA**: Check 6-view (`T-Pose`) and key-pose `look` renders against the Step 1 QA sheet (silhouette, props, clipping); iterate until **≥ 85%** match.
4. **Save working source**: Keep the clean, editable **quad-topology `.blend`** file for future updates.

---

## Step 4 — Game-Ready Export & Live Preview → Gate #3

Export from Blender without mutating the working quad `.blend` to meet **game-ready GLB standards**:

- **Triangulated topology**: Triangulate on export (no n-gons, no loose vertices/edges; use `SHORTEST_DIAGONAL` on Blender 5.3+).
- **Applied transforms & origin**: Scale `1.0`, consistent forward axis, feet grounded at the floor plane.
- **LOD tiers & draw calls**: Strictly decreasing triangle-count LOD tiers per repo budgets; minimal merged materials.
- **Packed PBR textures**: Power-of-two maps (baseColor, metallic-roughness, normal, emissive), embedded WebP/PNG — downscale/compress textures when targeting web runtime size budgets.
- **Rig & animation hygiene**: Normalized weights (max `4` bone influences/vertex), baked/sampled clips with repo-exact names, zero stray cameras/lights/helper meshes.

Record repo metadata (e.g., `meta.json`, `dynamicParts`, `vfx`) and open the **live interactive preview**.

**Gate #3**: Wait for user approval in the live preview before archiving.

---

## Step 5 — Archive

Archive **both** deliverables per repo rules (e.g., Google Drive private folder, keeping lightweight metadata/refs in git):

1. **Game-ready triangulated `.glb`** — runtime asset.
2. **Editable quad-topology `.blend`** — source file for future updates and enhancements.
