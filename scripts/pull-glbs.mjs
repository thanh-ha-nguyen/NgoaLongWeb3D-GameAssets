import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const SCRIPTS_DIR = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(SCRIPTS_DIR, '..')
const MODELS_DIR = path.join(REPO_ROOT, 'models')
const GLB_MAGIC = 0x46546c67
const BUILDING_LOD_TIERS = ['low', 'medium', 'high']

const ASSET_GROUPS = [
  { subdir: 'characters', slugPattern: /^\d{8}$/, tiered: false },
  { subdir: 'buildings', slugPattern: /^[a-z0-9]+(?:-[a-z0-9]+)*$/, tiered: true },
  { subdir: 'environment', slugPattern: /^[a-z0-9]+(?:-[a-z0-9]+)*$/, tiered: true },
]

function isValidLocalGlb(glbPath, expectedBytes) {
  if (!existsSync(glbPath)) return false
  const size = statSync(glbPath).size
  if (size < 20) return false
  if (Number.isFinite(expectedBytes) && expectedBytes > 0 && size !== expectedBytes) {
    return false
  }
  const buf = readFileSync(glbPath)
  return buf.readUInt32LE(0) === GLB_MAGIC
}

function validateGlbFile(glbPath, sourceLabel) {
  const buf = readFileSync(glbPath)
  if (buf.byteLength < 20) {
    throw new Error(`${sourceLabel} is too small (${buf.byteLength} bytes) to be a valid GLB.`)
  }
  if (buf.readUInt32LE(0) !== GLB_MAGIC) {
    const preview = buf.subarray(0, 64).toString('utf8').replace(/\s+/g, ' ').trim()
    throw new Error(`${sourceLabel} is not a valid glTF2 binary (header: "${preview}").`)
  }
  return buf.byteLength
}

function hasGdriveCli() {
  try {
    execFileSync('gdrive', ['--version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

async function downloadFromDriveApi(fileId, outPath, accessToken) {
  const url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  })
  if (!res.ok) {
    throw new Error(`Google Drive API HTTP ${res.status} downloading ${fileId}`)
  }
  const buf = Buffer.from(await res.arrayBuffer())
  if (buf.byteLength < 20 || buf.readUInt32LE(0) !== GLB_MAGIC) {
    throw new Error(`Downloaded Drive file ${fileId} is not a valid glTF2 binary.`)
  }
  writeFileSync(outPath, buf)
  return buf.byteLength
}

function fmtSize(bytes) {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
  return `${(bytes / 1024).toFixed(1)} KB`
}

async function syncSingleGlb({
  label,
  glbDriveId,
  outGlbPath,
  expectedBytes,
  force,
  accessToken,
  useCli,
}) {
  if (!force && isValidLocalGlb(outGlbPath, expectedBytes)) {
    return 'skipped'
  }
  if (!glbDriveId) {
    throw new Error(`${label} is missing local GLB and meta.json has no "glbDriveId".`)
  }
  if (accessToken) {
    const bytes = await downloadFromDriveApi(glbDriveId, outGlbPath, accessToken)
    console.log(`  Downloaded ${label} (${fmtSize(bytes)}) via Drive API`)
    return 'downloaded'
  }
  if (useCli) {
    execFileSync('gdrive', ['readonly', 'download', glbDriveId, '--out', outGlbPath], {
      stdio: 'inherit',
    })
    const bytes = validateGlbFile(outGlbPath, outGlbPath)
    console.log(`  Downloaded ${label} (${fmtSize(bytes)}) via gdrive CLI`)
    return 'downloaded'
  }
  throw new Error(
    `Cannot download ${label} (${glbDriveId}): set GDRIVE_ACCESS_TOKEN (CI WIF) or connect the gdrive CLI locally.`,
  )
}

async function main() {
  const force = process.argv.includes('--force')
  const accessToken = (process.env.GDRIVE_ACCESS_TOKEN || '').trim()
  const useCli = !accessToken && hasGdriveCli()

  if (!existsSync(MODELS_DIR)) {
    throw new Error(`Missing models directory at ${MODELS_DIR}`)
  }

  let skipped = 0
  let downloaded = 0

  for (const group of ASSET_GROUPS) {
    const groupDir = path.join(MODELS_DIR, group.subdir)
    if (!existsSync(groupDir)) continue

    const slugs = readdirSync(groupDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && group.slugPattern.test(entry.name))
      .map((entry) => entry.name)
      .sort()

    for (const slug of slugs) {
      const modelDir = path.join(groupDir, slug)
      const metaPath = path.join(modelDir, 'meta.json')
      if (!existsSync(metaPath)) continue

      const meta = JSON.parse(readFileSync(metaPath, 'utf8'))

      if (group.tiered) {
        for (const tier of BUILDING_LOD_TIERS) {
          const tierMeta = meta?.lods?.[tier]
          const result = await syncSingleGlb({
            label: `${group.subdir}/${slug}.${tier}.glb`,
            glbDriveId: typeof tierMeta?.glbDriveId === 'string' ? tierMeta.glbDriveId.trim() : '',
            outGlbPath: path.join(modelDir, `${slug}.${tier}.glb`),
            expectedBytes: Number(tierMeta?.fileSizeBytes),
            force,
            accessToken,
            useCli,
          })
          if (result === 'downloaded') downloaded++
          else skipped++
        }
      } else {
        const result = await syncSingleGlb({
          label: `${group.subdir}/${slug}.glb`,
          glbDriveId: typeof meta.glbDriveId === 'string' ? meta.glbDriveId.trim() : '',
          outGlbPath: path.join(modelDir, `${slug}.glb`),
          expectedBytes: Number(meta.fileSizeBytes),
          force,
          accessToken,
          useCli,
        })
        if (result === 'downloaded') downloaded++
        else skipped++
      }
    }
  }

  console.log(`GLB sync complete: ${downloaded} downloaded, ${skipped} already up-to-date.`)
}

main().catch((err) => {
  console.error('Failed to pull GLBs from Google Drive:', err)
  process.exit(1)
})
