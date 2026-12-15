import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { inspectGlbFile, rebuildManifest, TROOP_TYPE_LABELS } from './build-manifest.mjs'

const SCRIPTS_DIR = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(SCRIPTS_DIR, '..')
const PACK_SCRIPT = path.join(SCRIPTS_DIR, 'pack-glb.py')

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

function resolveBlenderBin() {
  if (process.env.BLENDER_BIN) return process.env.BLENDER_BIN
  if (existsSync('/opt/homebrew/bin/blender')) return '/opt/homebrew/bin/blender'
  const macAppBin = '/Applications/Blender.app/Contents/MacOS/Blender'
  if (process.platform === 'darwin' && existsSync(macAppBin)) return macAppBin
  return 'blender'
}

const flags = parseCliFlags(process.argv.slice(2))
const slug = flags.get('slug')
const inputDir = flags.get('input-dir')
const refPng = flags.get('ref-png')
const nameVi = flags.get('name-vi')
const nameEn = flags.get('name-en')
const credits = Number.parseInt(flags.get('credits') ?? '81', 10)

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

const animEntries = []
for (const clip of CLIP_FILES) {
  const fullPath = path.join(resolvedInput, clip.relPath)
  if (!existsSync(fullPath)) {
    console.error(`Missing animation GLB for ${clip.name}: ${fullPath}`)
    process.exit(1)
  }
  animEntries.push({ name: clip.name, path: fullPath })
}

const modelDir = path.join(REPO_ROOT, 'models', slug)
mkdirSync(modelDir, { recursive: true })
const outGlb = path.join(modelDir, `${slug}.glb`)
const tempWorkDir = mkdtempSync(path.join(tmpdir(), 'ngoalong-pack-'))
const animsJsonPath = path.join(tempWorkDir, 'anims.json')

try {
  writeFileSync(animsJsonPath, JSON.stringify(animEntries, null, 2), 'utf8')
  const blenderBin = resolveBlenderBin()
  console.log(`Packing ${slug} (${nameVi} / ${nameEn}) with ${blenderBin}...`)

  const res = spawnSync(
    blenderBin,
    [
      '--background',
      '--factory-startup',
      '--python',
      PACK_SCRIPT,
      '--',
      '--base-glb',
      baseGlb,
      '--anims-json',
      animsJsonPath,
      '--out-glb',
      outGlb,
    ],
    { stdio: 'inherit' },
  )

  if (res.error) {
    console.error(`Failed to launch Blender (${blenderBin}): ${res.error.message}`)
    process.exit(1)
  }
  if (res.status !== 0) {
    process.exit(res.status ?? 1)
  }
} finally {
  rmSync(tempWorkDir, { recursive: true, force: true })
}

if (refPng) {
  const resolvedRef = path.resolve(refPng)
  if (!existsSync(resolvedRef)) {
    console.error(`Missing --ref-png: ${resolvedRef}`)
    process.exit(1)
  }
  copyFileSync(resolvedRef, path.join(modelDir, 'reference.png'))
}

const inspected = inspectGlbFile(outGlb)
const metaJson = {
  id: slug,
  troopType,
  troopLevel,
  nameVi,
  nameEn,
  titleVi,
  titleEn,
  credits: Number.isFinite(credits) ? credits : 81,
  boneCount: inspected.jointCount,
  lods: inspected.lods,
  clips: inspected.clips,
}
writeFileSync(path.join(modelDir, 'meta.json'), `${JSON.stringify(metaJson, null, 2)}\n`, 'utf8')

const entries = rebuildManifest({ checkOnly: false })
console.log(
  `Packed ${slug}: ${(inspected.fileSizeBytes / (1024 * 1024)).toFixed(2)} MB, ${inspected.jointCount} bones, LODs ${inspected.lods.high.triangles}/${inspected.lods.medium.triangles}/${inspected.lods.low.triangles} tris, ${inspected.clips.length} clips. Total manifest models: ${entries.length}.`,
)
