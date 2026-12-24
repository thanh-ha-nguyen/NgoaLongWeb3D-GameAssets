---
name: archive-asset
description: Run the NgoaLongWeb3D-GameAssets quality gate, verify assets in live interactive preview (Gate #3), upload runtime .glb (plus quad .blend on Blender path) to Google Drive, and sync meta.json / manifest.json in GitHub.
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

## 2. Gate #3 — Interactive Preview

Verify interactively before Drive upload (never static 3D screenshots; on remote VMs, use a standalone `.html` artifact).

- Check LOD switches (`High` / `Medium` / `Low`), `Wireframe`, `Skeleton` (characters) or `Winter Snow` / `Outer Courtyard` (buildings), and `0` console/page errors.
- **Autonomous (`deliver-asset`)**: Proceed to Drive upload and Ready PR once automated + browser checks pass. **Standalone**: Wait for user approval before upload.

## 3. Upload to Google Drive (Restricted / Private)

1. Confirm `gdrive --version` (managed OAuth — never store tokens or service-account keys in git or chat).
2. Locate/create subfolder `<slug>` under root `NgoaLongWeb3D-GameAssets` (`1YXFx9D2ASIjo9_ETiAYgYWvvCWLAjgye`, keep **Restricted / Private**):
   - `gdrive readonly ls 1YXFx9D2ASIjo9_ETiAYgYWvvCWLAjgye` → `gdrive mutate mkdir "<slug>" --parent 1YXFx9D2ASIjo9_ETiAYgYWvvCWLAjgye` if missing.
3. Upload binary deliverables via `gdrive mutate upload` (or `gdrive mutate update <file-id>` for revisions so IDs/links stay stable):
   - **Node-packed path**: Upload **only** `models/<slug>/<slug>.glb` (`--mime-type "model/gltf-binary"`). Never upload `meta.json` or `reference.png`.
   - **Blender MCP path**: Upload both the runtime triangulated `<slug>.glb` and editable quad-topology `<slug>.blend`.
4. Never widen sharing (`mutate share --type anyone`) unless explicitly requested.

## 4. Record Drive ID & Verify

1. Record `"glbDriveId": "<file-id>"` and `"fileSizeBytes"` in `models/<slug>/meta.json` and run `pnpm build:manifest` (keeps `pnpm pull:glbs` / `NgoaLongWeb3D`'s `pnpm pull:assets` synced).
2. Keep `meta.json`, `reference.png`, and `manifest.json` in GitHub (`models/**/*.glb` is gitignored).
3. Run `gdrive readonly ls <slug-folder-id>` to confirm uploads and report the Drive folder URL (`https://drive.google.com/drive/folders/<slug-folder-id>`) and file ID(s).
