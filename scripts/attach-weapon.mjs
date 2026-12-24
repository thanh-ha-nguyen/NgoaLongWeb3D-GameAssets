import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { NodeIO } from '@gltf-transform/core'
import { ALL_EXTENSIONS } from '@gltf-transform/extensions'
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer'
import { inspectGlbFile, rebuildManifest } from './build-manifest.mjs'
import {
  applyHandCurlToDocument,
  applyLocalTrsToNode,
  attachWeaponToDocument,
  curlHandFistOnly,
  finalizeMergedGlbDoc,
  parseAttachmentSpecsFromFlags,
  WEAPON_PRESETS,
} from './weapon-attachment.mjs'

const SCRIPTS_DIR = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(SCRIPTS_DIR, '..')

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

function printUsage() {
  console.error(
    [
      'Usage: pnpm attach:weapon -- (--slug <8-digit> | --glb <path>) [options]',
      'Options:',
      '  --right-hand-glb <path>         Weapon GLB for right hand',
      `  --right-hand-preset <name>      ${Object.keys(WEAPON_PRESETS).join(' | ')} (default: melee-1h-right)`,
      '  --right-hand-normalize <mode>   Pure-Node normalization: vertical | shield | t-mace | plume',
      '  --right-hand-height <m>         Target normalized height in meters',
      '  --right-hand-grip-frac <0..1>   Grip Y fraction along vertical shaft (default: 0.2)',
      '  --right-hand-offset <x,y,z>     World-space offset override (meters)',
      '  --right-hand-rot <rx,ry,rz>     Local Euler XYZ rotation adjustment (degrees)',
      '  --right-hand-scale <n>          Uniform scale override (default: 1)',
      '  --curl-right-fist               Curl right open-palm fingers into fist across all 3 LODs',
      '  --left-hand-glb <path>          Weapon/shield GLB for left hand/forearm',
      '  --left-hand-preset <name>       Preset name (default: shield-left)',
      '  --left-hand-normalize <mode>    Pure-Node normalization: vertical | shield | t-mace',
      '  --left-hand-height <m>          Target normalized height in meters',
      '  --head-glb <path>               Detached head prop GLB (e.g. Dynamic_HelmetPlume)',
      '  --head-preset <name>            Preset name (default: head-plume)',
      '  --head-normalize <mode>         Pure-Node normalization: plume | vertical | shield | t-mace',
      '  --head-height <m>               Target normalized height in meters (default: 0.90)',
      '  --head-grip-frac <0..1>         Crown anchor fraction from top (default: 0.14)',
      '  --back-glb <path>               Detached back/spine prop GLB (e.g. Dynamic_BackProp)',
      '  --back-preset <name>            Preset name (default: back-prop)',
      '  --back-normalize <mode>         Pure-Node normalization: vertical | shield | t-mace | plume',
      '  --back-height <m>               Target normalized height in meters',
      '  --left-hand-grip-frac <0..1>    Grip Y fraction along vertical shaft',
      '  --left-hand-offset <x,y,z>      World-space offset override (meters)',
      '  --left-hand-rot <rx,ry,rz>      Local Euler XYZ rotation adjustment (degrees)',
      '  --left-hand-scale <n>           Uniform scale override (default: 1)',
      '  --curl-left-fist                Curl left open-palm fingers into fist across all 3 LODs',
      '  --right-hand-curl <0..1.5>      Set right hand finger grip curl (0=open, 1=fist, 1.5=tight)',
      '  --left-hand-curl <0..1.5>       Set left hand finger grip curl (0=open, 1=fist, 1.5=tight)',
      '  --apply-trs-json <json|path>    Apply exported Prop Tuner localTRS / handCurl JSON',
      '  --credits-add <n>               Book-keeping only: increment meta.json credits by n (does not spend Meshy credits)',
      '  --skip-manifest                 Skip rebuilding models/manifest.json',
    ].join('\n'),
  )
}

async function main() {
  const flags = parseCliFlags(process.argv.slice(2))
  const applyTrsRaw = flags.get('apply-trs-json')
  let applyTrsPayload = null
  if (applyTrsRaw) {
    const resolvedTrsPath = path.resolve(applyTrsRaw)
    const rawJsonText = existsSync(resolvedTrsPath)
      ? readFileSync(resolvedTrsPath, 'utf8')
      : applyTrsRaw
    applyTrsPayload = JSON.parse(rawJsonText)
  }

  const slug =
    flags.get('slug') ??
    (typeof applyTrsPayload?.modelId === 'string' && /^\d{8}$/.test(applyTrsPayload.modelId)
      ? applyTrsPayload.modelId
      : undefined)
  const rawGlbFlag = flags.get('glb')
  const skipManifest = flags.get('skip-manifest') === 'true'
  const creditsAdd = flags.has('credits-add') ? Number.parseInt(flags.get('credits-add'), 10) : 0
  const leftCurlVal = flags.has('left-hand-curl')
    ? Number.parseFloat(flags.get('left-hand-curl'))
    : applyTrsPayload?.handCurl?.left
  const rightCurlVal = flags.has('right-hand-curl')
    ? Number.parseFloat(flags.get('right-hand-curl'))
    : applyTrsPayload?.handCurl?.right
  const hasLeftCurl = typeof leftCurlVal === 'number' && Number.isFinite(leftCurlVal)
  const hasRightCurl = typeof rightCurlVal === 'number' && Number.isFinite(rightCurlVal)
  const trsItems = Array.isArray(applyTrsPayload?.props)
    ? applyTrsPayload.props.filter((item) => item?.nodeName && item?.localTRS)
    : applyTrsPayload?.nodeName && applyTrsPayload?.localTRS
      ? [applyTrsPayload]
      : []
  const hasApplyTrs = trsItems.length > 0

  if (!slug && !rawGlbFlag) {
    printUsage()
    process.exit(1)
  }
  if (slug && !/^\d{8}$/.test(slug)) {
    console.error(`Invalid --slug "${slug}". Expected 8 digits (<TT><LL><NNNN>).`)
    process.exit(1)
  }

  const targetGlb = rawGlbFlag
    ? path.resolve(rawGlbFlag)
    : path.join(REPO_ROOT, 'models', 'characters', slug, `${slug}.glb`)
  if (!existsSync(targetGlb)) {
    console.error(`Missing target GLB: ${targetGlb}`)
    process.exit(1)
  }

  const specs = parseAttachmentSpecsFromFlags(flags)
  const standaloneCurlRight =
    flags.get('curl-right-fist') === 'true' && !flags.get('right-hand-glb')
  const standaloneCurlLeft = flags.get('curl-left-fist') === 'true' && !flags.get('left-hand-glb')

  if (
    specs.length === 0 &&
    !standaloneCurlRight &&
    !standaloneCurlLeft &&
    !hasApplyTrs &&
    !hasLeftCurl &&
    !hasRightCurl
  ) {
    console.error(
      'Provide --right-hand-glb, --left-hand-glb, --head-glb, --back-glb, --apply-trs-json, --*-hand-curl, or --curl-*-fist.',
    )
    printUsage()
    process.exit(1)
  }
  for (const s of specs) {
    const resolved = path.resolve(s.glbPath)
    if (!existsSync(resolved)) {
      console.error(`Missing ${s.slot} attachment GLB: ${resolved}`)
      process.exit(1)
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

  const doc = await io.read(targetGlb)
  const attachmentRecords = []

  for (const spec of specs) {
    const record = await attachWeaponToDocument(doc, io, spec)
    attachmentRecords.push(record)
    console.log(
      `Attached ${record.nodeName} -> ${record.bone} (${record.preset}) at mount=${JSON.stringify(record.mountPoint)}` +
        (record.curledSummary ? ` curled=[${record.curledSummary}]` : ''),
    )
  }
  if (standaloneCurlRight) {
    const res = curlHandFistOnly(doc, 'right')
    console.log(`Curled standalone right fist: [${res.curledSummary}]`)
  }
  if (standaloneCurlLeft) {
    const res = curlHandFistOnly(doc, 'left')
    console.log(`Curled standalone left fist: [${res.curledSummary}]`)
  }

  const trsRecords = []
  if (hasApplyTrs) {
    for (const item of trsItems) {
      const trsRecord = applyLocalTrsToNode(doc, item)
      trsRecords.push(trsRecord)
      console.log(
        `Applied localTRS to ${trsRecord.nodeName}: T=${JSON.stringify(trsRecord.translation)} R=${JSON.stringify(trsRecord.rotation.map((v) => Number(v.toFixed(6))))} S=${JSON.stringify(trsRecord.scale)}`,
      )
    }
  }

  const curlRecords = []
  if (hasLeftCurl) {
    const curlRes = applyHandCurlToDocument(doc, 'left', leftCurlVal)
    curlRecords.push(curlRes)
    console.log(
      `Applied left hand curl ${Math.round(curlRes.baseCurl * 100)}% -> ${Math.round(curlRes.targetCurl * 100)}%: [${curlRes.summary}]`,
    )
  }
  if (hasRightCurl) {
    const curlRes = applyHandCurlToDocument(doc, 'right', rightCurlVal)
    curlRecords.push(curlRes)
    console.log(
      `Applied right hand curl ${Math.round(curlRes.baseCurl * 100)}% -> ${Math.round(curlRes.targetCurl * 100)}%: [${curlRes.summary}]`,
    )
  }

  if (specs.length > 0 || standaloneCurlRight || standaloneCurlLeft) {
    await finalizeMergedGlbDoc(doc)
  }
  await io.write(targetGlb, doc)

  const inspected = inspectGlbFile(targetGlb)

  if (slug) {
    const metaPath = path.join(REPO_ROOT, 'models', 'characters', slug, 'meta.json')
    if (existsSync(metaPath)) {
      const meta = JSON.parse(readFileSync(metaPath, 'utf8'))
      const existing = Array.isArray(meta.attachments) ? meta.attachments : []
      const byNodeName = new Map(existing.map((item) => [item.nodeName, item]))
      for (const rec of attachmentRecords) {
        const preset = WEAPON_PRESETS[rec.preset]
        for (const legacyName of preset?.legacyNodeNames ?? []) {
          byNodeName.delete(legacyName)
        }
        byNodeName.set(rec.nodeName, {
          nodeName: rec.nodeName,
          bone: rec.bone,
          preset: rec.preset,
          curlFist: rec.curlFist,
          offset: rec.offset,
          rotDeg: rec.rotDeg,
          scale: rec.scale,
        })
      }
      for (const trsRecord of trsRecords) {
        if (byNodeName.has(trsRecord.nodeName)) {
          const prevEntry = byNodeName.get(trsRecord.nodeName)
          byNodeName.set(trsRecord.nodeName, {
            ...prevEntry,
            scale: trsRecord.scale[0],
            localTRS: {
              translation: trsRecord.translation,
              rotation: trsRecord.rotation.map((v) => Number(v.toFixed(6))),
              scale: trsRecord.scale,
            },
          })
        }
      }
      if (curlRecords.length > 0) {
        const nextHandCurl = { ...(meta.handCurl ?? {}) }
        for (const rec of curlRecords) {
          nextHandCurl[rec.side] = rec.targetCurl
        }
        meta.handCurl = nextHandCurl
      }
      meta.attachments = Array.from(byNodeName.values())
      if (Number.isFinite(creditsAdd) && creditsAdd !== 0) {
        const baseCredits = Number.isFinite(meta.credits) ? meta.credits : 81
        meta.credits = baseCredits + creditsAdd
      }
      meta.fileSizeBytes = inspected.fileSizeBytes
      meta.boneCount = inspected.jointCount
      meta.lods = inspected.lods
      meta.clips = inspected.clips
      writeFileSync(metaPath, `${JSON.stringify(meta, null, 2)}\n`, 'utf8')
    }
  }

  if (!skipManifest) {
    const entries = rebuildManifest({ checkOnly: false })
    console.log(
      `Updated ${slug ?? path.basename(targetGlb)}: ${(inspected.fileSizeBytes / (1024 * 1024)).toFixed(2)} MB, ${inspected.jointCount} bones, LODs ${inspected.lods.high.triangles}/${inspected.lods.medium.triangles}/${inspected.lods.low.triangles} tris, ${inspected.clips.length} clips. Total character manifest models: ${entries.characters.length}.`,
    )
  } else {
    console.log(
      `Updated ${path.basename(targetGlb)} (manifest skipped): ${(inspected.fileSizeBytes / (1024 * 1024)).toFixed(2)} MB, ${inspected.jointCount} bones, LODs ${inspected.lods.high.triangles}/${inspected.lods.medium.triangles}/${inspected.lods.low.triangles} tris, ${inspected.clips.length} clips.`,
    )
  }
}

main().catch((err) => {
  console.error('Failed to attach weapon:', err)
  process.exit(1)
})
