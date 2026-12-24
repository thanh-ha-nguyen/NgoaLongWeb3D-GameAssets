import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { NodeIO } from '@gltf-transform/core'
import { ALL_EXTENSIONS } from '@gltf-transform/extensions'
import { dedup, meshopt, prune, quantize, textureCompress } from '@gltf-transform/functions'
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer'
import sharp from 'sharp'
import { inspectBuildingTierGlb, rebuildManifest } from './build-manifest.mjs'

const SCRIPTS_DIR = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(SCRIPTS_DIR, '..')
const BUILDING_SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

const TIER_CONFIGS = [
  {
    tier: 'high',
    prefix: 'LOD0',
    coreMaxTex: 2048,
    secondaryMaxTex: 1024,
    quality: 84,
    maxMb: 4.5,
  },
  {
    tier: 'medium',
    prefix: 'LOD1',
    coreMaxTex: 1024,
    secondaryMaxTex: 512,
    quality: 82,
    maxMb: 1.5,
  },
  {
    tier: 'low',
    prefix: 'LOD2',
    coreMaxTex: 512,
    secondaryMaxTex: 512,
    quality: 78,
    maxMb: 0.5,
  },
]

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

function resolveTextureMaxSize(doc, texture, tierConfig) {
  const texName = texture.getName() || ''
  if (/courtyard|snow|secondary/i.test(texName)) {
    return tierConfig.secondaryMaxTex
  }

  const refMaterials = []
  for (const mat of doc.getRoot().listMaterials()) {
    const slots = [
      mat.getBaseColorTexture(),
      mat.getMetallicRoughnessTexture(),
      mat.getNormalTexture(),
      mat.getEmissiveTexture(),
      mat.getOcclusionTexture(),
    ]
    if (slots.includes(texture)) {
      refMaterials.push(mat.getName() || '')
    }
  }

  if (
    refMaterials.length > 0 &&
    refMaterials.every((name) => /courtyard|snow|secondary/i.test(name))
  ) {
    return tierConfig.secondaryMaxTex
  }
  return tierConfig.coreMaxTex
}

async function capTextureDimensions(doc, tierConfig) {
  for (const texture of doc.getRoot().listTextures()) {
    const raw = texture.getImage()
    if (!raw || raw.byteLength === 0) continue
    const maxDim = resolveTextureMaxSize(doc, texture, tierConfig)
    const meta = await sharp(raw).metadata()
    const w = meta.width ?? 0
    const h = meta.height ?? 0
    if (w > maxDim || h > maxDim) {
      const resized = await sharp(raw)
        .resize({ width: maxDim, height: maxDim, fit: 'inside', withoutEnlargement: true })
        .png()
        .toBuffer()
      texture.setImage(resized)
      texture.setMimeType('image/png')
      console.log(
        `    [${tierConfig.tier}] Resized "${texture.getName() || 'unnamed'}" ${w}×${h} -> max ${maxDim}px`,
      )
    }
  }
}

function nodeMatchesLodPrefix(node, prefix) {
  const name = node.getName() || ''
  return name.startsWith(prefix)
}

function nodeMatchesAnyOtherLod(node, keepPrefix) {
  const name = node.getName() || ''
  return /^LOD[012]/.test(name) && !name.startsWith(keepPrefix)
}

function isolateTierInDocument(doc, keepPrefix) {
  const nodes = doc.getRoot().listNodes().slice()
  for (const node of nodes) {
    if (nodeMatchesAnyOtherLod(node, keepPrefix)) {
      // Detach and dispose entire mismatched LOD subtree.
      const stack = [node]
      const toDispose = []
      while (stack.length > 0) {
        const cur = stack.pop()
        if (!cur) continue
        toDispose.push(cur)
        for (const child of cur.listChildren()) {
          stack.push(child)
        }
      }
      for (const target of toDispose.reverse()) {
        if (!target.isDisposed()) {
          target.dispose()
        }
      }
    }
  }

  const remainingMatches = doc
    .getRoot()
    .listNodes()
    .filter((n) => nodeMatchesLodPrefix(n, keepPrefix) && n.getMesh() !== null)
  if (remainingMatches.length === 0) {
    throw new Error(`No mesh nodes found matching prefix "${keepPrefix}" after tier isolation.`)
  }
}

function parseFootprint(raw) {
  if (!raw) return [3.9, 2.8]
  const parts = raw.split(',').map((v) => Number.parseFloat(v.trim()))
  if (parts.length !== 2 || !parts.every((n) => Number.isFinite(n) && n > 0)) {
    throw new Error(`Invalid --footprint "${raw}". Expected "width,depth" (e.g. "3.9,2.8").`)
  }
  return [parts[0], parts[1]]
}

function fmtSize(bytes) {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
  return `${(bytes / 1024).toFixed(1)} KB`
}

async function main() {
  const flags = parseCliFlags(process.argv.slice(2))
  const category = (flags.get('category') ?? 'buildings').trim()
  if (category !== 'buildings' && category !== 'environment') {
    console.error(`Invalid --category "${category}". Expected "buildings" or "environment".`)
    process.exit(1)
  }
  const isEnv = category === 'environment'
  const slug = flags.get('slug')
  const inputGlb = flags.get('input-glb')
  const refPng = flags.get('ref-png')
  const nameVi = flags.get('name-vi')
  const nameEn = flags.get('name-en')
  const titleVi = flags.get('title-vi') ?? (isEnv ? 'Cảnh Quan 3D' : 'Kiến Trúc 3D')
  const titleEn = flags.get('title-en') ?? (isEnv ? '3D Environment Kit' : '3D Building')
  const buildingId = flags.get('building-id') ?? slug
  const kitId = flags.get('kit-id') ?? slug
  const footprint = parseFootprint(flags.get('footprint'))
  const credits = Number.parseInt(flags.get('credits') ?? (isEnv ? '40' : '20'), 10)
  const skipManifest = flags.get('skip-manifest') === 'true'

  if (!slug || !BUILDING_SLUG_RE.test(slug)) {
    console.error(
      'Usage: pnpm pack:building -- [--category buildings|environment] --slug <kebab-slug> --input-glb <path> --ref-png <path> --name-vi <vi> --name-en <en> [--title-vi <vi>] [--title-en <en>] [--building-id <id>] [--kit-id <id>] [--footprint 3.9,2.8] [--credits 20] [--skip-manifest]',
    )
    process.exit(1)
  }
  if (!inputGlb || !existsSync(inputGlb)) {
    console.error(`Missing or unreadable --input-glb: ${inputGlb}`)
    process.exit(1)
  }
  if (!nameVi || !nameEn) {
    console.error('Both --name-vi and --name-en are required.')
    process.exit(1)
  }

  await MeshoptDecoder.ready
  await MeshoptEncoder.ready
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
    'meshopt.decoder': MeshoptDecoder,
    'meshopt.encoder': MeshoptEncoder,
  })

  const buildingDir = path.join(REPO_ROOT, 'models', category, slug)
  mkdirSync(buildingDir, { recursive: true })

  // Remove obsolete legacy single-file combined GLB if present.
  const legacyCombinedGlb = path.join(buildingDir, `${slug}.glb`)
  if (existsSync(legacyCombinedGlb)) {
    rmSync(legacyCombinedGlb, { force: true })
    console.log(`Removed obsolete combined GLB: ${path.relative(REPO_ROOT, legacyCombinedGlb)}`)
  }

  const metaPath = path.join(buildingDir, 'meta.json')
  const prevMeta = existsSync(metaPath) ? JSON.parse(readFileSync(metaPath, 'utf8')) : {}
  const resolvedInputGlb = path.resolve(inputGlb)

  console.log(
    `Packing ${isEnv ? 'environment kit' : 'building'} ${slug} (${nameVi} / ${nameEn}) into 3 Meshopt WebP PBR GLBs...`,
  )
  const lodResults = {}
  const partSet = new Set()
  let hasSnow = false
  let hasCourtyard = false

  for (const tierConfig of TIER_CONFIGS) {
    const doc = await io.read(resolvedInputGlb)
    isolateTierInDocument(doc, tierConfig.prefix)
    await capTextureDimensions(doc, tierConfig)
    await doc.transform(
      textureCompress({ encoder: sharp, targetFormat: 'webp', quality: tierConfig.quality }),
      dedup(),
      prune(),
      quantize(),
      meshopt({ encoder: MeshoptEncoder, level: 'medium' }),
    )

    const outGlb = path.join(buildingDir, `${slug}.${tierConfig.tier}.glb`)
    await io.write(outGlb, doc)

    const inspected = inspectBuildingTierGlb(outGlb, tierConfig.tier)
    const sizeMb = inspected.fileSizeBytes / (1024 * 1024)
    if (sizeMb > tierConfig.maxMb) {
      throw new Error(
        `Packed ${slug}.${tierConfig.tier}.glb (${fmtSize(inspected.fileSizeBytes)}) exceeds budget ${tierConfig.maxMb} MB.`,
      )
    }

    const cliDriveId = flags.get(`${tierConfig.tier}-drive-id`)?.trim() || ''
    const prevDriveId =
      typeof prevMeta?.lods?.[tierConfig.tier]?.glbDriveId === 'string'
        ? prevMeta.lods[tierConfig.tier].glbDriveId.trim()
        : ''
    const glbDriveId = cliDriveId || prevDriveId

    lodResults[tierConfig.tier] = {
      ...(glbDriveId ? { glbDriveId } : {}),
      fileSizeBytes: inspected.fileSizeBytes,
      vertices: inspected.vertices,
      triangles: inspected.triangles,
    }
    if (inspected.hasSnow) hasSnow = true
    if (inspected.hasCourtyard) hasCourtyard = true
    for (const p of inspected.parts) partSet.add(p)

    console.log(
      `  [${tierConfig.tier}] ${slug}.${tierConfig.tier}.glb: ${fmtSize(inspected.fileSizeBytes)}, ${inspected.triangles.toLocaleString()} tris, ${inspected.vertices.toLocaleString()} verts`,
    )
  }

  if (!(
    lodResults.high.triangles > lodResults.medium.triangles &&
    lodResults.medium.triangles > lodResults.low.triangles &&
    lodResults.low.triangles > 0
  )) {
    throw new Error(
      `${isEnv ? 'Environment kit' : 'Building'} ${slug} LOD triangle counts must strictly decrease (high > medium > low > 0).`,
    )
  }

  if (refPng) {
    const resolvedRef = path.resolve(refPng)
    if (!existsSync(resolvedRef)) {
      throw new Error(`Missing --ref-png: ${resolvedRef}`)
    }
    copyFileSync(resolvedRef, path.join(buildingDir, 'reference.png'))
  }

  const blendDriveId =
    flags.get('blend-drive-id')?.trim() ||
    (typeof prevMeta.blendDriveId === 'string' ? prevMeta.blendDriveId.trim() : '')

  const metaJson = {
    id: slug,
    ...(isEnv ? { kitId } : { buildingId }),
    nameVi,
    nameEn,
    titleVi,
    titleEn,
    footprint,
    credits: Number.isFinite(credits) ? credits : isEnv ? 40 : 20,
    ...(blendDriveId ? { blendDriveId } : {}),
    hasSnow,
    hasCourtyard,
    parts: Array.from(partSet).sort(),
    lods: lodResults,
  }
  writeFileSync(metaPath, `${JSON.stringify(metaJson, null, 2)}\n`, 'utf8')

  if (!skipManifest) {
    const result = rebuildManifest({ checkOnly: false })
    console.log(
      `Updated manifests: ${result.buildings.length} building(s), ${result.environment.length} environment kit(s).`,
    )
  }
}

main().catch((err) => {
  console.error('Failed to pack asset:', err)
  process.exit(1)
})
