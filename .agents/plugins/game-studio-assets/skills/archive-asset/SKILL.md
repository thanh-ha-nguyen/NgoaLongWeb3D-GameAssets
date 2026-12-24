---
name: archive-asset
description: Run the NgoaLongWeb3D-GameAssets quality gate, verify assets in live interactive preview (Gate #3), upload runtime .glb (single for characters, low/medium/high Meshopt for buildings) plus quad .blend to Google Drive, and sync meta.json / manifest.json in GitHub.
---

# Archive Asset (`archive-asset`)

```text
1. Quality Gate -> 2. Live Preview [Gate #3: Approve] -> 3. Drive Upload (.glb / .blend) -> 4. Sync meta.json & manifest.json
```

## 1. Local Quality Gate

Run and confirm `0` warnings/errors (`pnpm validate:models` green):

```bash
pnpm format && pnpm check && pnpm build
```

## 2. Gate #3 — Live Interactive Preview

Verify interactively before Drive upload (never substitute static 3D screenshots). On remote VMs where the user cannot reach `localhost`, deliver a standalone interactive `.html` artifact in the side pane.

- **Characters**: Grip contact, shield clearance, and motion stability across `T-Pose`, `Idle_1`, `Attack_1`, `Skill_1`, `Hit_1`, plus `High` / `Medium` / `Low`, `Wireframe`, and `Skeleton`.
- **Buildings**: Consistent scale & ground seating across `High` (`*.high.glb`), `Medium` (`*.medium.glb`), and `Low` (`*.low.glb`), plus `Winter Snow`, `Outer Courtyard`, and `Wireframe`.

**Wait for explicit user approval** before uploading to Google Drive.

## 3. Upload to Google Drive (Restricted / Private)

1. Confirm `gdrive --version` (managed OAuth — never store tokens or service-account keys in git or chat).
2. Locate/create category & slug folders under root `NgoaLongWeb3D-GameAssets` (`1YXFx9D2ASIjo9_ETiAYgYWvvCWLAjgye`, keep **Restricted / Private**):
   - Characters: `<root>/<slug>/` (or `characters/<slug>/` for new archives)
   - Buildings: `<root>/buildings/<slug>/`
3. Upload binary deliverables via `gdrive mutate upload` (or `gdrive mutate update <file-id>` for revisions so IDs/links stay stable):
   - **Character (Node-packed)**: Upload **only** `models/characters/<slug>/<slug>.glb` (`--mime-type "model/gltf-binary"`).
   - **Character (Blender path)**: Upload `<slug>.glb` + editable quad `<slug>.blend`.
   - **Building (3-file Meshopt)**: Upload `models/buildings/<slug>/<slug>.{low,medium,high}.glb` (`--mime-type "model/gltf-binary"`) + editable quad `<slug>.blend`.
4. Never widen sharing (`mutate share --type anyone`) unless explicitly requested.

## 4. Record Drive IDs & Verify

1. **Characters**: Record `"glbDriveId"` and `"fileSizeBytes"` in `models/characters/<slug>/meta.json`.
2. **Buildings**: Record `"glbDriveId"` and `"fileSizeBytes"` per tier (`lods.{high,medium,low}`) plus `"blendDriveId"` in `models/buildings/<slug>/meta.json`.
3. Run `pnpm build:manifest` (keeps `pnpm pull:glbs` and `NgoaLongWeb3D`'s `pnpm pull:assets` synced).
4. Keep `meta.json`, `reference.png`, and `manifest.json` in GitHub (`models/**/*.glb` and `models/**/*.blend*` are gitignored).
5. Run `gdrive readonly ls <slug-folder-id>` to confirm uploads and report the Drive folder URL (`https://drive.google.com/drive/folders/<slug-folder-id>`) and file ID(s).
