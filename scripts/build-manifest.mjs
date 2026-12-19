import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const SCRIPTS_DIR = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(SCRIPTS_DIR, '..')
const MODELS_DIR = path.join(REPO_ROOT, 'models')
const MANIFEST_PATH = path.join(MODELS_DIR, 'manifest.json')

const GLB_MAGIC = 0x46546c67
const GLB_JSON_CHUNK = 0x4e4f534a
const REQUIRED_CATEGORIES = ['Idle', 'Move', 'Attack', 'Skill', 'Hit', 'Death']

export const TROOP_TYPE_LABELS = {
  '01': { vi: 'Bộ Binh', en: 'Infantry' },
  '02': { vi: 'Cung Thủ', en: 'Archers' },
  '03': { vi: 'Kỵ Binh', en: 'Cavalry' },
  '04': { vi: 'Thương Binh', en: 'Spearman' },
  '05': { vi: 'Mưu Sĩ', en: 'Strategist' },
}

export function inspectGlbFile(glbPath) {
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

  const gltf = JSON.parse(buf.subarray(20, 20 + chunkLen).toString('utf8'))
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

  if (!lodStats.high || !lodStats.medium || !lodStats.low) {
    throw new Error(
      `${glbPath} must contain LOD0_High, LOD1_Medium, and LOD2_Low mesh nodes. Found: ${Object.keys(lodStats).join(', ')}`,
    )
  }
  if (!(
    lodStats.high.triangles > lodStats.medium.triangles &&
    lodStats.medium.triangles > lodStats.low.triangles &&
    lodStats.low.triangles > 0
  )) {
    throw new Error(
      `${glbPath} LOD triangle counts must decrease strictly (high > medium > low > 0), got ${lodStats.high.triangles}/${lodStats.medium.triangles}/${lodStats.low.triangles}`,
    )
  }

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
    fileSizeBytes: statSync(glbPath).size,
    jointCount,
    lods: lodStats,
    clips,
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
  if (!lods?.high || !lods?.medium || !lods?.low) {
    throw new Error(`${metaPath} must specify lods.high, lods.medium, and lods.low.`)
  }
  if (!(
    lods.high.triangles > lods.medium.triangles &&
    lods.medium.triangles > lods.low.triangles &&
    lods.low.triangles > 0
  )) {
    throw new Error(
      `${metaPath} LOD triangle counts must decrease strictly (high > medium > low > 0), got ${lods.high.triangles}/${lods.medium.triangles}/${lods.low.triangles}`,
    )
  }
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

export function rebuildManifest({ checkOnly = false, requireGlbs = false } = {}) {
  if (!existsSync(MODELS_DIR)) {
    throw new Error(`Missing models directory at ${MODELS_DIR}`)
  }

  const slugs = readdirSync(MODELS_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()

  const entries = []
  for (const slug of slugs) {
    if (!/^\d{8}$/.test(slug)) {
      throw new Error(
        `Model folder "${slug}" must follow the 8-digit <TT><LL><NNNN> naming format.`,
      )
    }
    const modelDir = path.join(MODELS_DIR, slug)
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
      glbPath: `/models/${slug}/${slug}.glb`,
      relativeGlbPath: `models/${slug}/${slug}.glb`,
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

  const nextJson = `${JSON.stringify(entries, null, 2)}\n`
  if (checkOnly) {
    if (!existsSync(MANIFEST_PATH)) {
      throw new Error('models/manifest.json is missing. Run "pnpm build:manifest".')
    }
    const currentJson = readFileSync(MANIFEST_PATH, 'utf8')
    if (currentJson !== nextJson) {
      throw new Error('models/manifest.json is out of date. Run "pnpm build:manifest".')
    }
  } else {
    writeFileSync(MANIFEST_PATH, nextJson, 'utf8')
  }

  return entries
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const checkOnly = process.argv.includes('--check')
  const requireGlbs = process.argv.includes('--require-glbs')
  const entries = rebuildManifest({ checkOnly, requireGlbs })
  console.log(
    checkOnly
      ? `Validated ${entries.length} model(s) and models/manifest.json${requireGlbs ? ' (with local GLBs)' : ''}.`
      : `Built models/manifest.json with ${entries.length} model(s).`,
  )
}
