import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const MESHY_API_BASE = 'https://api.meshy.ai/openapi/v2'
const TERMINAL_STATUSES = new Set(['SUCCEEDED', 'FAILED', 'EXPIRED', 'CANCELED'])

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

function requireApiKey() {
  const key = (process.env.MESHY_API_KEY || '').trim()
  if (!key) {
    throw new Error('Missing MESHY_API_KEY environment variable.')
  }
  return key
}

async function fetchMeshyJson(urlPath, apiKey, init = {}) {
  const res = await fetch(`${MESHY_API_BASE}${urlPath}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${apiKey}`,
      ...(init.headers ?? {}),
    },
  })
  const text = await res.text()
  if (!res.ok) {
    throw new Error(`Meshy API HTTP ${res.status} on ${urlPath}: ${text}`)
  }
  return text ? JSON.parse(text) : {}
}

async function downloadFile(url, outPath) {
  const res = await fetch(url)
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} downloading ${outPath}`)
  }
  const buf = Buffer.from(await res.arrayBuffer())
  mkdirSync(path.dirname(outPath), { recursive: true })
  writeFileSync(outPath, buf)
  return buf.byteLength
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function checkBalance(apiKey) {
  const data = await fetchMeshyJson('/balance', apiKey)
  console.log(
    JSON.stringify(
      {
        balance: data.balance,
        monthly_credits: data.monthly_credits,
        permanent_credits: data.permanent_credits,
        monthly_resets_at: data.monthly_resets_at ?? null,
      },
      null,
      2,
    ),
  )
}

async function generateBuilding(flags, apiKey) {
  const imagePath = flags.get('image')
  const outDir = flags.get('out-dir')
  const polycount = Number.parseInt(flags.get('polycount') ?? '8000', 10)
  const topology = flags.get('topology') ?? 'quad'
  const textureModel = flags.get('texture-model') ?? 'meshy-7'

  if (!imagePath || !existsSync(imagePath)) {
    throw new Error(`Missing or unreadable --image: ${imagePath}`)
  }
  if (!outDir) {
    throw new Error('Missing --out-dir <path>')
  }
  if (!Number.isFinite(polycount) || polycount < 100 || polycount > 30000) {
    throw new Error(`Invalid --polycount: ${polycount}`)
  }

  const ext = path.extname(imagePath).toLowerCase()
  const mime = ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : 'image/png'
  const imageB64 = readFileSync(path.resolve(imagePath)).toString('base64')
  const dataUri = `data:${mime};base64,${imageB64}`

  const payload = {
    image_url: dataUri,
    ai_model: 'meshy-t3-preview',
    topology,
    target_polycount: polycount,
    should_texture: true,
    texture_model: textureModel,
    enable_pbr: true,
    target_formats: ['fbx', 'glb'],
  }

  console.log(
    `Submitting Meshy T3 v2 image-to-3d task (topology=${topology}, target_polycount=${polycount}, texture_model=${textureModel}, enable_pbr=true)...`,
  )
  const created = await fetchMeshyJson('/image-to-3d', apiKey, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })

  const taskId = created.id
  if (!taskId || typeof taskId !== 'string') {
    throw new Error(`Unexpected Meshy create response (missing id): ${JSON.stringify(created)}`)
  }
  console.log(`Task created: ${taskId}. Polling /openapi/v2/tasks/${taskId}...`)

  let task = created
  const startedAt = Date.now()
  while (!TERMINAL_STATUSES.has(task.status)) {
    await sleep(5000)
    task = await fetchMeshyJson(`/tasks/${encodeURIComponent(taskId)}`, apiKey)
    const elapsedSec = Math.round((Date.now() - startedAt) / 1000)
    console.log(`  [${elapsedSec}s] status=${task.status} progress=${task.progress ?? 0}%`)
  }

  const resolvedOut = path.resolve(outDir)
  mkdirSync(resolvedOut, { recursive: true })
  writeFileSync(
    path.join(resolvedOut, 'meshy-task.json'),
    `${JSON.stringify(task, null, 2)}\n`,
    'utf8',
  )

  if (task.status !== 'SUCCEEDED') {
    throw new Error(
      `Meshy task ${taskId} ended with status ${task.status}: ${JSON.stringify(task.task_error ?? task)}`,
    )
  }

  const output = task.output ?? {}
  const modelUrls = output.model_urls ?? {}

  if (modelUrls.fbx) {
    const bytes = await downloadFile(modelUrls.fbx, path.join(resolvedOut, 'meshy-core.fbx'))
    console.log(`Downloaded meshy-core.fbx (${(bytes / (1024 * 1024)).toFixed(2)} MB)`)
  } else {
    throw new Error(`Meshy task ${taskId} succeeded without output.model_urls.fbx.`)
  }

  if (modelUrls.glb) {
    const bytes = await downloadFile(modelUrls.glb, path.join(resolvedOut, 'meshy-core.glb'))
    console.log(`Downloaded meshy-core.glb (${(bytes / (1024 * 1024)).toFixed(2)} MB)`)
  }

  if (output.thumbnail_url) {
    const bytes = await downloadFile(
      output.thumbnail_url,
      path.join(resolvedOut, 'meshy-thumb.png'),
    )
    console.log(`Downloaded meshy-thumb.png (${(bytes / 1024).toFixed(1)} KB)`)
  }

  const firstTexSet = Array.isArray(output.texture_urls) ? output.texture_urls[0] : null
  if (firstTexSet && typeof firstTexSet === 'object') {
    for (const [mapKey, mapUrl] of Object.entries(firstTexSet)) {
      if (typeof mapUrl === 'string' && mapUrl.startsWith('http')) {
        const bytes = await downloadFile(
          mapUrl,
          path.join(resolvedOut, 'textures', `${mapKey}.png`),
        )
        console.log(`Downloaded textures/${mapKey}.png (${(bytes / 1024).toFixed(1)} KB)`)
      }
    }
  }

  console.log(`Done! Output saved in ${resolvedOut}`)
}

async function main() {
  const flags = parseCliFlags(process.argv.slice(2))
  const wantBalance = flags.get('balance') === 'true'
  const wantGenerate = flags.get('generate') === 'true'

  if (!wantBalance && !wantGenerate) {
    console.error(
      [
        'Usage:',
        '  node scripts/meshy-building.mjs --balance',
        '  node scripts/meshy-building.mjs --generate --image <png> --out-dir <dir> [--polycount 8000] [--topology quad] [--texture-model meshy-7]',
      ].join('\n'),
    )
    process.exit(1)
  }

  const apiKey = requireApiKey()
  if (wantBalance) {
    await checkBalance(apiKey)
  }
  if (wantGenerate) {
    await generateBuilding(flags, apiKey)
  }
}

main().catch((err) => {
  console.error('Meshy building script failed:', err)
  process.exit(1)
})
