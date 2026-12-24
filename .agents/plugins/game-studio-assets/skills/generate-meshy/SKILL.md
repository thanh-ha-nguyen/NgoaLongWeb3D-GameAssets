---
name: generate-meshy
description: Credit-gated Meshy 7.5 generation, auto-rigging, 15 combat animations, and download or Meshy Bridge transfer for characters (81 cr) and modular props (+20 cr/prop) (Gate #2).
---

# Generate Meshy (`generate-meshy`)

```text
[Gate #2: Confirm Credits] -> Upload (0 cr) -> image_to_3d (30 cr + 20 cr/prop) -> check_rigging (1 cr) -> rig_model (5 cr) -> 15 Clips (45 cr) -> Download / Bridge (0 cr)
```

## Gate #2 — Credit Budget Check

Check live balance (`get_balance` / `GET /openapi/v2/balance`) before **any** paid call (`81` cr/char = `30+1+5+45`; `+20` cr/prop; `20` cr/building).

- **Autonomous (`deliver-asset`)**: Proceed if `cost <= liveBalance` and `cost <= taskBudget` (optional `Budget: <N> cr` in Task; defaults: `20` cr/building, `101` cr/char). Otherwise mark Task `Backlog` + `status:blocked` and stop.
- **Standalone/interactive**: Confirm exact tool, model, parameters, and credit total with the user first.

- **Optional 0-cr permission grants**: `mcp(meshy_meshy/get_balance)`, `mcp(meshy_meshy/list_animations)`, `mcp(meshy_meshy/get_task)`, `mcp(meshy_meshy/create_upload)`, `mcp(meshy_meshy/download_model)`.
- **Native `/swarm`**: Coordinator runs `meshy_meshy` calls (staging inputs in `/tmp/`); batch S3 `PUT`s and downloads into single scripts.

## 1. Upload Reference (`0` cr)

Call `create_upload` (`purpose: "image"`, `format: "png"`, exact `size_bytes`) and upload via HTTPS `PUT` with exact `upload_headers`.

## 2. Generate Base Body (`30` cr)

Call `image_to_3d` with `image_upload_id`, `ai_model: "meshy-7.5"`, `texture_model: "meshy-7"`, `enable_pbr: true`, `pose_mode: "t-pose"`, and deterministic `request_id`:

- **Node-packed path**: `target_polycount: 20000` (default triangle topology).
- **Blender MCP path**: `topology: "quad"`, `should_remesh: true` (required on `meshy-7.5`).

## 3. Generate Separate Props (`+20` cr/prop)

Upload each approved 1B prop PNG via `create_upload` (`0` cr), then call `image_to_3d` (**omit `pose_mode`**):

- **Node-packed path**: `ai_model: "meshy-t3-preview"` (`10` cr), `topology: "triangle"`, `target_polycount: 3000`, `texture_model: "meshy-7"` (`10` cr), `enable_pbr: true`.
- **Blender MCP path**: `topology: "quad"`, `enable_pbr: true`.

## 4. Rig (`1` + `5` cr) & 15 Combat Clips (`45` cr)

1. `check_rigging` (`1` cr): verify `riggable: true`, `animation_type: "biped"`.
2. `rig_model` (`5` cr): `animation_type: "biped"`, **omit `include_fingers` and `skeleton_template`** (28 Mixamo bones + `Walking` → `Move_1` + `Running` → `Move_2`; avoids `include_fingers` failures).
3. `animate_model` (`15 × 3` cr) in batches **`<= 15` concurrent tasks**; poll `get_task` (`wait_seconds: 45`); reuse exact `request_id` on retry.
   - **Shared**: `Idle_1..3` `[0,11,89]` · `Hit_1..3` `[178,179,171]` · `Death_1..3` `[8,189,188]`
   - **Melee**: Axe/Hammer `[4,128,237,92,238,86,105]` · Sword `[219,240,97,241,102,242,221,91]`
   - **Strategist / Mage**: `Attack_1..3` `[129,130,131]` · `Skill_1..3` `[125,126,135]`
   - **2H weapons / custom**: Inspect `list_animations` (`0` cr) or use `text_to_motion` for true 2H clips; on the Blender path, fall back to Blender's **Mixamo Rig** (`bl_ext.blender_org.mixamo_rig`) if no Meshy preset fits.

## 5. Transfer / Download (`0` cr)

- **Node-packed path**: `download_model` (`format: "glb"`) into `/tmp/<batch>/<slug>/` via a single batch script; verify `0x46546c67` glTF2 magic. Never commit raw Meshy downloads.
- **Blender MCP path**: Check whether official Meshy addon (`bl_ext.user_default.meshy`) is enabled and `bpy.context.window_manager.meshy_bridge_props.bridge_running == True`:
  - **Running**: transfer directly from Meshy to Blender.
  - **Off**: `download_model` into `/tmp` (`format: "blend"` or `"fbx"` to preserve quads; `"glb"` triangulates).
