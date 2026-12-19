import * as THREE from 'three'
import type { HandCurlState } from './handCurlTuner.ts'

export type TunablePropName = string

export interface PropTransformDelta {
  pan: readonly [number, number, number]
  rotDeg: readonly [number, number, number]
  scale: number
}

export interface PropBaseTransform {
  nodeName: TunablePropName
  parentBoneName: string
  position: THREE.Vector3
  quaternion: THREE.Quaternion
  scale: THREE.Vector3
}

export interface PropLocalTrsSnapshot {
  modelId: string
  nodeName: TunablePropName
  parentBoneName: string
  delta: PropTransformDelta
  localTRS: {
    translation: [number, number, number]
    rotation: [number, number, number, number]
    scale: [number, number, number]
  }
  handCurl?: HandCurlState
}

export interface MultiPropLocalTrsSnapshot {
  modelId: string
  props: readonly PropLocalTrsSnapshot[]
  handCurl?: HandCurlState
}

export const DEFAULT_PROP_DELTA: PropTransformDelta = {
  pan: [0, 0, 0],
  rotDeg: [0, 0, 0],
  scale: 1,
}

const AXES_HELPER_NAME = '__PropTunerAxesHelper__'

function degToRad(deg: number): number {
  return (deg * Math.PI) / 180
}

function round3(value: number): number {
  return Math.round(value * 1_000) / 1_000
}

function round6(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000
}

function computeAdjustedLocalTrs(base: PropBaseTransform, delta: PropTransformDelta) {
  const deltaOffset = new THREE.Vector3(delta.pan[0], delta.pan[1], delta.pan[2]).applyQuaternion(
    base.quaternion,
  )
  const position = base.position.clone().add(deltaOffset)

  const deltaQuat = new THREE.Quaternion().setFromEuler(
    new THREE.Euler(
      degToRad(delta.rotDeg[0]),
      degToRad(delta.rotDeg[1]),
      degToRad(delta.rotDeg[2]),
      'XYZ',
    ),
  )
  const quaternion = base.quaternion.clone().multiply(deltaQuat)
  const scale = base.scale.clone().multiplyScalar(delta.scale)

  return { position, quaternion, scale }
}

export function wrapDegrees(deg: number): number {
  const mod = ((((deg + 180) % 360) + 360) % 360) - 180
  return mod === -180 && deg > 0 ? 180 : Math.round(mod * 100) / 100
}

export function isPropDeltaDefault(delta: PropTransformDelta): boolean {
  return (
    delta.pan[0] === DEFAULT_PROP_DELTA.pan[0] &&
    delta.pan[1] === DEFAULT_PROP_DELTA.pan[1] &&
    delta.pan[2] === DEFAULT_PROP_DELTA.pan[2] &&
    delta.rotDeg[0] === DEFAULT_PROP_DELTA.rotDeg[0] &&
    delta.rotDeg[1] === DEFAULT_PROP_DELTA.rotDeg[1] &&
    delta.rotDeg[2] === DEFAULT_PROP_DELTA.rotDeg[2] &&
    delta.scale === DEFAULT_PROP_DELTA.scale
  )
}

function isLodMeshName(name: string): boolean {
  return /^LOD[012](?:_|$)/.test(name)
}

function isInternalHelper(obj: THREE.Object3D): boolean {
  return (
    obj.name.startsWith('__') ||
    obj instanceof THREE.AxesHelper ||
    obj instanceof THREE.SkeletonHelper
  )
}

function analyzeSubtree(root: THREE.Object3D): {
  hasBoneOrSkinnedOrLod: boolean
  hasNonSkinnedMesh: boolean
} {
  let hasBoneOrSkinnedOrLod = false
  let hasNonSkinnedMesh = false

  const walk = (node: THREE.Object3D) => {
    if (isInternalHelper(node)) return
    if (
      node instanceof THREE.Bone ||
      node instanceof THREE.SkinnedMesh ||
      isLodMeshName(node.name)
    ) {
      hasBoneOrSkinnedOrLod = true
    } else if (node instanceof THREE.Mesh) {
      hasNonSkinnedMesh = true
    }
    for (const child of node.children) {
      walk(child)
    }
  }

  walk(root)
  return { hasBoneOrSkinnedOrLod, hasNonSkinnedMesh }
}

function getPropSortPriority(name: string): number {
  if (name.startsWith('Shield_')) return 0
  if (name.startsWith('Weapon_')) return 1
  if (name.startsWith('Dynamic_')) return 2
  return 3
}

export function collectBasePropTransforms(
  clonedRoot: THREE.Object3D,
): ReadonlyMap<TunablePropName, PropBaseTransform> {
  const discovered: PropBaseTransform[] = []
  const seen = new Set<string>()

  const visit = (node: THREE.Object3D) => {
    if (isInternalHelper(node)) return
    if (node instanceof THREE.Bone) {
      for (const child of node.children) {
        visit(child)
      }
      return
    }
    if (node instanceof THREE.SkinnedMesh || isLodMeshName(node.name)) {
      return
    }

    const { hasBoneOrSkinnedOrLod, hasNonSkinnedMesh } = analyzeSubtree(node)
    if (hasBoneOrSkinnedOrLod) {
      for (const child of node.children) {
        visit(child)
      }
      return
    }

    if (!hasNonSkinnedMesh) return

    if (node.name && !seen.has(node.name)) {
      seen.add(node.name)
      discovered.push({
        nodeName: node.name,
        parentBoneName: node.parent?.name || 'root',
        position: node.position.clone(),
        quaternion: node.quaternion.clone(),
        scale: node.scale.clone(),
      })
      return
    }

    if (!node.name) {
      for (const child of node.children) {
        visit(child)
      }
    }
  }

  for (const child of clonedRoot.children) {
    visit(child)
  }

  discovered.sort((a, b) => {
    const prioDiff = getPropSortPriority(a.nodeName) - getPropSortPriority(b.nodeName)
    return prioDiff !== 0 ? prioDiff : a.nodeName.localeCompare(b.nodeName)
  })

  const map = new Map<TunablePropName, PropBaseTransform>()
  for (const entry of discovered) {
    map.set(entry.nodeName, entry)
  }
  return map
}

export function applyPropTransformDelta(
  clonedRoot: THREE.Object3D,
  baseMap: ReadonlyMap<TunablePropName, PropBaseTransform>,
  deltas: Readonly<Partial<Record<TunablePropName, PropTransformDelta>>>,
): void {
  for (const [nodeName, base] of baseMap) {
    const obj = clonedRoot.getObjectByName(nodeName)
    if (!obj) continue
    const delta = deltas[nodeName] ?? DEFAULT_PROP_DELTA
    const next = computeAdjustedLocalTrs(base, delta)
    obj.position.copy(next.position)
    obj.quaternion.copy(next.quaternion)
    obj.scale.copy(next.scale)
    obj.updateMatrixWorld(true)
  }
}

export function syncPropAxesHelper(
  clonedRoot: THREE.Object3D,
  activePropName: TunablePropName | null,
  showAxes: boolean,
): () => void {
  const removeExisting = () => {
    const existing = clonedRoot.getObjectByName(AXES_HELPER_NAME)
    if (existing) {
      existing.parent?.remove(existing)
      if (existing instanceof THREE.AxesHelper) {
        existing.dispose()
      }
    }
  }

  removeExisting()
  if (!showAxes || !activePropName) {
    return removeExisting
  }

  const target = clonedRoot.getObjectByName(activePropName)
  if (!target) {
    return removeExisting
  }

  const helper = new THREE.AxesHelper(0.32)
  helper.name = AXES_HELPER_NAME
  helper.renderOrder = 1000
  const mats = Array.isArray(helper.material) ? helper.material : [helper.material]
  for (const mat of mats) {
    if (mat instanceof THREE.LineBasicMaterial) {
      mat.depthTest = false
      mat.transparent = true
      mat.opacity = 0.95
    }
  }
  target.add(helper)

  return removeExisting
}

export function computePropLocalTrsSnapshot(
  modelId: string,
  base: PropBaseTransform,
  delta: PropTransformDelta,
  handCurl?: HandCurlState,
): PropLocalTrsSnapshot {
  const next = computeAdjustedLocalTrs(base, delta)
  return {
    modelId,
    nodeName: base.nodeName,
    parentBoneName: base.parentBoneName,
    delta: {
      pan: [round6(delta.pan[0]), round6(delta.pan[1]), round6(delta.pan[2])],
      rotDeg: [round6(delta.rotDeg[0]), round6(delta.rotDeg[1]), round6(delta.rotDeg[2])],
      scale: round6(delta.scale),
    },
    localTRS: {
      translation: [round6(next.position.x), round6(next.position.y), round6(next.position.z)],
      rotation: [
        round6(next.quaternion.x),
        round6(next.quaternion.y),
        round6(next.quaternion.z),
        round6(next.quaternion.w),
      ],
      scale: [round6(next.scale.x), round6(next.scale.y), round6(next.scale.z)],
    },
    ...(handCurl
      ? {
          handCurl: {
            left: round3(handCurl.left),
            right: round3(handCurl.right),
          },
        }
      : {}),
  }
}

export function computeMultiPropLocalTrsSnapshot(
  modelId: string,
  baseMap: ReadonlyMap<TunablePropName, PropBaseTransform>,
  deltas: Readonly<Partial<Record<TunablePropName, PropTransformDelta>>>,
  activePropName: TunablePropName | null,
  handCurl?: HandCurlState,
): PropLocalTrsSnapshot | MultiPropLocalTrsSnapshot | null {
  const modifiedBases: PropBaseTransform[] = []
  for (const [name, base] of baseMap) {
    const delta = deltas[name] ?? DEFAULT_PROP_DELTA
    if (!isPropDeltaDefault(delta)) {
      modifiedBases.push(base)
    }
  }

  if (modifiedBases.length >= 2) {
    return {
      modelId,
      props: modifiedBases.map((base) =>
        computePropLocalTrsSnapshot(modelId, base, deltas[base.nodeName] ?? DEFAULT_PROP_DELTA),
      ),
      ...(handCurl
        ? {
            handCurl: {
              left: round3(handCurl.left),
              right: round3(handCurl.right),
            },
          }
        : {}),
    }
  }

  const singleBase =
    modifiedBases[0] ?? (activePropName ? (baseMap.get(activePropName) ?? null) : null)
  if (!singleBase) return null

  return computePropLocalTrsSnapshot(
    modelId,
    singleBase,
    deltas[singleBase.nodeName] ?? DEFAULT_PROP_DELTA,
    handCurl,
  )
}
