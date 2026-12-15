import * as THREE from 'three'

export const DEFAULT_CAMERA_POS = [1.85, 1.18, 3.65] as const
export const DEFAULT_CAMERA_TARGET = [0, 0.92, 0] as const

export interface OrbitControlsHandle {
  object: THREE.Camera
  target: THREE.Vector3
  minDistance: number
  maxDistance: number
  update: () => boolean | void
}

const scratchOffset = new THREE.Vector3()

export function zoomOrbitCamera(ctrl: OrbitControlsHandle | null, factor: number): void {
  if (!ctrl) return
  scratchOffset.subVectors(ctrl.object.position, ctrl.target)
  const currentDist = Math.max(0.01, scratchOffset.length())
  const nextDist = THREE.MathUtils.clamp(
    currentDist * factor,
    ctrl.minDistance || 1.15,
    ctrl.maxDistance || 8.0,
  )
  scratchOffset.setLength(nextDist)
  ctrl.object.position.copy(ctrl.target).add(scratchOffset)
  ctrl.update()
}

export function resetOrbitCamera(ctrl: OrbitControlsHandle | null): void {
  if (!ctrl) return
  ctrl.target.set(DEFAULT_CAMERA_TARGET[0], DEFAULT_CAMERA_TARGET[1], DEFAULT_CAMERA_TARGET[2])
  ctrl.object.position.set(DEFAULT_CAMERA_POS[0], DEFAULT_CAMERA_POS[1], DEFAULT_CAMERA_POS[2])
  ctrl.update()
}
