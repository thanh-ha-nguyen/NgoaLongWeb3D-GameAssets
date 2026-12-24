import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Document, NodeIO } from '@gltf-transform/core'
import { ALL_EXTENSIONS } from '@gltf-transform/extensions'
import { dedup, prune, simplify, textureCompress, weld } from '@gltf-transform/functions'
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer'
import sharp from 'sharp'
import { inspectGlbFile, rebuildManifest, TROOP_TYPE_LABELS } from './build-manifest.mjs'
import {
  attachWeaponToDocument,
  curlHandFistOnly,
  finalizeMergedGlbDoc,
  parseAttachmentSpecsFromFlags,
} from './weapon-attachment.mjs'

const SCRIPTS_DIR = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(SCRIPTS_DIR, '..')

const CLIP_FILES = [
  { name: 'Idle_1', relPath: 'anims/idle-1.glb' },
  { name: 'Idle_2', relPath: 'anims/idle-2.glb' },
  { name: 'Idle_3', relPath: 'anims/idle-3.glb' },
  { name: 'Move_1', relPath: 'meshy-rigged-walk.glb' },
  { name: 'Move_2', relPath: 'meshy-rigged-run.glb' },
  { name: 'Attack_1', relPath: 'anims/attack-1.glb' },
  { name: 'Attack_2', relPath: 'anims/attack-2.glb' },
  { name: 'Attack_3', relPath: 'anims/attack-3.glb' },
  { name: 'Skill_1', relPath: 'anims/skill-1.glb' },
  { name: 'Skill_2', relPath: 'anims/skill-2.glb' },
  { name: 'Skill_3', relPath: 'anims/skill-3.glb' },
  { name: 'Hit_1', relPath: 'anims/damage-1.glb' },
  { name: 'Hit_2', relPath: 'anims/damage-2.glb' },
  { name: 'Hit_3', relPath: 'anims/damage-3.glb' },
  { name: 'Death_1', relPath: 'anims/death-1.glb' },
  { name: 'Death_2', relPath: 'anims/death-2.glb' },
  { name: 'Death_3', relPath: 'anims/death-3.glb' },
]

const KEEP_LOD_ATTRIBUTES = ['POSITION', 'NORMAL', 'TEXCOORD_0', 'JOINTS_0', 'WEIGHTS_0']

function parseCliFlags(argv) {
  const flags = new Map()
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i]
    if (!token.startsWith('--')) continue
    const key = token.slice(2)
    const next = argv[i + 1]
    if (next !== undefined && !next.startsWith('--')) {
      flags.set(key, next)
      i++
    } else {
      flags.set(key, 'true')
    }
  }
  return flags
}

function cloneTypedArray(arr) {
  return arr ? arr.slice() : null
}

function copyAccessorToDoc(dstDoc, dstBuffer, srcAccessor) {
  const arr = cloneTypedArray(srcAccessor.getArray())
  const dst = dstDoc
    .createAccessor(srcAccessor.getName())
    .setType(srcAccessor.getType())
    .setNormalized(srcAccessor.getNormalized())
    .setBuffer(dstBuffer)
  if (arr) dst.setArray(arr)
  return dst
}

function countDocTriangles(doc) {
  let tris = 0
  for (const mesh of doc.getRoot().listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      const idx = prim.getIndices()
      const pos = prim.getAttribute('POSITION')
      if (idx) {
        tris += Math.round(idx.getCount() / 3)
      } else if (pos) {
        tris += Math.round(pos.getCount() / 3)
      }
    }
  }
  return tris
}

function buildTempGeometryDoc(srcMesh) {
  const tmpDoc = new Document()
  const tmpBuffer = tmpDoc.createBuffer()
  const tmpMesh = tmpDoc.createMesh(srcMesh.getName())
  const primMaterials = []

  for (const srcPrim of srcMesh.listPrimitives()) {
    primMaterials.push(srcPrim.getMaterial())
    const dstPrim = tmpDoc.createPrimitive().setMode(srcPrim.getMode())
    const srcIdx = srcPrim.getIndices()
    if (srcIdx) {
      dstPrim.setIndices(copyAccessorToDoc(tmpDoc, tmpBuffer, srcIdx))
    }
    for (const attrName of KEEP_LOD_ATTRIBUTES) {
      const srcAttr = srcPrim.getAttribute(attrName)
      if (srcAttr) {
        dstPrim.setAttribute(attrName, copyAccessorToDoc(tmpDoc, tmpBuffer, srcAttr))
      }
    }
    tmpMesh.addPrimitive(dstPrim)
  }

  const scene = tmpDoc.createScene('TempScene')
  scene.addChild(tmpDoc.createNode('TempMeshNode').setMesh(tmpMesh))
  tmpDoc.getRoot().setDefaultScene(scene)
  return { tmpDoc, tmpMesh, primMaterials }
}

async function createSimplifiedLodNode(
  baseDoc,
  baseBuffer,
  baseMesh,
  baseMeshNode,
  baseSkin,
  lodName,
  targetRatio,
  maxTris,
) {
  let attemptRatio = targetRatio
  let attemptError = 0.05
  let bestDoc = null
  let bestTris = Infinity

  for (let attempt = 0; attempt < 3; attempt++) {
    const { tmpDoc, primMaterials } = buildTempGeometryDoc(baseMesh)
    await tmpDoc.transform(
      weld(),
      simplify({
        simplifier: MeshoptSimplifier,
        ratio: attemptRatio,
        error: attemptError,
      }),
    )
    const tris = countDocTriangles(tmpDoc)
    bestDoc = { tmpDoc, primMaterials }
    bestTris = tris
    if (tris <= maxTris) break
    attemptRatio *= 0.82
    attemptError = Math.min(0.4, attemptError * 3.0)
  }

  const { tmpDoc, primMaterials } = bestDoc
  const simplifiedMesh = tmpDoc.getRoot().listMeshes()[0]
  const outMesh = baseDoc.createMesh(`${lodName}_Mesh`)

  const simplifiedPrims = simplifiedMesh.listPrimitives()
  for (let i = 0; i < simplifiedPrims.length; i++) {
    const srcPrim = simplifiedPrims[i]
    const outPrim = baseDoc.createPrimitive().setMode(srcPrim.getMode())
    if (primMaterials[i]) {
      outPrim.setMaterial(primMaterials[i])
    }
    const srcIdx = srcPrim.getIndices()
    if (srcIdx) {
      outPrim.setIndices(copyAccessorToDoc(baseDoc, baseBuffer, srcIdx))
    }
    for (const attrName of KEEP_LOD_ATTRIBUTES) {
      const srcAttr = srcPrim.getAttribute(attrName)
      if (srcAttr) {
        outPrim.setAttribute(attrName, copyAccessorToDoc(baseDoc, baseBuffer, srcAttr))
      }
    }
    if (baseSkin && (!outPrim.getAttribute('JOINTS_0') || !outPrim.getAttribute('WEIGHTS_0'))) {
      throw new Error(
        `${lodName} lost skinning attributes (JOINTS_0 / WEIGHTS_0) during simplify().`,
      )
    }
    outMesh.addPrimitive(outPrim)
  }

  const lodNode = baseDoc
    .createNode(lodName)
    .setMesh(outMesh)
    .setTranslation(baseMeshNode.getTranslation())
    .setRotation(baseMeshNode.getRotation())
    .setScale(baseMeshNode.getScale())
  if (baseSkin) {
    lodNode.setSkin(baseSkin)
  }

  const parent = baseMeshNode.getParentNode()
  if (parent) {
    parent.addChild(lodNode)
  } else {
    const scene = baseDoc.getRoot().getDefaultScene() ?? baseDoc.getRoot().listScenes()[0]
    if (!scene) throw new Error('Base GLB has no scene to attach LOD node.')
    scene.addChild(lodNode)
  }

  console.log(`Created ${lodName}: ${bestTris} tris`)
  return lodNode
}

function mergeClipIntoDoc(baseDoc, baseBuffer, baseNodeByName, animDoc, clipName) {
  const srcAnim = animDoc.getRoot().listAnimations()[0]
  if (!srcAnim) {
    throw new Error(`No animation found for ${clipName}`)
  }

  const dstAnim = baseDoc.createAnimation(clipName)
  const accessorCache = new Map()
  const samplerCache = new Map()

  const getClonedAccessor = (srcAcc) => {
    const existing = accessorCache.get(srcAcc)
    if (existing) return existing
    const cloned = copyAccessorToDoc(baseDoc, baseBuffer, srcAcc)
    accessorCache.set(srcAcc, cloned)
    return cloned
  }

  for (const srcChannel of srcAnim.listChannels()) {
    const srcTarget = srcChannel.getTargetNode()
    const targetName = srcTarget?.getName()
    if (!targetName) continue
    const dstTarget = baseNodeByName.get(targetName)
    if (!dstTarget) continue

    const srcSampler = srcChannel.getSampler()
    const srcInput = srcSampler?.getInput()
    const srcOutput = srcSampler?.getOutput()
    if (!srcSampler || !srcInput || !srcOutput) continue

    let dstSampler = samplerCache.get(srcSampler)
    if (!dstSampler) {
      dstSampler = baseDoc
        .createAnimationSampler()
        .setInterpolation(srcSampler.getInterpolation())
        .setInput(getClonedAccessor(srcInput))
        .setOutput(getClonedAccessor(srcOutput))
      dstAnim.addSampler(dstSampler)
      samplerCache.set(srcSampler, dstSampler)
    }

    const dstChannel = baseDoc
      .createAnimationChannel()
      .setTargetNode(dstTarget)
      .setTargetPath(srcChannel.getTargetPath())
      .setSampler(dstSampler)
    dstAnim.addChannel(dstChannel)
  }

  const channelCount = dstAnim.listChannels().length
  if (channelCount === 0) {
    throw new Error(`Merged animation ${clipName} matched 0 skeleton nodes in base GLB.`)
  }
  console.log(`Merged clip ${clipName}: ${channelCount} channels`)
}

async function main() {
  const flags = parseCliFlags(process.argv.slice(2))
  const slug = flags.get('slug')
  const inputDir = flags.get('input-dir')
  const refPng = flags.get('ref-png')
  const nameVi = flags.get('name-vi')
  const nameEn = flags.get('name-en')
  const credits = Number.parseInt(flags.get('credits') ?? '81', 10)
  const outRoot = flags.get('out-root') ? path.resolve(flags.get('out-root')) : REPO_ROOT
  const skipManifest = flags.get('skip-manifest') === 'true' || outRoot !== REPO_ROOT

  if (!slug || !/^\d{8}$/.test(slug)) {
    console.error(
      'Usage: pnpm pack:model -- --slug <8-digit-code> --input-dir <dir> --name-vi <vi> --name-en <en> [--ref-png <path>] [--title-vi <vi>] [--title-en <en>] [--credits <n>]',
    )
    process.exit(1)
  }
  if (!inputDir || !existsSync(inputDir)) {
    console.error(`Missing or unreadable --input-dir: ${inputDir}`)
    process.exit(1)
  }
  if (!nameVi || !nameEn) {
    console.error('Both --name-vi and --name-en are required.')
    process.exit(1)
  }

  const troopType = slug.slice(0, 2)
  const troopLevel = Number.parseInt(slug.slice(2, 4), 10)
  const typeLabels = TROOP_TYPE_LABELS[troopType] ?? {
    vi: `Binh Chủng ${troopType}`,
    en: `Troop ${troopType}`,
  }
  const titleVi = flags.get('title-vi') ?? `${typeLabels.vi} · Cấp ${troopLevel}`
  const titleEn = flags.get('title-en') ?? `${typeLabels.en} · Lv. ${troopLevel}`

  const resolvedInput = path.resolve(inputDir)
  const baseGlb = path.join(resolvedInput, 'meshy-rigged.glb')
  if (!existsSync(baseGlb)) {
    console.error(`Missing base rigged GLB: ${baseGlb}`)
    process.exit(1)
  }

  const clipInputs = CLIP_FILES.map((clip) => {
    const fullPath = path.join(resolvedInput, clip.relPath)
    if (!existsSync(fullPath)) {
      throw new Error(`Missing animation GLB for ${clip.name}: ${fullPath}`)
    }
    return { name: clip.name, fullPath }
  })

  const attachmentSpecs = parseAttachmentSpecsFromFlags(flags)
  for (const s of attachmentSpecs) {
    const resolved = path.resolve(s.glbPath)
    if (!existsSync(resolved)) {
      throw new Error(`Missing ${s.slot} attachment GLB: ${resolved}`)
    }
    s.glbPath = resolved
  }

  await MeshoptDecoder.ready
  await MeshoptEncoder.ready
  await MeshoptSimplifier.ready
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
    'meshopt.decoder': MeshoptDecoder,
    'meshopt.encoder': MeshoptEncoder,
  })

  console.log(
    `Packing ${slug} (${nameVi} / ${nameEn}) with pure-Node gltf-transform + meshoptimizer...`,
  )
  const baseDoc = await io.read(baseGlb)

  const allNodes = baseDoc.getRoot().listNodes()
  const baseMeshNode =
    allNodes.find((n) => n.getMesh() && n.getSkin()) ?? allNodes.find((n) => n.getMesh())
  if (!baseMeshNode || !baseMeshNode.getMesh()) {
    throw new Error(`No mesh node found in ${baseGlb}`)
  }

  // Remove unskinned helper nodes (e.g. Icosphere) from Meshy rigged export
  for (const node of allNodes) {
    if (node !== baseMeshNode && node.getMesh() && !node.getSkin()) {
      node.dispose()
    }
  }

  const baseMesh = baseMeshNode.getMesh()
  const baseSkin = baseMeshNode.getSkin()
  baseMeshNode.setName('LOD0_High')
  baseMesh.setName('LOD0_High_Mesh')

  for (const prim of baseMesh.listPrimitives()) {
    prim.setAttribute('TANGENT', null)
  }

  for (const oldAnim of baseDoc.getRoot().listAnimations()) {
    oldAnim.dispose()
  }

  const primaryBuffer = baseDoc.getRoot().listBuffers()[0] ?? baseDoc.createBuffer()
  const baseNodeByName = new Map(
    baseDoc
      .getRoot()
      .listNodes()
      .filter((n) => Boolean(n.getName()))
      .map((n) => [n.getName(), n]),
  )

  for (const { name, fullPath } of clipInputs) {
    const animDoc = await io.read(fullPath)
    mergeClipIntoDoc(baseDoc, primaryBuffer, baseNodeByName, animDoc, name)
  }

  await createSimplifiedLodNode(
    baseDoc,
    primaryBuffer,
    baseMesh,
    baseMeshNode,
    baseSkin,
    'LOD1_Medium',
    0.45,
    10500,
  )
  await createSimplifiedLodNode(
    baseDoc,
    primaryBuffer,
    baseMesh,
    baseMeshNode,
    baseSkin,
    'LOD2_Low',
    0.18,
    4200,
  )

  await baseDoc.transform(
    textureCompress({ encoder: sharp, targetFormat: 'webp', quality: 85 }),
    dedup(),
    prune(),
  )

  const attachmentRecords = []
  for (const spec of attachmentSpecs) {
    const rec = await attachWeaponToDocument(baseDoc, io, spec)
    attachmentRecords.push(rec)
    console.log(
      `Attached ${rec.nodeName} -> ${rec.bone} (${rec.preset}) at mount=${JSON.stringify(rec.mountPoint)}`,
    )
  }
  if (flags.get('curl-right-fist') === 'true' && !flags.get('right-hand-glb')) {
    const res = curlHandFistOnly(baseDoc, 'right')
    console.log(`Curled standalone right fist: [${res.curledSummary}]`)
  }
  if (flags.get('curl-left-fist') === 'true' && !flags.get('left-hand-glb')) {
    const res = curlHandFistOnly(baseDoc, 'left')
    console.log(`Curled standalone left fist: [${res.curledSummary}]`)
  }
  if (attachmentRecords.length > 0) {
    await finalizeMergedGlbDoc(baseDoc)
  }

  const modelDir = path.join(outRoot, 'models', 'characters', slug)
  mkdirSync(modelDir, { recursive: true })
  const outGlb = path.join(modelDir, `${slug}.glb`)
  await io.write(outGlb, baseDoc)

  if (refPng) {
    const resolvedRef = path.resolve(refPng)
    if (!existsSync(resolvedRef)) {
      throw new Error(`Missing --ref-png: ${resolvedRef}`)
    }
    copyFileSync(resolvedRef, path.join(modelDir, 'reference.png'))
  }

  const inspected = inspectGlbFile(outGlb)
  const metaPath = path.join(modelDir, 'meta.json')
  const prevMeta = existsSync(metaPath) ? JSON.parse(readFileSync(metaPath, 'utf8')) : {}
  const glbDriveId =
    flags.get('glb-drive-id')?.trim() ||
    (typeof prevMeta.glbDriveId === 'string' ? prevMeta.glbDriveId.trim() : '')
  const metaJson = {
    id: slug,
    troopType,
    troopLevel,
    nameVi,
    nameEn,
    titleVi,
    titleEn,
    credits: Number.isFinite(credits) ? credits : 81,
    ...(glbDriveId ? { glbDriveId } : {}),
    fileSizeBytes: inspected.fileSizeBytes,
    boneCount: inspected.jointCount,
    lods: inspected.lods,
    clips: inspected.clips,
    ...(attachmentRecords.length > 0
      ? {
          attachments: attachmentRecords.map((rec) => ({
            nodeName: rec.nodeName,
            bone: rec.bone,
            preset: rec.preset,
            curlFist: rec.curlFist,
            offset: rec.offset,
            rotDeg: rec.rotDeg,
            scale: rec.scale,
          })),
        }
      : {}),
    ...(Array.isArray(prevMeta.dynamicParts) && prevMeta.dynamicParts.length > 0
      ? { dynamicParts: prevMeta.dynamicParts }
      : {}),
    ...(Array.isArray(prevMeta.vfx) && prevMeta.vfx.length > 0 ? { vfx: prevMeta.vfx } : {}),
  }
  writeFileSync(metaPath, `${JSON.stringify(metaJson, null, 2)}\n`, 'utf8')

  if (!skipManifest) {
    const entries = rebuildManifest({ checkOnly: false })
    console.log(
      `Packed ${slug}: ${(inspected.fileSizeBytes / (1024 * 1024)).toFixed(2)} MB, ${inspected.jointCount} bones, LODs ${inspected.lods.high.triangles}/${inspected.lods.medium.triangles}/${inspected.lods.low.triangles} tris, ${inspected.clips.length} clips. Total character manifest models: ${entries.characters.length}.`,
    )
  } else {
    console.log(
      `Packed ${slug} (isolated): ${(inspected.fileSizeBytes / (1024 * 1024)).toFixed(2)} MB, ${inspected.jointCount} bones, LODs ${inspected.lods.high.triangles}/${inspected.lods.medium.triangles}/${inspected.lods.low.triangles} tris, ${inspected.clips.length} clips.`,
    )
  }
}

main().catch((err) => {
  console.error('Failed to pack model:', err)
  process.exit(1)
})
