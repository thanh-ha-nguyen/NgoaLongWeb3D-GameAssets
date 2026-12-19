import * as THREE from 'three'
import { clone as cloneSkeletonScene } from 'three/examples/jsm/utils/SkeletonUtils.js'

export type LodTier = 'high' | 'medium' | 'low'

export type StudioBgMode = 'light' | 'dark' | 'transparent'

export type AssetAnimCategory = 'Idle' | 'Move' | 'Attack' | 'Skill' | 'Hit' | 'Death'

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

export function resolveModelGlbUrl(entry: AssetManifestEntry): string {
  const base = import.meta.env.BASE_URL.endsWith('/')
    ? import.meta.env.BASE_URL
    : `${import.meta.env.BASE_URL}/`
  const rel = (entry.relativeGlbPath || entry.glbPath).replace(/^\/+/, '')
  const versionQuery = entry.fileSizeBytes > 0 ? `?v=${entry.fileSizeBytes}` : ''
  return `${base}${rel}${versionQuery}`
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
    const tier = resolveLodTierForMeshName(obj.name)
    if (!tier) return
    result[tier] = readSingleMeshStats(obj, boneCount)
  })

  return result
}

export function applyLodVisibility(root: THREE.Object3D, lod: LodTier): MeshStats {
  const boneCount = countSkeletonBones(root)
  let activeStats: MeshStats = {
    meshCount: 0,
    vertexCount: 0,
    triangleCount: 0,
    jointCount: boneCount,
  }

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return
    const tier = resolveLodTierForMeshName(obj.name)
    if (!tier) return
    const isActive = tier === lod
    obj.visible = isActive
    if (isActive) {
      activeStats = readSingleMeshStats(obj, boneCount)
    }
  })

  return activeStats
}

function cloneMaterialInstance(mat: THREE.Material): THREE.Material {
  return mat.clone()
}

export function prepareLoadedGlbScene(
  source: THREE.Object3D,
  targetHeightMeters = 1.85,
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
  const boundsTarget = cloned.getObjectByName(LOD_MESH_NAMES.high) ?? cloned
  const rawBox = new THREE.Box3().setFromObject(boundsTarget)
  const rawSize = new THREE.Vector3()
  rawBox.getSize(rawSize)
  const scale = rawSize.y > 0.001 ? targetHeightMeters / rawSize.y : 1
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
