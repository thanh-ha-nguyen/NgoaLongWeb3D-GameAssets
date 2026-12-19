import { existsSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'

const IMAGE_EXTS = ['.png', '.jpg', '.jpeg', '.webp']

const STITCH_SLOTS = [
  { key: 'front', label: 'FRONT', group: 'standing' },
  { key: 'back', label: 'BACK', group: 'standing' },
  { key: 'left', label: 'LEFT SIDE', group: 'standing' },
  { key: 'right', label: 'RIGHT SIDE', group: 'standing' },
  { key: 'top', label: 'TOP', group: 'plan' },
  { key: 'bottom', label: 'BOTTOM', group: 'plan' },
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

function parseIntFlag(flags, key, fallback) {
  const raw = flags.get(key)
  if (raw === undefined) return fallback
  const n = Number.parseInt(raw, 10)
  if (!Number.isFinite(n) || n <= 0) {
    throw new Error(`Invalid integer for --${key}: ${raw}`)
  }
  return n
}

function parseFloatFlag(flags, key, fallback) {
  const raw = flags.get(key)
  if (raw === undefined) return fallback
  const n = Number.parseFloat(raw)
  if (!Number.isFinite(n) || n < 0) {
    throw new Error(`Invalid number for --${key}: ${raw}`)
  }
  return n
}

function chroma(r, g, b) {
  return Math.max(r, g, b) - Math.min(r, g, b)
}

function sampleCornerBackground(data, width, height, channels) {
  const patch = Math.min(16, width, height)
  const coords = [
    [0, 0],
    [width - patch, 0],
    [0, height - patch],
    [width - patch, height - patch],
  ]
  let sr = 0
  let sg = 0
  let sb = 0
  let count = 0
  for (const [cx, cy] of coords) {
    for (let y = cy; y < cy + patch; y++) {
      for (let x = cx; x < cx + patch; x++) {
        const i = (y * width + x) * channels
        sr += data[i]
        sg += data[i + 1]
        sb += data[i + 2]
        count++
      }
    }
  }
  const bgR = sr / count
  const bgG = sg / count
  const bgB = sb / count

  let maxDist = 0
  for (const [cx, cy] of coords) {
    for (let y = cy; y < cy + patch; y++) {
      for (let x = cx; x < cx + patch; x++) {
        const i = (y * width + x) * channels
        const d = Math.hypot(data[i] - bgR, data[i + 1] - bgG, data[i + 2] - bgB)
        if (d > maxDist) maxDist = d
      }
    }
  }
  return { bgR, bgG, bgB, maxDist }
}

function erodeBinarySeparable(src, width, height, radius) {
  if (radius <= 0) return src.slice()
  const hEroded = new Uint8Array(width * height)
  for (let y = 0; y < height; y++) {
    const rowOff = y * width
    let winSum = 0
    for (let x = 0; x <= radius && x < width; x++) {
      winSum += src[rowOff + x]
    }
    for (let x = 0; x < width; x++) {
      const left = Math.max(0, x - radius)
      const right = Math.min(width - 1, x + radius)
      if (winSum === right - left + 1) hEroded[rowOff + x] = 1
      if (x - radius >= 0) winSum -= src[rowOff + x - radius]
      if (x + radius + 1 < width) winSum += src[rowOff + x + radius + 1]
    }
  }

  const out = new Uint8Array(width * height)
  for (let x = 0; x < width; x++) {
    let winSum = 0
    for (let y = 0; y <= radius && y < height; y++) {
      winSum += hEroded[y * width + x]
    }
    for (let y = 0; y < height; y++) {
      const top = Math.max(0, y - radius)
      const bot = Math.min(height - 1, y + radius)
      if (winSum === bot - top + 1) out[y * width + x] = 1
      if (y - radius >= 0) winSum -= hEroded[(y - radius) * width + x]
      if (y + radius + 1 < height) winSum += hEroded[(y + radius + 1) * width + x]
    }
  }
  return out
}

function cutoutErodedCore(rawData, width, height, channels, bg, options) {
  const { erodeRadius, hardDist, softDist, maxChroma, keepLargest } = options
  const total = width * height
  const rgba = Buffer.alloc(total * 4)
  for (let p = 0; p < total; p++) {
    const si = p * channels
    const di = p * 4
    rgba[di] = rawData[si]
    rgba[di + 1] = rawData[si + 1]
    rgba[di + 2] = rawData[si + 2]
    rgba[di + 3] = 255
  }

  const bgChroma = chroma(bg.bgR, bg.bgG, bg.bgB)
  const effectiveChroma = Math.max(maxChroma, bgChroma + 6)

  // 1) Per-pixel flat-background eligibility
  const eligible = new Uint8Array(total)
  for (let p = 0; p < total; p++) {
    const di = p * 4
    const r = rgba[di]
    const g = rgba[di + 1]
    const b = rgba[di + 2]
    const d = Math.hypot(r - bg.bgR, g - bg.bgG, b - bg.bgB)
    if (d <= hardDist && chroma(r, g, b) <= effectiveChroma) {
      eligible[p] = 1
    }
  }

  // 2) Separable O(W*H) erosion blocks narrow metallic visor/blade reflections from leaking
  const coreEligible = erodeBinarySeparable(eligible, width, height, erodeRadius)

  // 3) Border-seeded 4-connected BFS strictly inside coreEligible
  const bgMask = new Uint8Array(total)
  const queue = new Int32Array(total)
  let qHead = 0
  let qTail = 0
  const seedCore = (x, y) => {
    const p = y * width + x
    if (bgMask[p] || !coreEligible[p]) return
    bgMask[p] = 1
    queue[qTail++] = p
  }
  const seedBand = Math.max(1, erodeRadius)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (x < seedBand || x >= width - seedBand || y < seedBand || y >= height - seedBand) {
        seedCore(x, y)
      }
    }
  }
  while (qHead < qTail) {
    const p = queue[qHead++]
    const x = p % width
    const y = (p - x) / width
    if (x > 0 && !bgMask[p - 1] && coreEligible[p - 1]) {
      bgMask[p - 1] = 1
      queue[qTail++] = p - 1
    }
    if (x + 1 < width && !bgMask[p + 1] && coreEligible[p + 1]) {
      bgMask[p + 1] = 1
      queue[qTail++] = p + 1
    }
    if (y > 0 && !bgMask[p - width] && coreEligible[p - width]) {
      bgMask[p - width] = 1
      queue[qTail++] = p - width
    }
    if (y + 1 < height && !bgMask[p + width] && coreEligible[p + width]) {
      bgMask[p + width] = 1
      queue[qTail++] = p + width
    }
  }

  // 4) Constrained 8-connected dilation back to exact silhouette (only into eligible pixels)
  for (let pass = 0; pass < erodeRadius; pass++) {
    const nextBg = bgMask.slice()
    for (let y = 0; y < height; y++) {
      const yMin = Math.max(0, y - 1)
      const yMax = Math.min(height - 1, y + 1)
      for (let x = 0; x < width; x++) {
        const p = y * width + x
        if (bgMask[p] || !eligible[p]) continue
        const xMin = Math.max(0, x - 1)
        const xMax = Math.min(width - 1, x + 1)
        let touchesBg = false
        for (let ny = yMin; ny <= yMax && !touchesBg; ny++) {
          for (let nx = xMin; nx <= xMax; nx++) {
            if (bgMask[ny * width + nx]) {
              touchesBg = true
              break
            }
          }
        }
        if (touchesBg) nextBg[p] = 1
      }
    }
    bgMask.set(nextBg)
  }

  // 5) Connected foreground component cleanup
  // --keep-largest keeps the primary subject (plus any component >= 1% area) for single-object renders;
  // default drops only tiny specks (< 64 px) so multi-view sheets and captions stay intact.
  const fgVisited = new Int32Array(total)
  const compSizes = [0]
  let nextCompId = 1
  let largestCompId = 1
  let largestSize = 0
  const fgQueue = new Int32Array(total)

  for (let start = 0; start < total; start++) {
    if (bgMask[start] || fgVisited[start]) continue
    const compId = nextCompId++
    let head = 0
    let tail = 0
    fgVisited[start] = compId
    fgQueue[tail++] = start
    while (head < tail) {
      const p = fgQueue[head++]
      const x = p % width
      const y = (p - x) / width
      if (x > 0 && !bgMask[p - 1] && !fgVisited[p - 1]) {
        fgVisited[p - 1] = compId
        fgQueue[tail++] = p - 1
      }
      if (x + 1 < width && !bgMask[p + 1] && !fgVisited[p + 1]) {
        fgVisited[p + 1] = compId
        fgQueue[tail++] = p + 1
      }
      if (y > 0 && !bgMask[p - width] && !fgVisited[p - width]) {
        fgVisited[p - width] = compId
        fgQueue[tail++] = p - width
      }
      if (y + 1 < height && !bgMask[p + width] && !fgVisited[p + width]) {
        fgVisited[p + width] = compId
        fgQueue[tail++] = p + width
      }
    }
    compSizes.push(tail)
    if (tail > largestSize) {
      largestSize = tail
      largestCompId = compId
    }
  }

  const minKeepSize = keepLargest ? Math.floor(total * 0.01) : 64
  let specksRemoved = 0
  for (let compId = 1; compId < compSizes.length; compId++) {
    const isDrop = keepLargest
      ? compId !== largestCompId && compSizes[compId] < minKeepSize
      : compSizes[compId] < minKeepSize
    if (isDrop) specksRemoved++
  }
  for (let p = 0; p < total; p++) {
    const cid = fgVisited[p]
    if (cid === 0) continue
    const isDrop = keepLargest
      ? cid !== largestCompId && compSizes[cid] < minKeepSize
      : compSizes[cid] < minKeepSize
    if (isDrop) bgMask[p] = 1
  }

  // 6) Interior transparent hole fill: any bgMask pixel unreachable from border -> foreground
  const borderBg = new Uint8Array(total)
  let bHead = 0
  let bTail = 0
  const seedBorderBg = (x, y) => {
    const p = y * width + x
    if (!bgMask[p] || borderBg[p]) return
    borderBg[p] = 1
    queue[bTail++] = p
  }
  for (let x = 0; x < width; x++) {
    seedBorderBg(x, 0)
    seedBorderBg(x, height - 1)
  }
  for (let y = 1; y < height - 1; y++) {
    seedBorderBg(0, y)
    seedBorderBg(width - 1, y)
  }
  while (bHead < bTail) {
    const p = queue[bHead++]
    const x = p % width
    const y = (p - x) / width
    if (x > 0 && bgMask[p - 1] && !borderBg[p - 1]) {
      borderBg[p - 1] = 1
      queue[bTail++] = p - 1
    }
    if (x + 1 < width && bgMask[p + 1] && !borderBg[p + 1]) {
      borderBg[p + 1] = 1
      queue[bTail++] = p + 1
    }
    if (y > 0 && bgMask[p - width] && !borderBg[p - width]) {
      borderBg[p - width] = 1
      queue[bTail++] = p - width
    }
    if (y + 1 < height && bgMask[p + width] && !borderBg[p + width]) {
      borderBg[p + width] = 1
      queue[bTail++] = p + width
    }
  }
  for (let p = 0; p < total; p++) {
    if (bgMask[p] && !borderBg[p]) bgMask[p] = 0
  }

  // 7) Apply alpha & 1-pixel AA edge feathering + RGB color decontamination
  for (let p = 0; p < total; p++) {
    if (bgMask[p]) rgba[p * 4 + 3] = 0
  }

  const isBorderFg = new Uint8Array(total)
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const p = y * width + x
      if (bgMask[p]) continue
      if (bgMask[p - 1] || bgMask[p + 1] || bgMask[p - width] || bgMask[p + width]) {
        isBorderFg[p] = 1
      }
    }
  }

  for (let p = 0; p < total; p++) {
    if (!isBorderFg[p]) continue
    const di = p * 4
    const r = rgba[di]
    const g = rgba[di + 1]
    const b = rgba[di + 2]
    const d = Math.hypot(r - bg.bgR, g - bg.bgG, b - bg.bgB)
    if (d <= softDist && chroma(r, g, b) <= effectiveChroma + 6) {
      const span = Math.max(1, softDist - hardDist * 0.5)
      const t = Math.max(0, Math.min(1, (d - hardDist * 0.5) / span))
      const alpha = Math.round(t * 255)
      rgba[di + 3] = alpha
      if (alpha > 8 && alpha < 245) {
        const a = alpha / 255
        rgba[di] = Math.max(0, Math.min(255, Math.round((r - (1 - a) * bg.bgR) / a)))
        rgba[di + 1] = Math.max(0, Math.min(255, Math.round((g - (1 - a) * bg.bgG) / a)))
        rgba[di + 2] = Math.max(0, Math.min(255, Math.round((b - (1 - a) * bg.bgB) / a)))
      }
    }
  }

  return { rgba, specksRemoved }
}

function getAlphaBounds(rgba, width, height, minAlpha = 20) {
  let minX = width
  let minY = height
  let maxX = -1
  let maxY = -1
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (rgba[(y * width + x) * 4 + 3] >= minAlpha) {
        if (x < minX) minX = x
        if (x > maxX) maxX = x
        if (y < minY) minY = y
        if (y > maxY) maxY = y
      }
    }
  }
  if (maxX < minX || maxY < minY) {
    throw new Error('Cutout produced an empty transparent image.')
  }
  return {
    minX,
    minY,
    maxX,
    maxY,
    w: maxX - minX + 1,
    h: maxY - minY + 1,
  }
}

async function verifyTransparentRgba(filePath, expectedWidth, expectedHeight) {
  const meta = await sharp(filePath).metadata()
  const { data, info } = await sharp(filePath).raw().toBuffer({ resolveWithObject: true })
  const w = info.width
  const h = info.height
  const ch = info.channels
  const corners = [
    data[3],
    data[(w - 1) * ch + 3],
    data[(h - 1) * w * ch + 3],
    data[(h * w - 1) * ch + 3],
  ]
  const sizeOk =
    (expectedWidth === undefined || meta.width === expectedWidth) &&
    (expectedHeight === undefined || meta.height === expectedHeight)
  const ok =
    sizeOk && meta.channels === 4 && meta.hasAlpha === true && corners.every((alpha) => alpha === 0)
  if (!ok) {
    throw new Error(
      `RGBA verification failed for ${filePath}: ${meta.width}x${meta.height} ch=${meta.channels} hasAlpha=${meta.hasAlpha} corners=[${corners.join(',')}]`,
    )
  }
  console.log(
    `Verified ${path.basename(filePath)}: ${meta.width}x${meta.height} RGBA, corners=[${corners.join(',')}] OK`,
  )
}

async function writeCheckerPreview(rgbaPngPath, checkerOutPath) {
  const meta = await sharp(rgbaPngPath).metadata()
  const width = meta.width ?? 1024
  const height = meta.height ?? 1024
  const tile = 32
  const half = tile / 2
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    <defs>
      <pattern id="chk" width="${tile}" height="${tile}" patternUnits="userSpaceOnUse">
        <rect width="${tile}" height="${tile}" fill="#d8dce2"/>
        <rect width="${half}" height="${half}" fill="#eef0f4"/>
        <rect x="${half}" y="${half}" width="${half}" height="${half}" fill="#eef0f4"/>
      </pattern>
    </defs>
    <rect width="${width}" height="${height}" fill="url(#chk)"/>
  </svg>`
  mkdirSync(path.dirname(checkerOutPath), { recursive: true })
  await sharp(Buffer.from(svg))
    .composite([{ input: rgbaPngPath, left: 0, top: 0 }])
    .png()
    .toFile(checkerOutPath)
  console.log(`Saved checkerboard preview: ${checkerOutPath}`)
}

async function loadAsCutoutRgba(inputPath, options) {
  const { data, info } = await sharp(inputPath)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })
  const w = info.width
  const h = info.height
  const ch = info.channels
  const corners = [
    data[3],
    data[(w - 1) * ch + 3],
    data[(h - 1) * w * ch + 3],
    data[(h * w - 1) * ch + 3],
  ]

  if (corners.every((alpha) => alpha === 0)) {
    return { rgba: Buffer.from(data), width: w, height: h, alreadyCutout: true }
  }

  const bg = sampleCornerBackground(data, w, h, ch)
  const { rgba, specksRemoved } = cutoutErodedCore(data, w, h, ch, bg, options)
  console.log(
    `Cutout ${path.basename(inputPath)}: bg=(${bg.bgR.toFixed(1)},${bg.bgG.toFixed(1)},${bg.bgB.toFixed(1)}) spread=${bg.maxDist.toFixed(1)} specksRemoved=${specksRemoved}`,
  )
  return { rgba, width: w, height: h, alreadyCutout: false }
}

function findViewFile(dir, key) {
  for (const ext of IMAGE_EXTS) {
    const candidate = path.join(dir, `${key}${ext}`)
    if (existsSync(candidate)) return candidate
    const rawCandidate = path.join(dir, `${key}_raw${ext}`)
    if (existsSync(rawCandidate)) return rawCandidate
  }
  return null
}

async function runSingleMode(flags, options) {
  const inputPath = flags.get('in')
  const outPath = flags.get('out')
  if (!inputPath || !existsSync(inputPath)) {
    throw new Error(`Missing or unreadable --in file: ${inputPath}`)
  }
  if (!outPath) {
    throw new Error('Missing required --out path.')
  }

  const resolvedOut = path.resolve(outPath)
  mkdirSync(path.dirname(resolvedOut), { recursive: true })

  const { rgba, width, height } = await loadAsCutoutRgba(path.resolve(inputPath), options)
  const squareSize = flags.has('normalize-square') ? parseIntFlag(flags, 'normalize-square', 0) : 0

  if (squareSize > 0) {
    const bounds = getAlphaBounds(rgba, width, height)
    const cropped = await sharp(rgba, { raw: { width, height, channels: 4 } })
      .extract({ left: bounds.minX, top: bounds.minY, width: bounds.w, height: bounds.h })
      .png()
      .toBuffer()
    const fitTarget = Math.round(squareSize * 0.9)
    const scale = Math.min(fitTarget / bounds.w, fitTarget / bounds.h)
    const targetW = Math.max(1, Math.round(bounds.w * scale))
    const targetH = Math.max(1, Math.round(bounds.h * scale))
    const left = Math.round((squareSize - targetW) / 2)
    const top = Math.round((squareSize - targetH) / 2)
    const resized = await sharp(cropped)
      .resize(targetW, targetH, { kernel: sharp.kernel.lanczos3 })
      .png()
      .toBuffer()

    await sharp({
      create: {
        width: squareSize,
        height: squareSize,
        channels: 4,
        background: { r: 0, g: 0, b: 0, alpha: 0 },
      },
    })
      .composite([{ input: resized, left, top }])
      .png()
      .toFile(resolvedOut)

    await verifyTransparentRgba(resolvedOut, squareSize, squareSize)
  } else {
    await sharp(rgba, { raw: { width, height, channels: 4 } })
      .png()
      .toFile(resolvedOut)
    await verifyTransparentRgba(resolvedOut, width, height)
  }

  if (flags.has('checker-out')) {
    await writeCheckerPreview(resolvedOut, path.resolve(flags.get('checker-out')))
  }
}

async function runStitchMode(flags, options) {
  const stitchDir = flags.get('stitch-dir')
  const outPath = flags.get('out')
  if (!stitchDir || !existsSync(stitchDir)) {
    throw new Error(`Missing or unreadable --stitch-dir directory: ${stitchDir}`)
  }
  if (!outPath) {
    throw new Error('Missing required --out path.')
  }

  const sheetW = parseIntFlag(flags, 'width', 1920)
  const sheetH = parseIntFlag(flags, 'height', 1080)
  const showLabels = flags.get('no-labels') !== 'true'
  const resolvedDir = path.resolve(stitchDir)
  const resolvedOut = path.resolve(outPath)
  mkdirSync(path.dirname(resolvedOut), { recursive: true })

  const loaded = {}
  for (const slot of STITCH_SLOTS) {
    const filePath = findViewFile(resolvedDir, slot.key)
    if (!filePath) {
      throw new Error(`Missing view file for "${slot.key}" in ${resolvedDir}`)
    }
    const { rgba, width, height } = await loadAsCutoutRgba(filePath, {
      ...options,
      keepLargest: true,
    })
    const bounds = getAlphaBounds(rgba, width, height)
    const croppedBuf = await sharp(rgba, { raw: { width, height, channels: 4 } })
      .extract({ left: bounds.minX, top: bounds.minY, width: bounds.w, height: bounds.h })
      .png()
      .toBuffer()
    loaded[slot.key] = { ...slot, bounds, croppedBuf }
  }

  const cols = 3
  const rows = 2
  const cellW = Math.floor(sheetW / cols)
  const cellH = Math.floor(sheetH / rows)
  const labelBandH = showLabels ? 48 : 16
  const padX = 28
  const padTop = 20
  const maxContentW = cellW - padX * 2
  const maxContentH = cellH - padTop - labelBandH

  const frontBounds = loaded.front.bounds
  const standingScale = Math.min(maxContentH / frontBounds.h, maxContentW / frontBounds.w)
  const standingHeight = Math.round(frontBounds.h * standingScale)
  const planTargetW = Math.min(maxContentW, Math.round(frontBounds.w * standingScale))

  const composites = []
  const svgLabels = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${sheetW}" height="${sheetH}">`,
  ]

  for (let i = 0; i < STITCH_SLOTS.length; i++) {
    const slot = STITCH_SLOTS[i]
    const entry = loaded[slot.key]
    const col = i % cols
    const row = Math.floor(i / cols)
    const x0 = col * cellW
    const y0 = row * cellH

    let scale
    let top
    if (entry.group === 'standing') {
      scale = Math.min(standingHeight / entry.bounds.h, maxContentW / entry.bounds.w)
      const targetH = Math.round(entry.bounds.h * scale)
      top = y0 + padTop + (maxContentH - targetH)
    } else {
      scale = Math.min(planTargetW / entry.bounds.w, maxContentH / entry.bounds.h)
      const targetH = Math.round(entry.bounds.h * scale)
      top = y0 + padTop + Math.round((maxContentH - targetH) / 2)
    }

    const targetW = Math.max(1, Math.round(entry.bounds.w * scale))
    const targetH = Math.max(1, Math.round(entry.bounds.h * scale))
    const left = x0 + Math.round((cellW - targetW) / 2)

    const resized = await sharp(entry.croppedBuf)
      .resize(targetW, targetH, { kernel: sharp.kernel.lanczos3 })
      .png()
      .toBuffer()
    composites.push({ input: resized, left, top })

    if (showLabels) {
      const labelW = Math.max(120, slot.label.length * 14 + 34)
      const pillX = Math.round(x0 + (cellW - labelW) / 2)
      const pillY = y0 + cellH - 38
      svgLabels.push(
        `<rect x="${pillX}" y="${pillY}" width="${labelW}" height="28" rx="6" fill="rgba(22,26,34,0.88)"/>`,
      )
      svgLabels.push(
        `<text x="${x0 + cellW / 2}" y="${pillY + 20}" text-anchor="middle" font-family="Helvetica, Arial, sans-serif" font-size="16" font-weight="700" letter-spacing="1.5" fill="#ffffff">${slot.label}</text>`,
      )
    }
  }
  svgLabels.push('</svg>')
  if (showLabels) {
    composites.push({ input: Buffer.from(svgLabels.join('\n')), left: 0, top: 0 })
  }

  await sharp({
    create: {
      width: sheetW,
      height: sheetH,
      channels: 4,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    },
  })
    .composite(composites)
    .png()
    .toFile(resolvedOut)

  await verifyTransparentRgba(resolvedOut, sheetW, sheetH)

  if (flags.has('checker-out')) {
    await writeCheckerPreview(resolvedOut, path.resolve(flags.get('checker-out')))
  }
}

function printUsage() {
  console.error(
    [
      'Usage:',
      '  Single cutout:',
      '    pnpm cutout:ref -- --in <raw-img> --out <rgba.png> [--keep-largest] [--normalize-square <1024>] [--erode-radius 4] [--hard-dist 16] [--soft-dist 24] [--max-chroma 12] [--checker-out <preview.png>]',
      '  6-view stitch:',
      '    pnpm cutout:ref -- --stitch-dir <dir> --out <reference.png> [--width 1920] [--height 1080] [--no-labels] [--checker-out <preview.png>]',
    ].join('\n'),
  )
}

async function main() {
  const flags = parseCliFlags(process.argv.slice(2))
  const options = {
    erodeRadius: parseIntFlag(flags, 'erode-radius', 4),
    hardDist: parseFloatFlag(flags, 'hard-dist', 16),
    softDist: parseFloatFlag(flags, 'soft-dist', 24),
    maxChroma: parseFloatFlag(flags, 'max-chroma', 12),
    keepLargest: flags.get('keep-largest') === 'true',
  }

  if (flags.has('stitch-dir')) {
    await runStitchMode(flags, options)
    return
  }
  if (flags.has('in')) {
    await runSingleMode(flags, options)
    return
  }

  printUsage()
  process.exit(1)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : err)
    process.exit(1)
  })
}
