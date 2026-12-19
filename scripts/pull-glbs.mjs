import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const SCRIPTS_DIR = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(SCRIPTS_DIR, '..')
const MODELS_DIR = path.join(REPO_ROOT, 'models')
const GLB_MAGIC = 0x46546c67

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

async function main() {
  const force = process.argv.includes('--force')
  const accessToken = (process.env.GDRIVE_ACCESS_TOKEN || '').trim()
  const useCli = !accessToken && hasGdriveCli()

  if (!existsSync(MODELS_DIR)) {
    throw new Error(`Missing models directory at ${MODELS_DIR}`)
  }

  const slugs = readdirSync(MODELS_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && /^\d{8}$/.test(entry.name))
    .map((entry) => entry.name)
    .sort()

  let skipped = 0
  let downloaded = 0

  for (const slug of slugs) {
    const modelDir = path.join(MODELS_DIR, slug)
    const metaPath = path.join(modelDir, 'meta.json')
    if (!existsSync(metaPath)) continue

    const meta = JSON.parse(readFileSync(metaPath, 'utf8'))
    const glbDriveId = typeof meta.glbDriveId === 'string' ? meta.glbDriveId.trim() : ''
    const outGlbPath = path.join(modelDir, `${slug}.glb`)
    const expectedBytes = Number(meta.fileSizeBytes)

    if (!force && isValidLocalGlb(outGlbPath, expectedBytes)) {
      skipped++
      continue
    }

    if (!glbDriveId) {
      throw new Error(`Model ${slug} is missing local GLB and meta.json has no "glbDriveId".`)
    }

    if (accessToken) {
      const bytes = await downloadFromDriveApi(glbDriveId, outGlbPath, accessToken)
      console.log(
        `  Downloaded ${slug}.glb (${(bytes / (1024 * 1024)).toFixed(2)} MB) via Drive API`,
      )
      downloaded++
    } else if (useCli) {
      execFileSync('gdrive', ['readonly', 'download', glbDriveId, '--out', outGlbPath], {
        stdio: 'inherit',
      })
      const bytes = validateGlbFile(outGlbPath, outGlbPath)
      console.log(
        `  Downloaded ${slug}.glb (${(bytes / (1024 * 1024)).toFixed(2)} MB) via gdrive CLI`,
      )
      downloaded++
    } else {
      throw new Error(
        `Cannot download ${slug}.glb (${glbDriveId}): set GDRIVE_ACCESS_TOKEN (CI WIF) or connect the gdrive CLI locally.`,
      )
    }
  }

  console.log(`GLB sync complete: ${downloaded} downloaded, ${skipped} already up-to-date.`)
}

main().catch((err) => {
  console.error('Failed to pull GLBs from Google Drive:', err)
  process.exit(1)
})
