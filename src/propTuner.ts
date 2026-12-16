import * as THREE from 'three'
import type { HandCurlState } from './handCurlTuner.ts'

export const TUNABLE_PROP_NAMES = [
  'Shield_LeftHand',
  'Shield_RightHand',
  'Weapon_RightHand',
  'Weapon_LeftHand',
] as const

export type TunablePropName = (typeof TUNABLE_PROP_NAMES)[number]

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

export function collectBasePropTransforms(
  clonedRoot: THREE.Object3D,
): ReadonlyMap<TunablePropName, PropBaseTransform> {
  const map = new Map<TunablePropName, PropBaseTransform>()
  for (const name of TUNABLE_PROP_NAMES) {
    const obj = clonedRoot.getObjectByName(name)
    if (!obj) continue
    map.set(name, {
      nodeName: name,
      parentBoneName: obj.parent?.name || 'unknown',
      position: obj.position.clone(),
      quaternion: obj.quaternion.clone(),
      scale: obj.scale.clone(),
    })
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
