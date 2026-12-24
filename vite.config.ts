import react from '@vitejs/plugin-react'
import { cpSync, createReadStream, existsSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig, type Plugin } from 'vite'

const REPO_ROOT = path.dirname(fileURLToPath(import.meta.url))
const MODELS_DIR = path.join(REPO_ROOT, 'models')

const MIME_BY_EXT: Readonly<Record<string, string>> = {
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
}

function serveAndCopyModelsPlugin(): Plugin {
  let basePath = '/'
  let outDir = path.join(REPO_ROOT, 'dist')

  return {
    name: 'ngoalong-game-assets-models',
    configResolved(config) {
      basePath = config.base.endsWith('/') ? config.base : `${config.base}/`
      outDir = path.resolve(REPO_ROOT, config.build.outDir)
    },
    configureServer(server) {
      const mountPrefix = `${basePath}models/`
      server.middlewares.use((req, res, next) => {
        const rawUrl = req.url?.split('?')[0] ?? ''
        if (!rawUrl.startsWith(mountPrefix)) {
          next()
          return
        }
        const rel = decodeURIComponent(rawUrl.slice(mountPrefix.length))
        const target = path.resolve(MODELS_DIR, rel)
        if (!target.startsWith(`${MODELS_DIR}${path.sep}`) && target !== MODELS_DIR) {
          res.statusCode = 403
          res.end('Forbidden')
          return
        }
        if (!existsSync(target) || statSync(target).isDirectory()) {
          res.statusCode = 404
          res.end('Not found')
          return
        }
        const ext = path.extname(target).toLowerCase()
        res.setHeader('Content-Type', MIME_BY_EXT[ext] ?? 'application/octet-stream')
        res.setHeader('Cache-Control', 'no-cache')
        createReadStream(target).pipe(res)
      })
    },
    closeBundle() {
      if (!existsSync(MODELS_DIR)) return
      const dest = path.join(outDir, 'models')
      cpSync(MODELS_DIR, dest, {
        recursive: true,
        filter: (src) => !/\.blend\d*$/i.test(src),
      })
    },
  }
}

export default defineConfig({
  base: process.env.VITE_BASE_PATH ?? '/',
  plugins: [react(), serveAndCopyModelsPlugin()],
})
