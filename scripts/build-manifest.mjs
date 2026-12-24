import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const SCRIPTS_DIR = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(SCRIPTS_DIR, '..')
const MODELS_DIR = path.join(REPO_ROOT, 'models')
const CHARACTERS_DIR = path.join(MODELS_DIR, 'characters')
const CHARACTERS_MANIFEST_PATH = path.join(CHARACTERS_DIR, 'manifest.json')
const BUILDINGS_DIR = path.join(MODELS_DIR, 'buildings')
const BUILDINGS_MANIFEST_PATH = path.join(BUILDINGS_DIR, 'manifest.json')
const ENVIRONMENT_DIR = path.join(MODELS_DIR, 'environment')
const ENVIRONMENT_MANIFEST_PATH = path.join(ENVIRONMENT_DIR, 'manifest.json')

const GLB_MAGIC = 0x46546c67
const GLB_JSON_CHUNK = 0x4e4f534a
const REQUIRED_CATEGORIES = ['Idle', 'Move', 'Attack', 'Skill', 'Hit', 'Death']
const BUILDING_SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

export const TROOP_TYPE_LABELS = {
  '01': { vi: 'Bộ Binh', en: 'Infantry' },
  '02': { vi: 'Cung Thủ', en: 'Archers' },
  '03': { vi: 'Kỵ Binh', en: 'Cavalry' },
  '04': { vi: 'Thương Binh', en: 'Spearman' },
  '05': { vi: 'Mưu Sĩ', en: 'Strategist' },
}

function parseGlbJson(glbPath) {
  const buf = readFileSync(glbPath)
  if (buf.byteLength < 20) {
    throw new Error(`${glbPath} is too small (${buf.byteLength} bytes) to be a valid GLB.`)
  }
  const magic = buf.readUInt32LE(0)
  if (magic !== GLB_MAGIC) {
    const head = buf.subarray(0, 64).toString('utf8').replace(/\s+/g, ' ').trim()
    throw new Error(
      `${glbPath} is not a binary glTF2 GLB (found "${head}"). If Git LFS is active, run "git lfs pull".`,
    )
  }
  const chunkLen = buf.readUInt32LE(12)
  const chunkType = buf.readUInt32LE(16)
  if (chunkType !== GLB_JSON_CHUNK || 20 + chunkLen > buf.byteLength) {
    throw new Error(`${glbPath} has an invalid glTF2 JSON chunk header.`)
  }
  return {
    fileSizeBytes: statSync(glbPath).size,
    gltf: JSON.parse(buf.subarray(20, 20 + chunkLen).toString('utf8')),
  }
}

function resolveLodTierFromName(name) {
  if (name === 'LOD0_High' || name.startsWith('LOD0_')) return 'high'
  if (name === 'LOD1_Medium' || name.startsWith('LOD1_')) return 'medium'
  if (name === 'LOD2_Low' || name.startsWith('LOD2_')) return 'low'
  return null
}

function countMeshPrimitivesGeometry(mesh, accessors) {
  let vertices = 0
  let triangles = 0
  for (const prim of mesh?.primitives ?? []) {
    const posAccessor = prim?.attributes?.POSITION
    const primVerts = typeof posAccessor === 'number' ? (accessors[posAccessor]?.count ?? 0) : 0
    const primTris =
      typeof prim?.indices === 'number'
        ? Math.round((accessors[prim.indices]?.count ?? 0) / 3)
        : Math.round(primVerts / 3)
    vertices += primVerts
    triangles += primTris
  }
  return { vertices, triangles }
}

function extractBuildingPartLabel(nodeName) {
  if (/Snow_?Courtyard/i.test(nodeName)) return 'SnowCourtyard'
  if (/Snow_?Core/i.test(nodeName) || /Snow/i.test(nodeName)) return 'SnowCore'
  if (/Courtyard/i.test(nodeName)) return 'Courtyard'
  if (/Core/i.test(nodeName)) return 'Core'
  return null
}

function assertStrictlyDecreasingLods(lods, label) {
  if (!lods?.high || !lods?.medium || !lods?.low) {
    throw new Error(`${label} must contain LOD0_High, LOD1_Medium, and LOD2_Low tiers.`)
  }
  if (!(
    lods.high.triangles > lods.medium.triangles &&
    lods.medium.triangles > lods.low.triangles &&
    lods.low.triangles > 0
  )) {
    throw new Error(
      `${label} LOD triangle counts must decrease strictly (high > medium > low > 0), got ${lods.high.triangles}/${lods.medium.triangles}/${lods.low.triangles}`,
    )
  }
}

export function inspectGlbFile(glbPath) {
  const { fileSizeBytes, gltf } = parseGlbJson(glbPath)
  const accessors = gltf.accessors ?? []
  const meshes = gltf.meshes ?? []
  const nodes = gltf.nodes ?? []
  const skins = gltf.skins ?? []
  const animations = gltf.animations ?? []

  if (skins.length < 1) {
    throw new Error(`${glbPath} expected at least 1 skeleton skin, found 0.`)
  }
  const jointCount = (skins[0]?.joints ?? []).length

  const lodStats = {}
  for (const node of nodes) {
    if (typeof node.mesh !== 'number') continue
    const name = node.name ?? ''
    const tier =
      name === 'LOD0_High'
        ? 'high'
        : name === 'LOD1_Medium'
          ? 'medium'
          : name === 'LOD2_Low'
            ? 'low'
            : null
    if (!tier) continue
    const mesh = meshes[node.mesh]
    const prim = mesh?.primitives?.[0]
    const posAccessor = prim?.attributes?.POSITION
    const vertices = typeof posAccessor === 'number' ? (accessors[posAccessor]?.count ?? 0) : 0
    const triangles =
      typeof prim?.indices === 'number'
        ? Math.round((accessors[prim.indices]?.count ?? 0) / 3)
        : Math.round(vertices / 3)
    lodStats[tier] = { vertices, triangles }
  }

  assertStrictlyDecreasingLods(lodStats, glbPath)

  const clips = animations.map((a) => a.name ?? '').filter(Boolean)
  for (const category of REQUIRED_CATEGORIES) {
    const matching = animations.filter(
      (a) =>
        a.name === category || (typeof a.name === 'string' && a.name.startsWith(`${category}_`)),
    )
    if (matching.length === 0) {
      throw new Error(`${glbPath} is missing animation clips for category "${category}".`)
    }
    for (const clip of matching) {
      if ((clip.channels?.length ?? 0) === 0 || (clip.samplers?.length ?? 0) === 0) {
        throw new Error(`${glbPath} animation "${clip.name}" has zero channels or samplers.`)
      }
    }
  }

  return {
    fileSizeBytes,
    jointCount,
    lods: lodStats,
    clips,
  }
}

const BUILDING_LOD_TIERS = ['high', 'medium', 'low']
const BUILDING_LOD_PREFIX_BY_TIER = {
  high: 'LOD0',
  medium: 'LOD1',
  low: 'LOD2',
}

export function inspectBuildingTierGlb(glbPath, expectedTier) {
  const { fileSizeBytes, gltf } = parseGlbJson(glbPath)
  const accessors = gltf.accessors ?? []
  const meshes = gltf.meshes ?? []
  const nodes = gltf.nodes ?? []
  const extensionsUsed = gltf.extensionsUsed ?? []

  if (!extensionsUsed.includes('EXT_meshopt_compression')) {
    throw new Error(`${glbPath} must use EXT_meshopt_compression for progressive building LODs.`)
  }
  if (!extensionsUsed.includes('EXT_texture_webp')) {
    throw new Error(`${glbPath} must use EXT_texture_webp for embedded WebP PBR textures.`)
  }
  if ((gltf.images?.length ?? 0) < 1 || (gltf.textures?.length ?? 0) < 1) {
    throw new Error(`${glbPath} must embed at least 1 PBR texture image and texture entry.`)
  }

  const parentIndex = new Map()
  nodes.forEach((node, idx) => {
    for (const childIdx of node.children ?? []) {
      parentIndex.set(childIdx, idx)
    }
  })

  let vertices = 0
  let triangles = 0
  let matchingMeshCount = 0
  const partSet = new Set()
  let hasSnow = false
  let hasCourtyard = false

  nodes.forEach((node, idx) => {
    if (typeof node.mesh !== 'number') return
    const name = node.name ?? ''
    let tier = resolveLodTierFromName(name)
    let cursor = parentIndex.get(idx)
    while (!tier && cursor !== undefined) {
      tier = resolveLodTierFromName(nodes[cursor]?.name ?? '')
      cursor = parentIndex.get(cursor)
    }
    if (tier && tier !== expectedTier) {
      throw new Error(
        `${glbPath} expected only ${BUILDING_LOD_PREFIX_BY_TIER[expectedTier]} (${expectedTier}) meshes, found "${name}" (${tier}).`,
      )
    }
    if (tier !== expectedTier) return

    matchingMeshCount += 1
    const counts = countMeshPrimitivesGeometry(meshes[node.mesh], accessors)
    vertices += counts.vertices
    triangles += counts.triangles

    if (/Snow/i.test(name)) hasSnow = true
    if (/Courtyard/i.test(name)) hasCourtyard = true
    const partLabel = extractBuildingPartLabel(name)
    if (partLabel) partSet.add(partLabel)
  })

  if (matchingMeshCount === 0 || triangles <= 0) {
    throw new Error(
      `${glbPath} contains no ${BUILDING_LOD_PREFIX_BY_TIER[expectedTier]} (${expectedTier}) mesh geometry.`,
    )
  }

  return {
    fileSizeBytes,
    vertices,
    triangles,
    hasSnow,
    hasCourtyard,
    parts: Array.from(partSet).sort(),
  }
}

function validateMetaOnly(meta, metaPath) {
  const glbDriveId = typeof meta.glbDriveId === 'string' ? meta.glbDriveId.trim() : ''
  if (!glbDriveId) {
    throw new Error(`${metaPath} is missing required "glbDriveId" (GLB is not present locally).`)
  }
  const fileSizeBytes = Number(meta.fileSizeBytes)
  if (!Number.isFinite(fileSizeBytes) || fileSizeBytes <= 0) {
    throw new Error(`${metaPath} must specify positive "fileSizeBytes".`)
  }
  const jointCount = Number(meta.boneCount)
  if (!Number.isFinite(jointCount) || jointCount < 1) {
    throw new Error(`${metaPath} must specify "boneCount" >= 1.`)
  }
  const lods = meta.lods
  assertStrictlyDecreasingLods(lods, metaPath)
  const clips = Array.isArray(meta.clips) ? meta.clips.filter(Boolean) : []
  for (const category of REQUIRED_CATEGORIES) {
    const matching = clips.filter(
      (name) => name === category || (typeof name === 'string' && name.startsWith(`${category}_`)),
    )
    if (matching.length === 0) {
      throw new Error(`${metaPath} is missing animation clips for category "${category}".`)
    }
  }
  return { fileSizeBytes, jointCount, lods, clips, glbDriveId }
}

function validateBuildingTierMetaOnly(meta, tier, metaPath) {
  const tierMeta = meta?.lods?.[tier]
  if (!tierMeta || typeof tierMeta !== 'object') {
    throw new Error(`${metaPath} is missing "lods.${tier}" metadata.`)
  }
  const glbDriveId = typeof tierMeta.glbDriveId === 'string' ? tierMeta.glbDriveId.trim() : ''
  if (!glbDriveId) {
    throw new Error(
      `${metaPath} is missing required "lods.${tier}.glbDriveId" (GLB is not present locally).`,
    )
  }
  const fileSizeBytes = Number(tierMeta.fileSizeBytes)
  if (!Number.isFinite(fileSizeBytes) || fileSizeBytes <= 0) {
    throw new Error(`${metaPath} must specify positive "lods.${tier}.fileSizeBytes".`)
  }
  const vertices = Number(tierMeta.vertices)
  const triangles = Number(tierMeta.triangles)
  if (
    !Number.isFinite(vertices) ||
    vertices <= 0 ||
    !Number.isFinite(triangles) ||
    triangles <= 0
  ) {
    throw new Error(
      `${metaPath} must specify positive "vertices" and "triangles" for lods.${tier}.`,
    )
  }
  return {
    fileSizeBytes,
    vertices,
    triangles,
    glbDriveId,
  }
}

function writeOrCheckManifest(manifestPath, entries, checkOnly, label) {
  const nextJson = `${JSON.stringify(entries, null, 2).replace(
    /"(footprint|parts)": \[\s*([^\]]+?)\s*\]/g,
    (_, key, inner) => `"${key}": [${inner.replace(/\s*,\s*/g, ', ').replace(/\s+/g, ' ')}]`,
  )}\n`
  if (checkOnly) {
    if (!existsSync(manifestPath)) {
      throw new Error(`${label} is missing. Run "pnpm build:manifest".`)
    }
    const currentJson = readFileSync(manifestPath, 'utf8')
    if (currentJson !== nextJson) {
      throw new Error(`${label} is out of date. Run "pnpm build:manifest".`)
    }
  } else {
    mkdirSync(path.dirname(manifestPath), { recursive: true })
    writeFileSync(manifestPath, nextJson, 'utf8')
  }
}

export function rebuildCharacterManifest({ checkOnly = false, requireGlbs = false } = {}) {
  if (!existsSync(CHARACTERS_DIR)) {
    throw new Error(`Missing characters directory at ${CHARACTERS_DIR}`)
  }

  const slugs = readdirSync(CHARACTERS_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()

  const entries = []
  for (const slug of slugs) {
    if (!/^\d{8}$/.test(slug)) {
      throw new Error(
        `Character model folder "${slug}" must follow the 8-digit <TT><LL><NNNN> naming format.`,
      )
    }
    const modelDir = path.join(CHARACTERS_DIR, slug)
    const glbPath = path.join(modelDir, `${slug}.glb`)
    const metaPath = path.join(modelDir, 'meta.json')

    if (!existsSync(metaPath)) {
      throw new Error(`Missing metadata file: ${path.relative(REPO_ROOT, metaPath)}`)
    }

    const meta = JSON.parse(readFileSync(metaPath, 'utf8'))
    const hasLocalGlb = existsSync(glbPath)
    if (!hasLocalGlb && requireGlbs) {
      throw new Error(
        `Missing packed GLB file: ${path.relative(REPO_ROOT, glbPath)}. Run "pnpm pull:glbs".`,
      )
    }
    const inspected = hasLocalGlb
      ? inspectGlbFile(glbPath)
      : validateMetaOnly(meta, path.relative(REPO_ROOT, metaPath))
    const glbDriveId =
      typeof meta.glbDriveId === 'string' && meta.glbDriveId.trim()
        ? meta.glbDriveId.trim()
        : undefined
    const troopType = slug.slice(0, 2)
    const troopLevel = Number.parseInt(slug.slice(2, 4), 10)
    const fallbackType = TROOP_TYPE_LABELS[troopType] ?? {
      vi: `Binh Chủng ${troopType}`,
      en: `Troop ${troopType}`,
    }

    entries.push({
      id: slug,
      glbPath: `/models/characters/${slug}/${slug}.glb`,
      relativeGlbPath: `models/characters/${slug}/${slug}.glb`,
      ...(glbDriveId ? { glbDriveId } : {}),
      troopType,
      troopLevel,
      nameVi: typeof meta.nameVi === 'string' && meta.nameVi.trim() ? meta.nameVi.trim() : slug,
      nameEn: typeof meta.nameEn === 'string' && meta.nameEn.trim() ? meta.nameEn.trim() : slug,
      titleVi:
        typeof meta.titleVi === 'string' && meta.titleVi.trim()
          ? meta.titleVi.trim()
          : `${fallbackType.vi} · Cấp ${troopLevel}`,
      titleEn:
        typeof meta.titleEn === 'string' && meta.titleEn.trim()
          ? meta.titleEn.trim()
          : `${fallbackType.en} · Lv. ${troopLevel}`,
      fileSizeBytes: inspected.fileSizeBytes,
      boneCount: inspected.jointCount,
      lods: inspected.lods,
      clips: inspected.clips,
    })
  }

  writeOrCheckManifest(
    CHARACTERS_MANIFEST_PATH,
    entries,
    checkOnly,
    'models/characters/manifest.json',
  )
  return entries
}

function rebuildTieredManifest({
  dir,
  manifestPath,
  subdir,
  labelSingular,
  idField,
  fallbackIdField,
  defaultTitleVi,
  defaultTitleEn,
  checkOnly = false,
  requireGlbs = false,
}) {
  const entries = []
  if (existsSync(dir)) {
    const slugs = readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort()

    for (const slug of slugs) {
      if (!BUILDING_SLUG_RE.test(slug)) {
        throw new Error(
          `${labelSingular} model folder "${slug}" must use kebab-case (lowercase letters, digits, hyphens).`,
        )
      }
      const modelDir = path.join(dir, slug)
      const metaPath = path.join(modelDir, 'meta.json')

      if (!existsSync(metaPath)) {
        throw new Error(`Missing metadata file: ${path.relative(REPO_ROOT, metaPath)}`)
      }

      const relMetaPath = path.relative(REPO_ROOT, metaPath)
      const meta = JSON.parse(readFileSync(metaPath, 'utf8'))
      const primaryId = typeof meta[idField] === 'string' ? meta[idField].trim() : ''
      const fallbackId =
        fallbackIdField && typeof meta[fallbackIdField] === 'string'
          ? meta[fallbackIdField].trim()
          : ''
      const assetRefId = primaryId || fallbackId
      if (!assetRefId) {
        throw new Error(`${relMetaPath} must specify non-empty "${idField}".`)
      }

      const lods = {}
      const partSet = new Set(Array.isArray(meta.parts) ? meta.parts.filter(Boolean) : [])
      let hasSnow = Boolean(meta.hasSnow)
      let hasCourtyard = Boolean(meta.hasCourtyard)

      for (const tier of BUILDING_LOD_TIERS) {
        const tierGlbPath = path.join(modelDir, `${slug}.${tier}.glb`)
        const hasLocalTierGlb = existsSync(tierGlbPath)
        if (!hasLocalTierGlb && requireGlbs) {
          throw new Error(
            `Missing packed ${labelSingular.toLowerCase()} GLB file: ${path.relative(REPO_ROOT, tierGlbPath)}. Run "pnpm pull:glbs".`,
          )
        }
        const inspected = hasLocalTierGlb
          ? inspectBuildingTierGlb(tierGlbPath, tier)
          : validateBuildingTierMetaOnly(meta, tier, relMetaPath)

        const metaDriveId =
          typeof meta?.lods?.[tier]?.glbDriveId === 'string'
            ? meta.lods[tier].glbDriveId.trim()
            : ''
        const glbDriveId = metaDriveId || inspected.glbDriveId || undefined

        lods[tier] = {
          glbPath: `/models/${subdir}/${slug}/${slug}.${tier}.glb`,
          relativeGlbPath: `models/${subdir}/${slug}/${slug}.${tier}.glb`,
          ...(glbDriveId ? { glbDriveId } : {}),
          fileSizeBytes: inspected.fileSizeBytes,
          vertices: inspected.vertices,
          triangles: inspected.triangles,
        }

        if (hasLocalTierGlb) {
          if (inspected.hasSnow) hasSnow = true
          if (inspected.hasCourtyard) hasCourtyard = true
          for (const p of inspected.parts) partSet.add(p)
        }
      }

      assertStrictlyDecreasingLods(lods, relMetaPath)

      const blendDriveId =
        typeof meta.blendDriveId === 'string' && meta.blendDriveId.trim()
          ? meta.blendDriveId.trim()
          : undefined
      const rawFootprint = Array.isArray(meta.footprint) ? meta.footprint : [1, 1]
      const footprint = [Number(rawFootprint[0]) || 1, Number(rawFootprint[1]) || 1]

      entries.push({
        id: slug,
        [idField]: assetRefId,
        nameVi: typeof meta.nameVi === 'string' && meta.nameVi.trim() ? meta.nameVi.trim() : slug,
        nameEn: typeof meta.nameEn === 'string' && meta.nameEn.trim() ? meta.nameEn.trim() : slug,
        titleVi:
          typeof meta.titleVi === 'string' && meta.titleVi.trim()
            ? meta.titleVi.trim()
            : defaultTitleVi,
        titleEn:
          typeof meta.titleEn === 'string' && meta.titleEn.trim()
            ? meta.titleEn.trim()
            : defaultTitleEn,
        footprint,
        hasSnow,
        hasCourtyard,
        parts: Array.from(partSet).sort(),
        ...(blendDriveId ? { blendDriveId } : {}),
        lods,
      })
    }
  }

  writeOrCheckManifest(manifestPath, entries, checkOnly, `models/${subdir}/manifest.json`)
  return entries
}

export function rebuildBuildingManifest({ checkOnly = false, requireGlbs = false } = {}) {
  return rebuildTieredManifest({
    dir: BUILDINGS_DIR,
    manifestPath: BUILDINGS_MANIFEST_PATH,
    subdir: 'buildings',
    labelSingular: 'Building',
    idField: 'buildingId',
    defaultTitleVi: 'Kiến Trúc 3D',
    defaultTitleEn: '3D Building',
    checkOnly,
    requireGlbs,
  })
}

export function rebuildEnvironmentManifest({ checkOnly = false, requireGlbs = false } = {}) {
  return rebuildTieredManifest({
    dir: ENVIRONMENT_DIR,
    manifestPath: ENVIRONMENT_MANIFEST_PATH,
    subdir: 'environment',
    labelSingular: 'Environment',
    idField: 'kitId',
    fallbackIdField: 'buildingId',
    defaultTitleVi: 'Cảnh Quan 3D',
    defaultTitleEn: '3D Environment Kit',
    checkOnly,
    requireGlbs,
  })
}

export function rebuildManifest({ checkOnly = false, requireGlbs = false } = {}) {
  if (!existsSync(MODELS_DIR)) {
    throw new Error(`Missing models directory at ${MODELS_DIR}`)
  }
  const characters = rebuildCharacterManifest({ checkOnly, requireGlbs })
  const buildings = rebuildBuildingManifest({ checkOnly, requireGlbs })
  const environment = rebuildEnvironmentManifest({ checkOnly, requireGlbs })
  return { characters, buildings, environment }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const checkOnly = process.argv.includes('--check')
  const requireGlbs = process.argv.includes('--require-glbs')
  const result = rebuildManifest({ checkOnly, requireGlbs })
  console.log(
    checkOnly
      ? `Validated ${result.characters.length} character(s), ${result.buildings.length} building(s), and ${result.environment.length} environment kit(s) manifests${requireGlbs ? ' (with local GLBs)' : ''}.`
      : `Built manifests: ${result.characters.length} character(s) (models/characters/manifest.json), ${result.buildings.length} building(s) (models/buildings/manifest.json), ${result.environment.length} environment kit(s) (models/environment/manifest.json).`,
  )
}
