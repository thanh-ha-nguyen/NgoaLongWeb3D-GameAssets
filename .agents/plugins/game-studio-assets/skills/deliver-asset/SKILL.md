---
name: deliver-asset
description: Board-driven autonomous artist workflow. Claims unblocked role:artist sub-issues from NgoaLongWeb3D, enforces live Meshy budget gating, builds and verifies multi-LOD GLBs, uploads privately to Drive, opens a Ready GameAssets PR, and moves the Task to In review.
---

# Deliver Asset (`deliver-asset`)

```text
1. Pick Unblocked Todo (role:artist) -> 2. Claim (phase:artist) -> 3. Budget Gate
   -> 4. Refs -> Meshy -> Pack/Blend -> Verify -> 5. Private Drive Upload -> 6. Ready PR -> In review
                                                                  \-> Over Budget: Backlog + status:blocked
```

## 1. Pick & Claim

Source repo: `thanh-ha-nguyen/NgoaLongWeb3D` (Project `#1`).

1. Resume any open `In progress` (`phase:artist`) Task first.
2. Otherwise pick highest-priority open `Todo` (`status:ready`) `role:artist` sub-issue with **zero open `dependencies/blocked_by`** (`critical → high → normal → low`, earliest milestone, lowest `#N`).
3. Atomically claim (always `PATCH` status before adding `phase:artist`):
   ```bash
   gh api -X PATCH "repos/thanh-ha-nguyen/NgoaLongWeb3D/issues/<N>" -f status="In progress" >/dev/null
   gh issue edit <N> --repo thanh-ha-nguyen/NgoaLongWeb3D --remove-label "status:ready,status:needs-triage" --add-label "status:in-progress,phase:artist"
   ```
4. Branch from `origin/main` in `NgoaLongWeb3D-GameAssets`: `feat/<slug>`.

## 2. Budget Gate (Pre-Flight)

- Read live balance: `GET https://api.meshy.ai/openapi/v2/balance`.
- Parse optional `Budget: <N> cr` from Task body (defaults: `20` cr/building, `101` cr/character).
- If `estimatedCost > liveBalance` or `estimatedCost > taskBudget`: move Task to `Backlog` + `status:blocked` (strip `phase:artist`), comment exact cost/balance/budget, and stop.

## 3. Produce & Verify (Zero Mid-Run Pauses)

1. Run [`prepare-refs`](../prepare-refs/SKILL.md) → [`generate-meshy`](../generate-meshy/SKILL.md) → [`assemble-blender`](../assemble-blender/SKILL.md) or [`pack-glb`](../pack-glb/SKILL.md).
2. Run `pnpm format && pnpm check && pnpm build && pnpm validate:plugins` (`0` errors/warnings).
3. Verify rendered GLB(s) interactively in browser across all 3 LODs (and Snow/Courtyard toggles for buildings) with `0` console/page errors.

## 4. Archive & Open PR

1. Upload binaries privately to Drive (`1YXFx9D2ASIjo9_ETiAYgYWvvCWLAjgye`, Restricted): single `<slug>.glb` for characters; `<slug>.{low,medium,high}.glb` + quad `<slug>.blend` for buildings.
2. Record Drive IDs in `meta.json`, run `pnpm build:manifest`, confirm zero `.glb`/`.blend*` tracked in Git.
3. Commit (Conventional Commits), push, and open a Ready PR (`--base main`) referencing `thanh-ha-nguyen/NgoaLongWeb3D#<N>` with tier sizes/tris, Drive folder URL, and verification results.
4. Comment PR link, Drive IDs, and tier stats on `#<N>` and its parent Feature, then move `#<N>` to `In review` (`status:in-review`, drop `phase:artist`). `team-lead` audits, merges, closes `#<N>`, and unblocks dependents.
