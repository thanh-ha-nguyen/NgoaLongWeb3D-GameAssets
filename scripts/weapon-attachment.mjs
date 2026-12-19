import { dedup, mergeDocuments, prune, textureCompress } from '@gltf-transform/functions'
import sharp from 'sharp'

export const WEAPON_PRESETS = {
  'melee-1h-right': {
    bone: 'mixamorig:RightHand',
    midBone: 'mixamorig:RightHandMiddle4',
    side: 'right',
    kind: 'hand',
    nodeName: 'Weapon_RightHand',
    shaftDir: [0, 0, 1],
    edgeDir: [-1, 0, 0],
  },
  'melee-2h-right': {
    bone: 'mixamorig:RightHand',
    midBone: 'mixamorig:RightHandMiddle4',
    side: 'right',
    kind: 'hand',
    nodeName: 'Weapon_RightHand',
    shaftDir: [0, 0, 1],
    edgeDir: [-1, 0, 0],
  },
  'staff-right': {
    bone: 'mixamorig:RightHand',
    midBone: 'mixamorig:RightHandMiddle4',
    side: 'right',
    kind: 'hand',
    nodeName: 'Weapon_RightHand',
    shaftDir: [0, 0, 1],
    edgeDir: [-1, 0, 0],
  },
  'melee-1h-left': {
    bone: 'mixamorig:LeftHand',
    midBone: 'mixamorig:LeftHandMiddle4',
    side: 'left',
    kind: 'hand',
    nodeName: 'Weapon_LeftHand',
    shaftDir: [0, 0, 1],
    edgeDir: [1, 0, 0],
  },
  'bow-left': {
    bone: 'mixamorig:LeftHand',
    midBone: 'mixamorig:LeftHandMiddle4',
    side: 'left',
    kind: 'hand',
    nodeName: 'Weapon_LeftHand',
    shaftDir: [0, 0, 1],
    edgeDir: [1, 0, 0],
  },
  'shield-left': {
    bone: 'mixamorig:LeftHand',
    midBone: 'mixamorig:LeftHandMiddle4',
    side: 'left',
    kind: 'hand',
    isShield: true,
    nodeName: 'Shield_LeftHand',
    legacyNodeNames: ['Shield_LeftForeArm'],
    shaftDir: [-1, 0, 0],
    edgeDir: [0, 1, 0],
  },
  'shield-right': {
    bone: 'mixamorig:RightHand',
    midBone: 'mixamorig:RightHandMiddle4',
    side: 'right',
    kind: 'hand',
    isShield: true,
    nodeName: 'Shield_RightHand',
    legacyNodeNames: ['Shield_RightForeArm'],
    shaftDir: [1, 0, 0],
    edgeDir: [0, 1, 0],
  },
  'head-plume': {
    bone: 'mixamorig:Head',
    kind: 'head-crown',
    nodeName: 'Dynamic_HelmetPlume',
    shaftDir: [0, 1, 0],
    edgeDir: [1, 0, 0],
  },
  'back-prop': {
    bone: 'mixamorig:Spine2',
    kind: 'back-spine',
    nodeName: 'Dynamic_BackProp',
    shaftDir: [0, 1, 0],
    edgeDir: [1, 0, 0],
  },
}

const LOD_NODE_NAMES = new Set(['LOD0_High', 'LOD1_Medium', 'LOD2_Low'])

function mat4Invert(m) {
  const out = new Float64Array(16)
  const a00 = m[0],
    a01 = m[1],
    a02 = m[2],
    a03 = m[3]
  const a10 = m[4],
    a11 = m[5],
    a12 = m[6],
    a13 = m[7]
  const a20 = m[8],
    a21 = m[9],
    a22 = m[10],
    a23 = m[11]
  const a30 = m[12],
    a31 = m[13],
    a32 = m[14],
    a33 = m[15]

  const b00 = a00 * a11 - a01 * a10
  const b01 = a00 * a12 - a02 * a10
  const b02 = a00 * a13 - a03 * a10
  const b03 = a01 * a12 - a02 * a11
  const b04 = a01 * a13 - a03 * a11
  const b05 = a02 * a13 - a03 * a12
  const b06 = a20 * a31 - a21 * a30
  const b07 = a20 * a32 - a22 * a30
  const b08 = a20 * a33 - a23 * a30
  const b09 = a21 * a32 - a22 * a31
  const b10 = a21 * a33 - a23 * a31
  const b11 = a22 * a33 - a23 * a32

  let det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06
  if (!det) throw new Error('Singular matrix cannot be inverted')
  det = 1.0 / det

  out[0] = (a11 * b11 - a12 * b10 + a13 * b09) * det
  out[1] = (a02 * b10 - a01 * b11 - a03 * b09) * det
  out[2] = (a31 * b05 - a32 * b04 + a33 * b03) * det
  out[3] = (a22 * b04 - a21 * b05 - a23 * b03) * det
  out[4] = (a12 * b08 - a10 * b11 - a13 * b07) * det
  out[5] = (a00 * b11 - a02 * b08 + a03 * b07) * det
  out[6] = (a32 * b02 - a30 * b05 - a33 * b01) * det
  out[7] = (a20 * b05 - a22 * b02 + a23 * b01) * det
  out[8] = (a10 * b10 - a11 * b08 + a13 * b06) * det
  out[9] = (a01 * b08 - a00 * b10 - a03 * b06) * det
  out[10] = (a30 * b04 - a31 * b02 + a33 * b00) * det
  out[11] = (a21 * b02 - a20 * b04 - a23 * b00) * det
  out[12] = (a11 * b07 - a10 * b09 - a12 * b06) * det
  out[13] = (a00 * b09 - a01 * b07 + a02 * b06) * det
  out[14] = (a31 * b01 - a30 * b03 - a32 * b00) * det
  out[15] = (a20 * b03 - a21 * b01 + a22 * b00) * det
  return out
}

function mat4Multiply(a, b) {
  const out = new Float64Array(16)
  for (let col = 0; col < 4; col++) {
    for (let row = 0; row < 4; row++) {
      out[col * 4 + row] =
        a[row] * b[col * 4] +
        a[4 + row] * b[col * 4 + 1] +
        a[8 + row] * b[col * 4 + 2] +
        a[12 + row] * b[col * 4 + 3]
    }
  }
  return out
}

function mat4FromEulerXYZDeg(rxDeg, ryDeg, rzDeg, scale = 1) {
  const toRad = Math.PI / 180
  const x = rxDeg * toRad
  const y = ryDeg * toRad
  const z = rzDeg * toRad
  const cx = Math.cos(x),
    sx = Math.sin(x)
  const cy = Math.cos(y),
    sy = Math.sin(y)
  const cz = Math.cos(z),
    sz = Math.sin(z)

  // Intrinsic XYZ = Rx * Ry * Rz
  const m00 = cy * cz
  const m01 = sx * sy * cz + cx * sz
  const m02 = -cx * sy * cz + sx * sz
  const m10 = -cy * sz
  const m11 = -sx * sy * sz + cx * cz
  const m12 = cx * sy * sz + sx * cz
  const m20 = sy
  const m21 = -sx * cy
  const m22 = cx * cy

  return new Float64Array([
    m00 * scale,
    m01 * scale,
    m02 * scale,
    0,
    m10 * scale,
    m11 * scale,
    m12 * scale,
    0,
    m20 * scale,
    m21 * scale,
    m22 * scale,
    0,
    0,
    0,
    0,
    1,
  ])
}

function mat4DecomposeTRS(m) {
  const tx = m[12],
    ty = m[13],
    tz = m[14]
  const sx = Math.hypot(m[0], m[1], m[2]) || 1
  const sy = Math.hypot(m[4], m[5], m[6]) || 1
  const sz = Math.hypot(m[8], m[9], m[10]) || 1

  const r00 = m[0] / sx,
    r01 = m[4] / sy,
    r02 = m[8] / sz
  const r10 = m[1] / sx,
    r11 = m[5] / sy,
    r12 = m[9] / sz
  const r20 = m[2] / sx,
    r21 = m[6] / sy,
    r22 = m[10] / sz

  const trace = r00 + r11 + r22
  let qw, qx, qy, qz
  if (trace > 0) {
    const s = 0.5 / Math.sqrt(trace + 1.0)
    qw = 0.25 / s
    qx = (r21 - r12) * s
    qy = (r02 - r20) * s
    qz = (r10 - r01) * s
  } else if (r00 > r11 && r00 > r22) {
    const s = 2.0 * Math.sqrt(1.0 + r00 - r11 - r22)
    qw = (r21 - r12) / s
    qx = 0.25 * s
    qy = (r01 + r10) / s
    qz = (r02 + r20) / s
  } else if (r11 > r22) {
    const s = 2.0 * Math.sqrt(1.0 + r11 - r00 - r22)
    qw = (r02 - r20) / s
    qx = (r01 + r10) / s
    qy = 0.25 * s
    qz = (r12 + r21) / s
  } else {
    const s = 2.0 * Math.sqrt(1.0 + r22 - r00 - r11)
    qw = (r10 - r01) / s
    qx = (r02 + r20) / s
    qy = (r12 + r21) / s
    qz = 0.25 * s
  }

  return {
    translation: [tx, ty, tz],
    rotation: [qx, qy, qz, qw],
    scale: [sx, sy, sz],
  }
}

function buildWeaponWorldMatrix(mountPoint, shaftDir, edgeDir, rotDeg = [0, 0, 0], scale = 1) {
  const norm = (v) => {
    const l = Math.hypot(v[0], v[1], v[2]) || 1
    return [v[0] / l, v[1] / l, v[2] / l]
  }
  const cross = (a, b) => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ]

  const yAxis = norm(shaftDir)
  const dotXY = edgeDir[0] * yAxis[0] + edgeDir[1] * yAxis[1] + edgeDir[2] * yAxis[2]
  const xAxis = norm([
    edgeDir[0] - dotXY * yAxis[0],
    edgeDir[1] - dotXY * yAxis[1],
    edgeDir[2] - dotXY * yAxis[2],
  ])
  const zAxis = norm(cross(xAxis, yAxis))

  const base = new Float64Array([
    xAxis[0],
    xAxis[1],
    xAxis[2],
    0,
    yAxis[0],
    yAxis[1],
    yAxis[2],
    0,
    zAxis[0],
    zAxis[1],
    zAxis[2],
    0,
    mountPoint[0],
    mountPoint[1],
    mountPoint[2],
    1,
  ])

  const localAdjust = mat4FromEulerXYZDeg(rotDeg[0], rotDeg[1], rotDeg[2], scale)
  return mat4Multiply(base, localAdjust)
}

function collectLod0Vertices(baseDoc) {
  const lod0Node = baseDoc
    .getRoot()
    .listNodes()
    .find((n) => n.getName() === 'LOD0_High')
  const mesh = lod0Node?.getMesh()
  if (!mesh) {
    throw new Error('Base GLB is missing LOD0_High mesh for dynamic grip calculation.')
  }

  const verts = []
  for (const prim of mesh.listPrimitives()) {
    const posAcc = prim.getAttribute('POSITION')
    if (!posAcc) continue
    const arr = posAcc.getArray()
    for (let i = 0; i < arr.length; i += 3) {
      verts.push([arr[i], arr[i + 1], arr[i + 2]])
    }
  }
  return verts
}

function deriveHandGrip(baseDoc, preset, curlFist) {
  const allNodes = baseDoc.getRoot().listNodes()
  const handNode = allNodes.find((n) => n.getName() === preset.bone)
  const midNode = allNodes.find((n) => n.getName() === preset.midBone)
  if (!handNode || !midNode) {
    throw new Error(
      `Missing required bones (${preset.bone}, ${preset.midBone}) for ${preset.nodeName}`,
    )
  }

  const rootExtras = baseDoc.getRoot().getExtras() ?? {}
  const savedMount = rootExtras?.ngoalongHandMounts?.[preset.side]
  const alreadyCurled = Array.isArray(savedMount) && savedMount.length === 3
  if (!preset.isShield && alreadyCurled) {
    return {
      boneNode: handNode,
      mountPoint: savedMount,
      curledSummary: 'already-curled',
      metrics: { reused: true },
    }
  }

  const mHand = handNode.getWorldMatrix()
  const mMid = midNode.getWorldMatrix()
  const pWrist = [mHand[12], mHand[13], mHand[14]]
  const pMid = [mMid[12], mMid[13], mMid[14]]
  const handLen = Math.hypot(pMid[0] - pWrist[0], pMid[1] - pWrist[1], pMid[2] - pWrist[2])
  const sign = preset.side === 'right' ? -1 : 1

  const verts = collectLod0Vertices(baseDoc)
  const handVerts = verts.filter(
    ([x, y, z]) =>
      sign * (x - pWrist[0]) > 0.01 &&
      Math.abs(y - pWrist[1]) < handLen * 1.1 &&
      Math.abs(z - pWrist[2]) < handLen * 1.2,
  )
  if (handVerts.length === 0) {
    throw new Error(`Found 0 hand vertices near ${preset.bone} on LOD0_High.`)
  }

  const xKnuckle = pWrist[0] + sign * 0.42 * handLen
  const sliceHalf = Math.max(0.025, handLen * 0.14)
  let sliceVerts = handVerts.filter(([x]) => Math.abs(x - xKnuckle) <= sliceHalf)
  if (sliceVerts.length === 0) {
    sliceVerts = handVerts
  }

  let yPalmMin = Infinity
  let yBackMax = -Infinity
  for (const [, y] of sliceVerts) {
    if (y < yPalmMin) yPalmMin = y
    if (y > yBackMax) yBackMax = y
  }

  let xTipSigned = -Infinity
  let zMin = Infinity
  let zMax = -Infinity
  let yHandBackMax = -Infinity
  for (const [x, y, z] of handVerts) {
    const sx = sign * x
    if (sx > xTipSigned) xTipSigned = sx
    if (y > yHandBackMax) yHandBackMax = y
    if (z < zMin) zMin = z
    if (z > zMax) zMax = z
  }
  const xTip = sign * xTipSigned
  const fingerLen = Math.max(0.06, sign * (xTip - xKnuckle))
  const zThumbCutoff = zMax - (zMax - zMin) * 0.18

  const fingerCoreVerts = handVerts.filter(
    ([x, , z]) => sign * (x - xKnuckle) > 0 && z < zThumbCutoff,
  )
  const ySampleVerts = fingerCoreVerts.length > 0 ? fingerCoreVerts : sliceVerts
  const yFingerMid =
    fingerCoreVerts.length > 0
      ? ySampleVerts.reduce((sum, [, y]) => sum + y, 0) / ySampleVerts.length
      : 0.5 * (yPalmMin + yBackMax)

  const zSampleVerts = fingerCoreVerts.length > 0 ? fingerCoreVerts : handVerts
  const zCenter = zSampleVerts.reduce((sum, [, , z]) => sum + z, 0) / zSampleVerts.length

  const R = Math.min(0.04, Math.max(0.028, fingerLen / 3.25))

  let curledSummary = alreadyCurled ? 'already-curled' : null
  if (curlFist && !alreadyCurled) {
    const yCenter = yFingerMid - R
    const rotSign = -sign // +1 for right hand (Z rot +theta), -1 for left hand (Z rot -theta)
    const perLodCounts = []

    for (const node of allNodes) {
      const nodeName = node.getName()
      if (!LOD_NODE_NAMES.has(nodeName)) continue
      const mesh = node.getMesh()
      if (!mesh) continue

      let curledCount = 0
      for (const prim of mesh.listPrimitives()) {
        const posAcc = prim.getAttribute('POSITION')
        const normAcc = prim.getAttribute('NORMAL')
        if (!posAcc) continue

        const posArr = new Float32Array(posAcc.getArray())
        const normArr = normAcc ? new Float32Array(normAcc.getArray()) : null
        const count = posAcc.getCount()

        for (let i = 0; i < count; i++) {
          const i3 = i * 3
          const x = posArr[i3]
          const y = posArr[i3 + 1]
          const z = posArr[i3 + 2]

          if (
            sign * (x - xKnuckle) > 0 &&
            y > yPalmMin - 0.08 &&
            y < yBackMax + 0.08 &&
            z > zMin - 0.03 &&
            z < zThumbCutoff
          ) {
            const s = sign * (x - xKnuckle)
            const theta = Math.min(3.35, s / R)
            const h = y - yFingerMid
            const rad = Math.max(0.014, R + h)
            const cosT = Math.cos(theta)
            const sinT = Math.sin(theta)

            posArr[i3] = xKnuckle + sign * rad * sinT
            posArr[i3 + 1] = yCenter + rad * cosT
            posArr[i3 + 2] = z

            if (normArr) {
              const nx = normArr[i3]
              const ny = normArr[i3 + 1]
              const nz = normArr[i3 + 2]
              const nxNew = nx * cosT - rotSign * ny * sinT
              const nyNew = rotSign * nx * sinT + ny * cosT
              const len = Math.hypot(nxNew, nyNew, nz) || 1
              normArr[i3] = nxNew / len
              normArr[i3 + 1] = nyNew / len
              normArr[i3 + 2] = nz / len
            }
            curledCount++
          }
        }

        posAcc.setArray(posArr)
        if (normAcc && normArr) {
          normAcc.setArray(normArr)
        }
      }
      perLodCounts.push(`${nodeName}:${curledCount}`)
    }
    curledSummary = perLodCounts.join(', ')
  }

  const palmMount = curlFist
    ? [xKnuckle, yFingerMid - R, zCenter]
    : [xKnuckle, yFingerMid - 0.18 * handLen, zCenter]

  if (curlFist && !alreadyCurled) {
    baseDoc.getRoot().setExtras({
      ...rootExtras,
      ngoalongHandMounts: {
        ...(rootExtras.ngoalongHandMounts ?? {}),
        [preset.side]: palmMount,
      },
      ngoalongHandCurl: {
        ...(rootExtras.ngoalongHandCurl ?? {}),
        [preset.side]: 1,
      },
    })
  }

  const mountPoint = preset.isShield
    ? [pWrist[0] + sign * 0.25 * handLen, yHandBackMax + 0.008, 0.5 * (zMin + zMax)]
    : palmMount

  return {
    boneNode: handNode,
    mountPoint,
    curledSummary,
    metrics: { xKnuckle, yFingerMid, zCenter, R },
  }
}

export function normalizeWeaponDocument(weaponDoc, { mode, height, gripFrac = 0.2 }) {
  const validModes = new Set(['vertical', 'shield', 't-mace', 'plume'])
  if (!validModes.has(mode)) {
    throw new Error(
      `Unknown normalize mode "${mode}". Valid modes: vertical, shield, t-mace, plume`,
    )
  }
  const meshes = weaponDoc.getRoot().listMeshes()
  if (meshes.length === 0) {
    throw new Error('Weapon GLB contains no meshes to normalize.')
  }

  // Collect all vertex positions across meshes/primitives to determine bounds
  let minX = Infinity,
    maxX = -Infinity
  let minY = Infinity,
    maxY = -Infinity
  let minZ = Infinity,
    maxZ = -Infinity
  const allPos = []
  for (const mesh of meshes) {
    for (const prim of mesh.listPrimitives()) {
      const posAcc = prim.getAttribute('POSITION')
      if (!posAcc) continue
      const arr = posAcc.getArray()
      for (let i = 0; i < arr.length; i += 3) {
        const x = arr[i],
          y = arr[i + 1],
          z = arr[i + 2]
        if (x < minX) minX = x
        if (x > maxX) maxX = x
        if (y < minY) minY = y
        if (y > maxY) maxY = y
        if (z < minZ) minZ = z
        if (z > maxZ) maxZ = z
        allPos.push([x, y, z])
      }
    }
  }
  if (allPos.length === 0) return

  const spanX = Math.max(1e-5, maxX - minX)
  const spanY = Math.max(1e-5, maxY - minY)

  if (mode === 'vertical') {
    const targetH = Number.isFinite(height) && height > 0 ? height : 1.15
    const scale = targetH / spanY
    const gf = Number.isFinite(gripFrac) ? gripFrac : 0.2
    const yLo = minY + spanY * Math.max(0, gf - 0.06)
    const yHi = minY + spanY * Math.min(1, gf + 0.06)
    const band = allPos.filter(([, y]) => y >= yLo && y <= yHi)
    const cx = band.length > 0 ? band.reduce((s, [x]) => s + x, 0) / band.length : 0
    const cz = band.length > 0 ? band.reduce((s, [, , z]) => s + z, 0) / band.length : 0
    const gripY = minY + spanY * gf

    for (const mesh of meshes) {
      for (const prim of mesh.listPrimitives()) {
        prim.setAttribute('TANGENT', null)
        const posAcc = prim.getAttribute('POSITION')
        if (!posAcc) continue
        const pos = new Float32Array(posAcc.getArray())
        for (let i = 0; i < pos.length; i += 3) {
          pos[i] = (pos[i] - cx) * scale
          pos[i + 1] = (pos[i + 1] - gripY) * scale
          pos[i + 2] = (pos[i + 2] - cz) * scale
        }
        posAcc.setArray(pos)
      }
    }
    return
  }

  if (mode === 'shield') {
    const targetH = Number.isFinite(height) && height > 0 ? height : 0.72
    const scale = targetH / spanY
    const cx = 0.5 * (minX + maxX)
    const cy = 0.5 * (minY + maxY)
    const cz = 0.5 * (minZ + maxZ)

    // Rotate +90 deg around glTF +Y: (x, y, z) -> (z, y, -x), det = +1, so +Z front faces +X
    let newMinX = Infinity
    for (const [x, , z] of allPos) {
      const rx = (z - cz) * scale
      if (rx < newMinX) newMinX = rx
      void x
    }

    for (const mesh of meshes) {
      for (const prim of mesh.listPrimitives()) {
        prim.setAttribute('TANGENT', null)
        const posAcc = prim.getAttribute('POSITION')
        const normAcc = prim.getAttribute('NORMAL')
        if (!posAcc) continue
        const pos = new Float32Array(posAcc.getArray())
        for (let i = 0; i < pos.length; i += 3) {
          const dx = (pos[i] - cx) * scale
          const dy = (pos[i + 1] - cy) * scale
          const dz = (pos[i + 2] - cz) * scale
          pos[i] = dz - newMinX
          pos[i + 1] = dy
          pos[i + 2] = -dx
        }
        posAcc.setArray(pos)
        if (normAcc) {
          const nrm = new Float32Array(normAcc.getArray())
          for (let i = 0; i < nrm.length; i += 3) {
            const nx = nrm[i],
              ny = nrm[i + 1],
              nz = nrm[i + 2]
            nrm[i] = nz
            nrm[i + 1] = ny
            nrm[i + 2] = -nx
          }
          normAcc.setArray(nrm)
        }
      }
    }
    return
  }

  if (mode === 'plume') {
    const targetH = Number.isFinite(height) && height > 0 ? height : 0.9
    const scale = targetH / spanY
    const anchorFrac = Number.isFinite(gripFrac) ? gripFrac : 0.14
    const cx = 0.5 * (minX + maxX)
    const anchorY = maxY - anchorFrac * spanY
    const spanZ = Math.max(1e-5, maxZ - minZ)
    const anchorZ = maxZ - 0.18 * spanZ

    for (const mesh of meshes) {
      for (const prim of mesh.listPrimitives()) {
        prim.setAttribute('TANGENT', null)
        const posAcc = prim.getAttribute('POSITION')
        if (!posAcc) continue
        const pos = new Float32Array(posAcc.getArray())
        for (let i = 0; i < pos.length; i += 3) {
          pos[i] = (pos[i] - cx) * scale
          pos[i + 1] = (pos[i + 1] - anchorY) * scale
          pos[i + 2] = (pos[i + 2] - anchorZ) * scale
        }
        posAcc.setArray(pos)
      }
    }
    return
  }

  // mode === 't-mace'
  const targetH = Number.isFinite(height) && height > 0 ? height : 0.8
  const scale = targetH / spanY
  const handleCutoff = minX + 0.42 * spanX
  const handleVerts = allPos.filter(([x]) => x < handleCutoff)
  const hVerts = handleVerts.length > 0 ? handleVerts : allPos
  const minHx = Math.min(...hVerts.map(([x]) => x))
  const gx = minHx + 0.13
  const gy = hVerts.reduce((s, [, y]) => s + y, 0) / hVerts.length
  const gz = hVerts.reduce((s, [, , z]) => s + z, 0) / hVerts.length

  // Rotate (dx, dy, dz) -> (dy, dx, -dz), det = +1: handle -X -> -Y, drum +X -> +Y, crystal +Y -> +X
  for (const mesh of meshes) {
    for (const prim of mesh.listPrimitives()) {
      prim.setAttribute('TANGENT', null)
      const posAcc = prim.getAttribute('POSITION')
      const normAcc = prim.getAttribute('NORMAL')
      if (!posAcc) continue
      const pos = new Float32Array(posAcc.getArray())
      for (let i = 0; i < pos.length; i += 3) {
        const dx = (pos[i] - gx) * scale
        const dy = (pos[i + 1] - gy) * scale
        const dz = (pos[i + 2] - gz) * scale
        pos[i] = dy
        pos[i + 1] = dx
        pos[i + 2] = -dz
      }
      posAcc.setArray(pos)
      if (normAcc) {
        const nrm = new Float32Array(normAcc.getArray())
        for (let i = 0; i < nrm.length; i += 3) {
          const nx = nrm[i],
            ny = nrm[i + 1],
            nz = nrm[i + 2]
          nrm[i] = ny
          nrm[i + 1] = nx
          nrm[i + 2] = -nz
        }
        normAcc.setArray(nrm)
      }
    }
  }
}

export function curlHandFistOnly(baseDoc, side) {
  const presetName = side === 'left' ? 'melee-1h-left' : 'melee-1h-right'
  return deriveHandGrip(baseDoc, WEAPON_PRESETS[presetName], true)
}

export function applyHandCurlToDocument(doc, side, rawTargetCurl) {
  if (side !== 'left' && side !== 'right') {
    throw new Error(`Invalid hand side "${side}". Expected "left" or "right".`)
  }
  if (!Number.isFinite(rawTargetCurl)) {
    throw new Error(`Invalid hand curl value "${rawTargetCurl}" for ${side}.`)
  }
  const targetCurl = Math.round(Math.max(0, Math.min(1.5, rawTargetCurl)) * 1000) / 1000

  const boneName = side === 'right' ? 'mixamorig:RightHand' : 'mixamorig:LeftHand'
  const midBoneName = side === 'right' ? 'mixamorig:RightHandMiddle4' : 'mixamorig:LeftHandMiddle4'
  const allNodes = doc.getRoot().listNodes()
  const handNode = allNodes.find((n) => n.getName() === boneName)
  const midNode = allNodes.find((n) => n.getName() === midBoneName)
  if (!handNode || !midNode) {
    throw new Error(`Missing required bones (${boneName}, ${midBoneName}) for hand curl.`)
  }

  const rootExtras = doc.getRoot().getExtras() ?? {}
  const savedMounts = rootExtras?.ngoalongHandMounts ?? {}
  const savedCurls = rootExtras?.ngoalongHandCurl ?? {}
  const savedMount = savedMounts?.[side]
  const hasSavedMount =
    Array.isArray(savedMount) &&
    savedMount.length === 3 &&
    savedMount.every((n) => Number.isFinite(n))
  const rawSavedCurl = savedCurls?.[side]
  const baseCurl =
    typeof rawSavedCurl === 'number' && Number.isFinite(rawSavedCurl)
      ? Math.max(0, Math.min(1.5, rawSavedCurl))
      : hasSavedMount
        ? 1.0
        : 0.0

  const mHand = handNode.getWorldMatrix()
  const mMid = midNode.getWorldMatrix()
  const pWrist = [mHand[12], mHand[13], mHand[14]]
  const pMid = [mMid[12], mMid[13], mMid[14]]
  const handLen = Math.hypot(pMid[0] - pWrist[0], pMid[1] - pWrist[1], pMid[2] - pWrist[2])
  const sign = side === 'right' ? -1 : 1

  const verts = collectLod0Vertices(doc)
  const handVerts = verts.filter(
    ([x, y, z]) =>
      sign * (x - pWrist[0]) > 0.01 &&
      Math.abs(y - pWrist[1]) < handLen * 1.1 &&
      Math.abs(z - pWrist[2]) < handLen * 1.2,
  )
  if (handVerts.length === 0) {
    throw new Error(`Found 0 hand vertices near ${boneName} on LOD0_High.`)
  }

  const xKnuckleDefault = pWrist[0] + sign * 0.42 * handLen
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
  const xTip = sign * xTipSigned
  const zThumbCutoff = zMax - (zMax - zMin) * 0.18
  const fingerCoreVerts = handVerts.filter(
    ([x, , z]) => sign * (x - xKnuckleDefault) > 0 && z < zThumbCutoff,
  )
  const zCenter =
    (fingerCoreVerts.length > 0 ? fingerCoreVerts : handVerts).reduce((s, [, , z]) => s + z, 0) /
    (fingerCoreVerts.length > 0 ? fingerCoreVerts.length : handVerts.length)

  let xKnuckle = xKnuckleDefault
  let yCenterBase = yBackMax - 0.045
  let rBase = 0.035
  let rNominal = 0.035
  let yFingerMid =
    fingerCoreVerts.length > 0
      ? fingerCoreVerts.reduce((sum, [, y]) => sum + y, 0) / fingerCoreVerts.length
      : 0.5 * (yPalmMin + yBackMax)

  if (baseCurl > 0.001) {
    xKnuckle = hasSavedMount ? savedMount[0] : xKnuckleDefault
    yCenterBase = hasSavedMount ? savedMount[1] : yBackMax - 0.045
    rNominal = Math.max(0.028, Math.min(0.045, (yBackMax - yCenterBase) * 0.72 * baseCurl))
    rBase = rNominal / baseCurl
    yFingerMid = yCenterBase + rBase
  } else {
    const fingerLen = Math.max(0.06, sign * (xTip - xKnuckle))
    rNominal = Math.min(0.04, Math.max(0.028, fingerLen / 3.25))
  }

  const perLodCounts = []
  if (Math.abs(targetCurl - baseCurl) >= 1e-4) {
    const rotSign = -sign
    for (const node of allNodes) {
      const nodeName = node.getName()
      if (!LOD_NODE_NAMES.has(nodeName)) continue
      const mesh = node.getMesh()
      if (!mesh) continue

      let updatedCount = 0
      for (const prim of mesh.listPrimitives()) {
        const posAcc = prim.getAttribute('POSITION')
        const normAcc = prim.getAttribute('NORMAL')
        if (!posAcc) continue

        const posArr = new Float32Array(posAcc.getArray())
        const normArr = normAcc ? new Float32Array(normAcc.getArray()) : null
        const count = posAcc.getCount()

        for (let i = 0; i < count; i++) {
          const i3 = i * 3
          const x = posArr[i3]
          const y = posArr[i3 + 1]
          const z = posArr[i3 + 2]

          let matched = false
          let s0 = 0
          let h0 = 0
          let theta0 = 0

          if (baseCurl > 0.001) {
            if (z > zMin - 0.03 && z < zThumbCutoff) {
              const dx = sign * (x - xKnuckle)
              const dy = y - yCenterBase
              const rad = Math.hypot(dx, dy)
              if (rad >= 0.01 && rad <= rBase + 0.055) {
                let theta = Math.atan2(dx, dy)
                if (theta < -0.5 && dy < 0 && dx > -0.025) {
                  theta += 2 * Math.PI
                }
                if (theta > 0 && theta <= 3.65) {
                  matched = true
                  s0 = theta * rBase
                  h0 = rad - rBase
                  theta0 = theta
                }
              }
            }
          } else if (
            sign * (x - xKnuckle) > 0 &&
            y > yPalmMin - 0.08 &&
            y < yBackMax + 0.08 &&
            z > zMin - 0.03 &&
            z < zThumbCutoff
          ) {
            matched = true
            s0 = sign * (x - xKnuckle)
            h0 = y - yFingerMid
            theta0 = 0
          }

          if (!matched) continue

          let dTheta
          if (targetCurl <= 0.001) {
            posArr[i3] = xKnuckle + sign * s0
            posArr[i3 + 1] = yFingerMid + h0
            dTheta = -theta0
          } else {
            const rEff = rNominal / targetCurl
            const yCenterEff = yFingerMid - rEff
            const thetaNew = Math.min(3.65, s0 / rEff)
            const radNew = Math.max(0.014, rEff + h0)
            posArr[i3] = xKnuckle + sign * radNew * Math.sin(thetaNew)
            posArr[i3 + 1] = yCenterEff + radNew * Math.cos(thetaNew)
            dTheta = thetaNew - theta0
          }

          if (normArr) {
            const nx = normArr[i3]
            const ny = normArr[i3 + 1]
            const nz = normArr[i3 + 2]
            const cosD = Math.cos(dTheta)
            const sinD = Math.sin(dTheta)
            const nxNew = nx * cosD - rotSign * ny * sinD
            const nyNew = rotSign * nx * sinD + ny * cosD
            const len = Math.hypot(nxNew, nyNew, nz) || 1
            normArr[i3] = nxNew / len
            normArr[i3 + 1] = nyNew / len
            normArr[i3 + 2] = nz / len
          }
          updatedCount++
        }

        posAcc.setArray(posArr)
        if (normAcc && normArr) {
          normAcc.setArray(normArr)
        }
      }
      perLodCounts.push(`${nodeName}:${updatedCount}`)
    }
  }

  const nextMounts = { ...savedMounts }
  if (targetCurl > 0.001) {
    nextMounts[side] = [xKnuckle, yFingerMid - rNominal / targetCurl, zCenter]
  } else {
    delete nextMounts[side]
  }
  doc.getRoot().setExtras({
    ...rootExtras,
    ngoalongHandMounts: nextMounts,
    ngoalongHandCurl: {
      ...savedCurls,
      [side]: targetCurl,
    },
  })

  return {
    side,
    baseCurl,
    targetCurl,
    summary: perLodCounts.join(', ') || 'unchanged',
  }
}

function removeExistingNodeByName(doc, targetName) {
  for (const node of doc.getRoot().listNodes()) {
    if (node.getName() !== targetName) continue
    const parent = node.getParentNode()
    if (parent) {
      parent.removeChild(node)
    }
    node.dispose()
  }
}

function deriveBoneMount(baseDoc, preset) {
  const allNodes = baseDoc.getRoot().listNodes()
  const boneNode = allNodes.find((n) => n.getName() === preset.bone)
  if (!boneNode) {
    throw new Error(`Missing required bone (${preset.bone}) for ${preset.nodeName}`)
  }
  const mBone = boneNode.getWorldMatrix()
  const bp = [mBone[12], mBone[13], mBone[14]]
  const verts = collectLod0Vertices(baseDoc)

  if (preset.kind === 'head-crown') {
    let maxY = -Infinity
    for (const [x, y, z] of verts) {
      if (y >= bp[1] && Math.abs(x - bp[0]) <= 0.35 && Math.abs(z - bp[2]) <= 0.35) {
        if (y > maxY) maxY = y
      }
    }
    const crownY = Number.isFinite(maxY) ? maxY - 0.02 : bp[1] + 0.32
    return {
      boneNode,
      mountPoint: [bp[0], crownY, bp[2]],
      curledSummary: null,
      metrics: { kind: preset.kind, crownY },
    }
  }

  // kind === 'back-spine'
  let minZ = Infinity
  for (const [x, y, z] of verts) {
    if (Math.abs(x - bp[0]) <= 0.32 && Math.abs(y - (bp[1] + 0.08)) <= 0.25) {
      if (z < minZ) minZ = z
    }
  }
  const backZ = Number.isFinite(minZ) ? minZ : bp[2] - 0.18
  return {
    boneNode,
    mountPoint: [bp[0], bp[1] + 0.08, backZ],
    curledSummary: null,
    metrics: { kind: preset.kind, backZ },
  }
}

export async function attachWeaponToDocument(baseDoc, io, spec) {
  const preset = WEAPON_PRESETS[spec.preset]
  if (!preset) {
    throw new Error(
      `Unknown weapon preset "${spec.preset}". Valid presets: ${Object.keys(WEAPON_PRESETS).join(', ')}`,
    )
  }

  const offset = spec.offset ?? [0, 0, 0]
  const rotDeg = spec.rotDeg ?? [0, 0, 0]
  const scale = spec.scale ?? 1
  const curlFist = preset.kind === 'hand' && Boolean(spec.curlFist)

  removeExistingNodeByName(baseDoc, preset.nodeName)
  for (const legacyName of preset.legacyNodeNames ?? []) {
    removeExistingNodeByName(baseDoc, legacyName)
  }

  const derived =
    preset.kind === 'hand'
      ? deriveHandGrip(baseDoc, preset, curlFist)
      : deriveBoneMount(baseDoc, preset)

  const mountPoint = [
    derived.mountPoint[0] + offset[0],
    derived.mountPoint[1] + offset[1],
    derived.mountPoint[2] + offset[2],
  ]

  const weaponDoc = await io.read(spec.glbPath)
  if (spec.normalize) {
    normalizeWeaponDocument(weaponDoc, spec.normalize)
  }
  if (weaponDoc.getRoot().listTextures().length > 0) {
    await weaponDoc.transform(
      textureCompress({
        encoder: sharp,
        targetFormat: 'webp',
        quality: 85,
        resize: [1024, 1024],
      }),
    )
  }

  const weaponScene = weaponDoc.getRoot().getDefaultScene() || weaponDoc.getRoot().listScenes()[0]
  const weaponRootNodes = weaponScene?.listChildren() ?? []
  if (weaponRootNodes.length === 0) {
    throw new Error(`Weapon GLB ${spec.glbPath} has no root nodes.`)
  }

  const tempTag = `__AttachTmp_${preset.nodeName}__`
  let weaponWrapperNode
  if (weaponRootNodes.length === 1) {
    weaponWrapperNode = weaponRootNodes[0]
    weaponWrapperNode.setName(tempTag)
  } else {
    weaponWrapperNode = weaponDoc.createNode(tempTag)
    for (const child of weaponRootNodes) {
      weaponWrapperNode.addChild(child)
    }
    weaponScene.addChild(weaponWrapperNode)
  }

  const baseDefaultScene = baseDoc.getRoot().getDefaultScene() || baseDoc.getRoot().listScenes()[0]
  const scenesBefore = new Set(baseDoc.getRoot().listScenes())

  mergeDocuments(baseDoc, weaponDoc)
  if (baseDefaultScene) {
    baseDoc.getRoot().setDefaultScene(baseDefaultScene)
  }

  const mergedNode = baseDoc
    .getRoot()
    .listNodes()
    .find((n) => n.getName() === tempTag)
  if (!mergedNode) {
    throw new Error(`Failed to merge weapon node ${tempTag} from ${spec.glbPath}`)
  }

  const mBone = derived.boneNode.getWorldMatrix()
  const mWeaponWorld = buildWeaponWorldMatrix(
    mountPoint,
    preset.shaftDir,
    preset.edgeDir,
    rotDeg,
    scale,
  )
  const mLocal = mat4Multiply(mat4Invert(mBone), mWeaponWorld)
  const trs = mat4DecomposeTRS(mLocal)

  mergedNode.setName(preset.nodeName)
  mergedNode.setTranslation(trs.translation)
  mergedNode.setRotation(trs.rotation)
  mergedNode.setScale(trs.scale)
  derived.boneNode.addChild(mergedNode)

  for (const scene of baseDoc.getRoot().listScenes()) {
    if (!scenesBefore.has(scene)) {
      scene.dispose()
    }
  }

  return {
    nodeName: preset.nodeName,
    bone: preset.bone,
    preset: spec.preset,
    curlFist,
    curledSummary: derived.curledSummary,
    mountPoint: mountPoint.map((v) => Number(v.toFixed(4))),
    offset,
    rotDeg,
    scale,
  }
}

export function applyLocalTrsToNode(doc, payload) {
  if (!payload || typeof payload.nodeName !== 'string' || payload.nodeName.trim() === '') {
    throw new Error('apply-trs-json payload is missing a valid "nodeName" string.')
  }
  const localTRS = payload.localTRS
  if (!localTRS || typeof localTRS !== 'object') {
    throw new Error(`apply-trs-json payload for "${payload.nodeName}" is missing "localTRS".`)
  }
  const isFiniteVec = (arr, len) =>
    Array.isArray(arr) &&
    arr.length === len &&
    arr.every((v) => typeof v === 'number' && Number.isFinite(v))

  if (!isFiniteVec(localTRS.translation, 3)) {
    throw new Error(`Invalid localTRS.translation for "${payload.nodeName}": expected [x, y, z].`)
  }
  if (!isFiniteVec(localTRS.rotation, 4)) {
    throw new Error(`Invalid localTRS.rotation for "${payload.nodeName}": expected [x, y, z, w].`)
  }
  if (!isFiniteVec(localTRS.scale, 3) || localTRS.scale.some((v) => v <= 0)) {
    throw new Error(
      `Invalid localTRS.scale for "${payload.nodeName}": expected positive [sx, sy, sz].`,
    )
  }

  const node = doc
    .getRoot()
    .listNodes()
    .find((n) => n.getName() === payload.nodeName)
  if (!node) {
    throw new Error(`Node "${payload.nodeName}" was not found in target GLB.`)
  }

  const [qx, qy, qz, qw] = localTRS.rotation
  const qLen = Math.hypot(qx, qy, qz, qw) || 1
  const unitQuat = [qx / qLen, qy / qLen, qz / qLen, qw / qLen]
  const translation = [...localTRS.translation]
  const scale = [...localTRS.scale]

  node.setTranslation(translation)
  node.setRotation(unitQuat)
  node.setScale(scale)

  return {
    nodeName: payload.nodeName,
    translation,
    rotation: unitQuat,
    scale,
  }
}

export async function finalizeMergedGlbDoc(doc) {
  await doc.transform(dedup(), prune({ keepLeaves: false, keepAttributes: false }))

  const buffers = doc.getRoot().listBuffers()
  if (buffers.length > 1) {
    const primaryBuf = buffers[0]
    for (const acc of doc.getRoot().listAccessors()) {
      acc.setBuffer(primaryBuf)
    }
    for (let i = 1; i < buffers.length; i++) {
      buffers[i].dispose()
    }
  }
}

export function parseVec3Flag(raw, fallback) {
  if (!raw) return fallback
  const parts = raw.split(',').map((s) => Number.parseFloat(s.trim()))
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) {
    throw new Error(`Expected "x,y,z" vector, got "${raw}"`)
  }
  return parts
}

export function parseAttachmentSpecsFromFlags(flags) {
  const specs = []
  const parseNorm = (prefix) => {
    const mode = flags.get(`${prefix}-normalize`)
    if (!mode) return null
    const rawH = flags.get(`${prefix}-height`)
    const rawG = flags.get(`${prefix}-grip-frac`)
    return {
      mode,
      height: rawH ? Number.parseFloat(rawH) : undefined,
      gripFrac: rawG ? Number.parseFloat(rawG) : undefined,
    }
  }

  const rightGlb = flags.get('right-hand-glb')
  if (rightGlb) {
    specs.push({
      slot: 'right',
      glbPath: rightGlb,
      preset: flags.get('right-hand-preset') ?? 'melee-1h-right',
      offset: parseVec3Flag(flags.get('right-hand-offset'), [0, 0, 0]),
      rotDeg: parseVec3Flag(flags.get('right-hand-rot'), [0, 0, 0]),
      scale: flags.get('right-hand-scale') ? Number.parseFloat(flags.get('right-hand-scale')) : 1,
      curlFist: flags.get('curl-right-fist') === 'true',
      normalize: parseNorm('right-hand'),
    })
  }

  const leftGlb = flags.get('left-hand-glb')
  if (leftGlb) {
    specs.push({
      slot: 'left',
      glbPath: leftGlb,
      preset: flags.get('left-hand-preset') ?? 'shield-left',
      offset: parseVec3Flag(flags.get('left-hand-offset'), [0, 0, 0]),
      rotDeg: parseVec3Flag(flags.get('left-hand-rot'), [0, 0, 0]),
      scale: flags.get('left-hand-scale') ? Number.parseFloat(flags.get('left-hand-scale')) : 1,
      curlFist: flags.get('curl-left-fist') === 'true',
      normalize: parseNorm('left-hand'),
    })
  }

  const headGlb = flags.get('head-glb')
  if (headGlb) {
    specs.push({
      slot: 'head',
      glbPath: headGlb,
      preset: flags.get('head-preset') ?? 'head-plume',
      offset: parseVec3Flag(flags.get('head-offset'), [0, 0, 0]),
      rotDeg: parseVec3Flag(flags.get('head-rot'), [0, 0, 0]),
      scale: flags.get('head-scale') ? Number.parseFloat(flags.get('head-scale')) : 1,
      curlFist: false,
      normalize: parseNorm('head'),
    })
  }

  const backGlb = flags.get('back-glb')
  if (backGlb) {
    specs.push({
      slot: 'back',
      glbPath: backGlb,
      preset: flags.get('back-preset') ?? 'back-prop',
      offset: parseVec3Flag(flags.get('back-offset'), [0, 0, 0]),
      rotDeg: parseVec3Flag(flags.get('back-rot'), [0, 0, 0]),
      scale: flags.get('back-scale') ? Number.parseFloat(flags.get('back-scale')) : 1,
      curlFist: false,
      normalize: parseNorm('back'),
    })
  }

  for (const s of specs) {
    if (!Number.isFinite(s.scale) || s.scale <= 0) {
      throw new Error(`Invalid scale value for ${s.slot}: ${s.scale}`)
    }
  }
  return specs
}
