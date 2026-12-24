import * as THREE from 'three'
import { clone as cloneSkeletonScene } from 'three/examples/jsm/utils/SkeletonUtils.js'

export type AssetCategory = 'characters' | 'buildings' | 'environment'

export type LodTier = 'high' | 'medium' | 'low'

export type StudioBgMode = 'light' | 'dark' | 'transparent'

export type AssetAnimCategory = 'Idle' | 'Move' | 'Attack' | 'Skill' | 'Hit' | 'Death'

export type BuildingPartKind = 'core' | 'courtyard' | 'snow-core' | 'snow-courtyard' | 'other'

export interface BuildingVisibilityOptions {
  showSnow: boolean
  showCourtyard: boolean
}

export type AssetClipId =
  | 't-pose'
  | 'Idle_1'
  | 'Idle_2'
  | 'Idle_3'
  | 'Move_1'
  | 'Move_2'
  | 'Attack_1'
  | 'Attack_2'
  | 'Attack_3'
  | 'Skill_1'
  | 'Skill_2'
  | 'Skill_3'
  | 'Hit_1'
  | 'Hit_2'
  | 'Hit_3'
  | 'Death_1'
  | 'Death_2'
  | 'Death_3'

export interface MeshStats {
  meshCount: number
  vertexCount: number
  triangleCount: number
  jointCount: number
}

export interface AssetManifestEntry {
  id: string
  glbPath: string
  relativeGlbPath: string
  glbDriveId?: string
  troopType: string
  troopLevel: number
  nameVi: string
  nameEn: string
  titleVi: string
  titleEn: string
  fileSizeBytes: number
  boneCount: number
  lods: {
    high: { vertices: number; triangles: number }
    medium: { vertices: number; triangles: number }
    low: { vertices: number; triangles: number }
  }
  clips: string[]
}

export interface BuildingLodTierEntry {
  glbPath: string
  relativeGlbPath: string
  glbDriveId?: string
  fileSizeBytes: number
  vertices: number
  triangles: number
}

export interface TieredAssetManifestEntry {
  id: string
  nameVi: string
  nameEn: string
  titleVi: string
  titleEn: string
  footprint: readonly [number, number]
  hasSnow: boolean
  hasCourtyard: boolean
  parts: readonly string[]
  blendDriveId?: string
  lods: Readonly<Record<LodTier, BuildingLodTierEntry>>
}

export interface BuildingManifestEntry extends TieredAssetManifestEntry {
  buildingId: string
}

export interface EnvironmentManifestEntry extends TieredAssetManifestEntry {
  kitId: string
}

export interface AssetClipMeta {
  id: Exclude<AssetClipId, 't-pose'>
  category: AssetAnimCategory
  shortLabel: string
  label: string
  loop: boolean
}

export const LOD_MESH_NAMES: Readonly<Record<LodTier, string>> = {
  high: 'LOD0_High',
  medium: 'LOD1_Medium',
  low: 'LOD2_Low',
}

export const LOD_TIER_LABELS: Readonly<Record<LodTier, string>> = {
  high: 'LOD0 High',
  medium: 'LOD1 Medium',
  low: 'LOD2 Low',
}

export const ASSET_CLIP_CATALOG: readonly AssetClipMeta[] = [
  { id: 'Idle_1', category: 'Idle', shortLabel: '1', label: 'Idle 1', loop: true },
  { id: 'Idle_2', category: 'Idle', shortLabel: '2', label: 'Idle 2', loop: true },
  { id: 'Idle_3', category: 'Idle', shortLabel: '3', label: 'Idle 3', loop: true },
  { id: 'Move_1', category: 'Move', shortLabel: 'Walk', label: 'Move 1 (Walk)', loop: true },
  { id: 'Move_2', category: 'Move', shortLabel: 'Run', label: 'Move 2 (Run)', loop: true },
  { id: 'Attack_1', category: 'Attack', shortLabel: '1', label: 'Attack 1', loop: true },
  { id: 'Attack_2', category: 'Attack', shortLabel: '2', label: 'Attack 2', loop: true },
  { id: 'Attack_3', category: 'Attack', shortLabel: '3', label: 'Attack 3', loop: true },
  { id: 'Skill_1', category: 'Skill', shortLabel: '1', label: 'Skill 1', loop: true },
  { id: 'Skill_2', category: 'Skill', shortLabel: '2', label: 'Skill 2', loop: true },
  { id: 'Skill_3', category: 'Skill', shortLabel: '3', label: 'Skill 3', loop: true },
  { id: 'Hit_1', category: 'Hit', shortLabel: '1', label: 'Hit 1', loop: true },
  { id: 'Hit_2', category: 'Hit', shortLabel: '2', label: 'Hit 2', loop: true },
  { id: 'Hit_3', category: 'Hit', shortLabel: '3', label: 'Hit 3', loop: true },
  { id: 'Death_1', category: 'Death', shortLabel: '1', label: 'Death 1', loop: false },
  { id: 'Death_2', category: 'Death', shortLabel: '2', label: 'Death 2', loop: false },
  { id: 'Death_3', category: 'Death', shortLabel: '3', label: 'Death 3', loop: false },
]

export const ASSET_CLIP_BY_ID: Readonly<Record<Exclude<AssetClipId, 't-pose'>, AssetClipMeta>> =
  Object.fromEntries(ASSET_CLIP_CATALOG.map((item) => [item.id, item])) as Record<
    Exclude<AssetClipId, 't-pose'>,
    AssetClipMeta
  >

export function resolveModelGlbUrl(
  entry: Pick<AssetManifestEntry, 'glbPath' | 'relativeGlbPath' | 'fileSizeBytes'>,
): string {
  const base = import.meta.env.BASE_URL.endsWith('/')
    ? import.meta.env.BASE_URL
    : `${import.meta.env.BASE_URL}/`
  const rel = (entry.relativeGlbPath || entry.glbPath).replace(/^\/+/, '')
  const versionQuery = entry.fileSizeBytes > 0 ? `?v=${entry.fileSizeBytes}` : ''
  return `${base}${rel}${versionQuery}`
}

export function resolveBuildingTierGlbUrl(
  entry: Pick<TieredAssetManifestEntry, 'lods'>,
  lod: LodTier,
): string {
  return resolveModelGlbUrl(entry.lods[lod])
}

export function formatFileSize(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
  }
  return `${(bytes / 1024).toFixed(1)} KB`
}

export function countSkeletonBones(root: THREE.Object3D): number {
  let maxBones = 0
  root.traverse((obj) => {
    if (obj instanceof THREE.SkinnedMesh && obj.skeleton) {
      maxBones = Math.max(maxBones, obj.skeleton.bones.length)
    }
  })
  return maxBones
}

function resolveLodTierForMeshName(name: string): LodTier | null {
  if (name === LOD_MESH_NAMES.high || name.startsWith('LOD0')) return 'high'
  if (name === LOD_MESH_NAMES.medium || name.startsWith('LOD1')) return 'medium'
  if (name === LOD_MESH_NAMES.low || name.startsWith('LOD2')) return 'low'
  return null
}

function resolveLodTierWithAncestors(obj: THREE.Object3D): LodTier | null {
  let cursor: THREE.Object3D | null = obj
  while (cursor) {
    const tier = resolveLodTierForMeshName(cursor.name)
    if (tier) return tier
    cursor = cursor.parent
  }
  return null
}

export function classifyBuildingMeshPart(name: string): BuildingPartKind {
  if (/Snow_?Courtyard/i.test(name)) return 'snow-courtyard'
  if (/Snow_?Core/i.test(name) || /Snow/i.test(name)) return 'snow-core'
  if (/Courtyard/i.test(name)) return 'courtyard'
  if (/Core/i.test(name)) return 'core'
  return 'other'
}

function readSingleMeshStats(mesh: THREE.Mesh, fallbackBones: number): MeshStats {
  const pos = mesh.geometry.getAttribute('position')
  const vertexCount = pos ? pos.count : 0
  const triangleCount = mesh.geometry.index
    ? Math.round(mesh.geometry.index.count / 3)
    : pos
      ? Math.round(pos.count / 3)
      : 0
  const jointCount =
    mesh instanceof THREE.SkinnedMesh && mesh.skeleton ? mesh.skeleton.bones.length : fallbackBones
  return {
    meshCount: 1,
    vertexCount,
    triangleCount,
    jointCount,
  }
}

export function collectLodStats(root: THREE.Object3D): Readonly<Record<LodTier, MeshStats>> {
  const boneCount = countSkeletonBones(root)
  const result: Record<LodTier, MeshStats> = {
    high: { meshCount: 0, vertexCount: 0, triangleCount: 0, jointCount: boneCount },
    medium: { meshCount: 0, vertexCount: 0, triangleCount: 0, jointCount: boneCount },
    low: { meshCount: 0, vertexCount: 0, triangleCount: 0, jointCount: boneCount },
  }

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return
    const tier = resolveLodTierWithAncestors(obj)
    if (!tier) return
    const single = readSingleMeshStats(obj, boneCount)
    result[tier] = {
      meshCount: result[tier].meshCount + single.meshCount,
      vertexCount: result[tier].vertexCount + single.vertexCount,
      triangleCount: result[tier].triangleCount + single.triangleCount,
      jointCount: Math.max(result[tier].jointCount, single.jointCount),
    }
  })

  return result
}

export function applyLodVisibility(root: THREE.Object3D, lod: LodTier): MeshStats {
  const boneCount = countSkeletonBones(root)
  const activeStats: MeshStats = {
    meshCount: 0,
    vertexCount: 0,
    triangleCount: 0,
    jointCount: boneCount,
  }

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return
    const tier = resolveLodTierWithAncestors(obj)
    if (!tier) return
    const isActive = tier === lod
    obj.visible = isActive
    if (isActive) {
      const single = readSingleMeshStats(obj, boneCount)
      activeStats.meshCount += single.meshCount
      activeStats.vertexCount += single.vertexCount
      activeStats.triangleCount += single.triangleCount
    }
  })

  return activeStats
}

export function applyBuildingVisibility(
  root: THREE.Object3D,
  lod: LodTier,
  options: BuildingVisibilityOptions,
): MeshStats {
  const activeStats: MeshStats = {
    meshCount: 0,
    vertexCount: 0,
    triangleCount: 0,
    jointCount: 0,
  }

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return
    const tier = resolveLodTierWithAncestors(obj)
    if (!tier) return
    const part = classifyBuildingMeshPart(obj.name)
    let partVisible = true
    if (part === 'courtyard') {
      partVisible = options.showCourtyard
    } else if (part === 'snow-core') {
      partVisible = options.showSnow
    } else if (part === 'snow-courtyard') {
      partVisible = options.showSnow && options.showCourtyard
    }
    const isActive = tier === lod && partVisible
    obj.visible = isActive
    if (isActive) {
      const single = readSingleMeshStats(obj, 0)
      activeStats.meshCount += single.meshCount
      activeStats.vertexCount += single.vertexCount
      activeStats.triangleCount += single.triangleCount
    }
  })

  return activeStats
}

function cloneMaterialInstance(mat: THREE.Material): THREE.Material {
  return mat.clone()
}

export function prepareLoadedGlbScene(
  source: THREE.Object3D,
  targetSize = 1.85,
  mode: 'character' | 'building' = 'character',
): { scene: THREE.Group; clonedRoot: THREE.Object3D } {
  const cloned = cloneSkeletonScene(source)
  const wrapper = new THREE.Group()
  wrapper.add(cloned)

  cloned.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return
    obj.castShadow = true
    obj.receiveShadow = true
    if (Array.isArray(obj.material)) {
      obj.material = obj.material.map(cloneMaterialInstance)
    } else if (obj.material instanceof THREE.Material) {
      obj.material = cloneMaterialInstance(obj.material)
    }
  })

  wrapper.updateMatrixWorld(true)

  const measureBox = new THREE.Box3()
  if (mode === 'building') {
    let hasLod0 = false
    cloned.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return
      if (resolveLodTierWithAncestors(obj) === 'high') {
        hasLod0 = true
      }
    })
    const includeForBounds = (obj: THREE.Mesh): boolean => {
      const part = classifyBuildingMeshPart(obj.name)
      if (part === 'snow-core' || part === 'snow-courtyard') return false
      if (hasLod0) {
        return resolveLodTierWithAncestors(obj) === 'high'
      }
      return true
    }

    let found = false
    cloned.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return
      if (includeForBounds(obj)) {
        measureBox.expandByObject(obj)
        found = true
      }
    })
    if (!found) {
      measureBox.setFromObject(cloned)
    }
    const rawSize = new THREE.Vector3()
    measureBox.getSize(rawSize)
    const maxSpan = Math.max(rawSize.x, rawSize.y, rawSize.z)
    const scale = maxSpan > 0.001 ? targetSize / maxSpan : 1
    cloned.scale.multiplyScalar(scale)

    wrapper.updateMatrixWorld(true)
    const scaledBox = new THREE.Box3()
    let scaledFound = false
    cloned.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return
      if (includeForBounds(obj)) {
        scaledBox.expandByObject(obj)
        scaledFound = true
      }
    })
    if (!scaledFound) {
      scaledBox.setFromObject(cloned)
    }
    const scaledCenter = new THREE.Vector3()
    scaledBox.getCenter(scaledCenter)
    cloned.position.x -= scaledCenter.x
    cloned.position.z -= scaledCenter.z
    cloned.position.y -= scaledBox.min.y
    return { scene: wrapper, clonedRoot: cloned }
  }

  const boundsTarget = cloned.getObjectByName(LOD_MESH_NAMES.high) ?? cloned
  const rawBox = new THREE.Box3().setFromObject(boundsTarget)
  const rawSize = new THREE.Vector3()
  rawBox.getSize(rawSize)
  const scale = rawSize.y > 0.001 ? targetSize / rawSize.y : 1
  cloned.scale.multiplyScalar(scale)

  wrapper.updateMatrixWorld(true)
  const scaledBox = new THREE.Box3().setFromObject(boundsTarget)
  const scaledCenter = new THREE.Vector3()
  scaledBox.getCenter(scaledCenter)
  cloned.position.x -= scaledCenter.x
  cloned.position.z -= scaledCenter.z
  cloned.position.y -= scaledBox.min.y

  return { scene: wrapper, clonedRoot: cloned }
}

export function createOverlaySkeletonHelper(target: THREE.Object3D): THREE.SkeletonHelper {
  const helper = new THREE.SkeletonHelper(target)
  helper.renderOrder = 999
  const mats = Array.isArray(helper.material) ? helper.material : [helper.material]
  for (const mat of mats) {
    if (mat instanceof THREE.LineBasicMaterial) {
      mat.depthTest = false
      mat.transparent = true
      mat.opacity = 0.9
      mat.color.set('#00e5ff')
    }
  }
  return helper
}

export function resetSkinnedPose(target: THREE.Object3D): void {
  target.traverse((obj) => {
    if (obj instanceof THREE.SkinnedMesh && obj.skeleton) {
      obj.skeleton.pose()
    }
  })
}

export function advanceAnimationMixer(mixer: THREE.AnimationMixer | null, deltaSec: number): void {
  if (!mixer) return
  mixer.update(Math.min(deltaSec, 0.05))
}

export function applyWireframeToGroup(group: THREE.Object3D, wireframe: boolean): void {
  group.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material]
    for (const mat of mats) {
      if (mat && 'wireframe' in mat) {
        ;(mat as THREE.MeshStandardMaterial).wireframe = wireframe
      }
    }
  })
}

export function disposeClonedGroup(group: THREE.Object3D): void {
  group.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material]
    for (const mat of mats) {
      if (mat instanceof THREE.Material) {
        mat.dispose()
      }
    }
  })
}
