import * as THREE from 'three'

export type HandSide = 'left' | 'right'

export interface HandCurlState {
  left: number
  right: number
}

export const DEFAULT_HAND_CURL: HandCurlState = {
  left: 0,
  right: 0,
}

const LOD_MESH_NAMES = ['LOD0_High', 'LOD1_Medium', 'LOD2_Low'] as const

interface FingerVertex {
  idx: number
  s0: number
  h0: number
  theta0: number
}

interface LodGeometryState {
  geometry: THREE.BufferGeometry
  posAttr: THREE.BufferAttribute
  posArr: Float32Array
  basePos: Float32Array
  normAttr: THREE.BufferAttribute | null
  normArr: Float32Array | null
  baseNorm: Float32Array | null
}

interface SideCurlData {
  side: HandSide
  sign: -1 | 1
  xKnuckle: number
  yFingerMid: number
  rNominal: number
  lodVerts: readonly FingerVertex[][]
}

export interface HandCurlRig {
  readonly baseCurl: HandCurlState
  readonly hasSide: Readonly<Record<HandSide, boolean>>
  readonly lods: readonly LodGeometryState[]
  readonly sides: readonly SideCurlData[]
}

function findMixamoBone(root: THREE.Object3D, canonicalName: string): THREE.Object3D | null {
  return (
    root.getObjectByName(canonicalName) ??
    root.getObjectByName(canonicalName.replace(/:/g, '')) ??
    null
  )
}

function readTuple3(val: unknown): [number, number, number] | null {
  if (
    Array.isArray(val) &&
    val.length === 3 &&
    val.every((n) => typeof n === 'number' && Number.isFinite(n))
  ) {
    return [val[0], val[1], val[2]]
  }
  return null
}

function clampCurl(val: number): number {
  if (!Number.isFinite(val)) return 0
  return Math.max(0, Math.min(1.5, val))
}

function extractVec3FloatArray(
  attr: THREE.BufferAttribute | THREE.InterleavedBufferAttribute,
): Float32Array {
  const out = new Float32Array(attr.count * 3)
  for (let i = 0; i < attr.count; i++) {
    out[i * 3] = attr.getX(i)
    out[i * 3 + 1] = attr.getY(i)
    out[i * 3 + 2] = attr.getZ(i)
  }
  return out
}

function buildSideCurlData(
  side: HandSide,
  clonedRoot: THREE.Object3D,
  invLod0: THREE.Matrix4,
  lods: readonly LodGeometryState[],
  savedMounts: Record<string, unknown> | undefined,
  savedCurls: Record<string, unknown> | undefined,
): { baseCurl: number; data: SideCurlData | null } {
  const handBoneName = side === 'right' ? 'mixamorig:RightHand' : 'mixamorig:LeftHand'
  const midBoneName = side === 'right' ? 'mixamorig:RightHandMiddle4' : 'mixamorig:LeftHandMiddle4'
  const handBone = findMixamoBone(clonedRoot, handBoneName)
  const midBone = findMixamoBone(clonedRoot, midBoneName)
  if (!handBone || !midBone || lods.length === 0) {
    return { baseCurl: 0, data: null }
  }

  const savedMount = readTuple3(savedMounts?.[side])
  const rawSavedCurl = savedCurls?.[side]
  const baseCurl =
    typeof rawSavedCurl === 'number' && Number.isFinite(rawSavedCurl)
      ? clampCurl(rawSavedCurl)
      : savedMount
        ? 1.0
        : 0.0

  const pWrist = new THREE.Vector3()
    .setFromMatrixPosition(handBone.matrixWorld)
    .applyMatrix4(invLod0)
  const pMid = new THREE.Vector3().setFromMatrixPosition(midBone.matrixWorld).applyMatrix4(invLod0)
  const handLen = pMid.distanceTo(pWrist)
  if (!(handLen > 0.02)) {
    return { baseCurl, data: null }
  }

  const sign: -1 | 1 = side === 'right' ? -1 : 1
  const lod0Pos = lods[0].basePos
  const handVerts: [number, number, number][] = []
  for (let i = 0; i < lod0Pos.length; i += 3) {
    const x = lod0Pos[i]
    const y = lod0Pos[i + 1]
    const z = lod0Pos[i + 2]
    if (
      sign * (x - pWrist.x) > 0.01 &&
      Math.abs(y - pWrist.y) < handLen * 1.1 &&
      Math.abs(z - pWrist.z) < handLen * 1.2
    ) {
      handVerts.push([x, y, z])
    }
  }
  if (handVerts.length === 0) {
    return { baseCurl, data: null }
  }

  const xKnuckleDefault = pWrist.x + sign * 0.42 * handLen
  const sliceHalf = Math.max(0.025, handLen * 0.14)
  const rawSlice = handVerts.filter(([x]) => Math.abs(x - xKnuckleDefault) <= sliceHalf)
  const sliceVerts = rawSlice.length > 0 ? rawSlice : handVerts

  let yPalmMin = Infinity
  let yBackMax = -Infinity
  for (const [, y] of sliceVerts) {
    if (y < yPalmMin) yPalmMin = y
    if (y > yBackMax) yBackMax = y
  }

  let xTipSigned = -Infinity
  let zMin = Infinity
  let zMax = -Infinity
  for (const [x, , z] of handVerts) {
    const sx = sign * x
    if (sx > xTipSigned) xTipSigned = sx
    if (z < zMin) zMin = z
    if (z > zMax) zMax = z
  }
  const zThumbCutoff = zMax - (zMax - zMin) * 0.18

  let xKnuckle = xKnuckleDefault
  let yFingerMid = 0.5 * (yPalmMin + yBackMax)
  let rNominal = 0.035

  const lodVerts: FingerVertex[][] = lods.map(() => [])

  if (baseCurl > 0.001) {
    xKnuckle = savedMount ? savedMount[0] : xKnuckleDefault
    const yCenter = savedMount ? savedMount[1] : yBackMax - 0.045
    rNominal = Math.max(0.028, Math.min(0.045, (yBackMax - yCenter) * 0.72 * baseCurl))
    const rBase = rNominal / baseCurl
    yFingerMid = yCenter + rBase

    for (let lodIdx = 0; lodIdx < lods.length; lodIdx++) {
      const basePos = lods[lodIdx].basePos
      const bucket = lodVerts[lodIdx]
      for (let vi = 0; vi < basePos.length / 3; vi++) {
        const i3 = vi * 3
        const x = basePos[i3]
        const y = basePos[i3 + 1]
        const z = basePos[i3 + 2]
        if (z <= zMin - 0.03 || z >= zThumbCutoff) continue
        const dx = sign * (x - xKnuckle)
        const dy = y - yCenter
        const rad = Math.hypot(dx, dy)
        if (rad < 0.01 || rad > rBase + 0.055) continue
        let theta = Math.atan2(dx, dy)
        if (theta < -0.5 && dy < 0 && dx > -0.025) {
          theta += 2 * Math.PI
        }
        if (theta > 0 && theta <= 3.65) {
          bucket.push({
            idx: vi,
            s0: theta * rBase,
            h0: rad - rBase,
            theta0: theta,
          })
        }
      }
    }
  } else {
    const xTip = sign * xTipSigned
    const fingerLen = Math.max(0.06, sign * (xTip - xKnuckle))
    const fingerCoreVerts = handVerts.filter(
      ([x, , z]) => sign * (x - xKnuckle) > 0 && z < zThumbCutoff,
    )
    if (fingerCoreVerts.length > 0) {
      yFingerMid = fingerCoreVerts.reduce((sum, [, y]) => sum + y, 0) / fingerCoreVerts.length
    }
    rNominal = Math.min(0.04, Math.max(0.028, fingerLen / 3.25))

    for (let lodIdx = 0; lodIdx < lods.length; lodIdx++) {
      const basePos = lods[lodIdx].basePos
      const bucket = lodVerts[lodIdx]
      for (let vi = 0; vi < basePos.length / 3; vi++) {
        const i3 = vi * 3
        const x = basePos[i3]
        const y = basePos[i3 + 1]
        const z = basePos[i3 + 2]
        if (
          sign * (x - xKnuckle) > 0 &&
          y > yPalmMin - 0.08 &&
          y < yBackMax + 0.08 &&
          z > zMin - 0.03 &&
          z < zThumbCutoff
        ) {
          bucket.push({
            idx: vi,
            s0: sign * (x - xKnuckle),
            h0: y - yFingerMid,
            theta0: 0,
          })
        }
      }
    }
  }

  return {
    baseCurl,
    data: {
      side,
      sign,
      xKnuckle,
      yFingerMid,
      rNominal,
      lodVerts,
    },
  }
}

export function createHandCurlRig(
  clonedRoot: THREE.Object3D,
  gltfUserData?: Record<string, unknown>,
): HandCurlRig {
  clonedRoot.updateMatrixWorld(true)

  const lods: LodGeometryState[] = []
  let lod0Mesh: THREE.Mesh | null = null

  for (const name of LOD_MESH_NAMES) {
    const node = clonedRoot.getObjectByName(name)
    if (!(node instanceof THREE.Mesh)) continue
    const rawPos = node.geometry.getAttribute('position')
    if (
      !(rawPos instanceof THREE.BufferAttribute) &&
      !(rawPos instanceof THREE.InterleavedBufferAttribute)
    ) {
      continue
    }

    const clonedGeo = node.geometry.clone()
    node.geometry = clonedGeo
    if (name === 'LOD0_High') {
      lod0Mesh = node
    }

    const posArr = extractVec3FloatArray(rawPos)
    const ownPosAttr = new THREE.BufferAttribute(posArr, 3)
    clonedGeo.setAttribute('position', ownPosAttr)
    const basePos = new Float32Array(posArr)

    const rawNorm = clonedGeo.getAttribute('normal')
    let ownNormAttr: THREE.BufferAttribute | null = null
    let normArr: Float32Array | null = null
    let baseNorm: Float32Array | null = null
    if (
      rawNorm instanceof THREE.BufferAttribute ||
      rawNorm instanceof THREE.InterleavedBufferAttribute
    ) {
      normArr = extractVec3FloatArray(rawNorm)
      ownNormAttr = new THREE.BufferAttribute(normArr, 3)
      clonedGeo.setAttribute('normal', ownNormAttr)
      baseNorm = new Float32Array(normArr)
    }

    lods.push({
      geometry: clonedGeo,
      posAttr: ownPosAttr,
      posArr,
      basePos,
      normAttr: ownNormAttr,
      normArr,
      baseNorm,
    })
  }

  if (!lod0Mesh || lods.length === 0) {
    return {
      baseCurl: { ...DEFAULT_HAND_CURL },
      hasSide: { left: false, right: false },
      lods,
      sides: [],
    }
  }

  const invLod0 = lod0Mesh.matrixWorld.clone().invert()
  const savedMounts =
    gltfUserData?.ngoalongHandMounts && typeof gltfUserData.ngoalongHandMounts === 'object'
      ? (gltfUserData.ngoalongHandMounts as Record<string, unknown>)
      : undefined
  const savedCurls =
    gltfUserData?.ngoalongHandCurl && typeof gltfUserData.ngoalongHandCurl === 'object'
      ? (gltfUserData.ngoalongHandCurl as Record<string, unknown>)
      : undefined

  const leftRes = buildSideCurlData('left', clonedRoot, invLod0, lods, savedMounts, savedCurls)
  const rightRes = buildSideCurlData('right', clonedRoot, invLod0, lods, savedMounts, savedCurls)

  const sides: SideCurlData[] = []
  if (leftRes.data) sides.push(leftRes.data)
  if (rightRes.data) sides.push(rightRes.data)

  return {
    baseCurl: {
      left: leftRes.baseCurl,
      right: rightRes.baseCurl,
    },
    hasSide: {
      left: Boolean(leftRes.data && leftRes.data.lodVerts[0]?.length > 0),
      right: Boolean(rightRes.data && rightRes.data.lodVerts[0]?.length > 0),
    },
    lods,
    sides,
  }
}

export function applyHandCurlRig(rig: HandCurlRig, curl: HandCurlState): void {
  for (let lodIdx = 0; lodIdx < rig.lods.length; lodIdx++) {
    const lod = rig.lods[lodIdx]
    lod.posArr.set(lod.basePos)
    if (lod.normArr && lod.baseNorm) {
      lod.normArr.set(lod.baseNorm)
    }

    for (const sideData of rig.sides) {
      const targetCurl = clampCurl(curl[sideData.side])
      const baseCurl = rig.baseCurl[sideData.side]
      if (Math.abs(targetCurl - baseCurl) < 1e-4) continue

      const verts = sideData.lodVerts[lodIdx]
      if (!verts || verts.length === 0) continue

      const { sign, xKnuckle, yFingerMid, rNominal } = sideData
      const rotSign = -sign

      for (const v of verts) {
        const i3 = v.idx * 3
        let dTheta: number

        if (targetCurl <= 0.001) {
          lod.posArr[i3] = xKnuckle + sign * v.s0
          lod.posArr[i3 + 1] = yFingerMid + v.h0
          lod.posArr[i3 + 2] = lod.basePos[i3 + 2]
          dTheta = -v.theta0
        } else {
          const rEff = rNominal / targetCurl
          const yCenterEff = yFingerMid - rEff
          const thetaNew = Math.min(3.65, v.s0 / rEff)
          const radNew = Math.max(0.014, rEff + v.h0)
          lod.posArr[i3] = xKnuckle + sign * radNew * Math.sin(thetaNew)
          lod.posArr[i3 + 1] = yCenterEff + radNew * Math.cos(thetaNew)
          lod.posArr[i3 + 2] = lod.basePos[i3 + 2]
          dTheta = thetaNew - v.theta0
        }

        if (lod.normArr && lod.baseNorm) {
          const nx = lod.baseNorm[i3]
          const ny = lod.baseNorm[i3 + 1]
          const nz = lod.baseNorm[i3 + 2]
          const cosD = Math.cos(dTheta)
          const sinD = Math.sin(dTheta)
          const nxNew = nx * cosD - rotSign * ny * sinD
          const nyNew = rotSign * nx * sinD + ny * cosD
          const len = Math.hypot(nxNew, nyNew, nz) || 1
          lod.normArr[i3] = nxNew / len
          lod.normArr[i3 + 1] = nyNew / len
          lod.normArr[i3 + 2] = nz / len
        }
      }
    }

    lod.posAttr.needsUpdate = true
    if (lod.normAttr) {
      lod.normAttr.needsUpdate = true
    }
  }
}

export function disposeHandCurlRig(rig: HandCurlRig): void {
  for (const lod of rig.lods) {
    lod.geometry.dispose()
  }
}
