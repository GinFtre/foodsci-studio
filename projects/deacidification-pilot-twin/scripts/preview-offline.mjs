#!/usr/bin/env node
import { createReadStream, existsSync, statSync } from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(__dirname, '..')
const distDir = path.join(repoRoot, 'dist')

const HOST = process.env.PREVIEW_HOST || '127.0.0.1'
const BASE_PORT = Number(process.env.PREVIEW_PORT || 4173)
const MAX_PORT_TRIES = 30

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.wasm': 'application/wasm',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
}

if (!existsSync(distDir) || !existsSync(path.join(distDir, 'index.html'))) {
  console.error(`[offline-preview] dist/ 未找到或缺少 index.html (${distDir})`)
  console.error('[offline-preview] 请先运行 `npm run build` 生成离线静态产物。')
  process.exit(1)
}

function resolveSafePath(urlPath) {
  let cleanPath = decodeURIComponent((urlPath || '/').split('?')[0])
  if (cleanPath === '/' || cleanPath === '') {
    cleanPath = '/index.html'
  }
  const normalized = path.normalize(cleanPath).replace(/^(\.\.[/\\])+/, '')
  const fullPath = path.join(distDir, normalized)
  if (!fullPath.startsWith(distDir)) {
    return null
  }
  if (existsSync(fullPath) && statSync(fullPath).isDirectory()) {
    const idx = path.join(fullPath, 'index.html')
    return existsSync(idx) ? idx : null
  }
  return existsSync(fullPath) ? fullPath : null
}

function createStaticServer() {
  return http.createServer((req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end('Method Not Allowed')
      return
    }

    const filePath = resolveSafePath(req.url || '/')
    if (!filePath) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end('404 Not Found')
      return
    }

    const ext = path.extname(filePath).toLowerCase()
    const contentType = MIME_TYPES[ext] || 'application/octet-stream'
    const stat = statSync(filePath)
    res.writeHead(200, {
      'Content-Type': contentType,
      'Content-Length': stat.size,
      'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600',
    })

    if (req.method === 'HEAD') {
      res.end()
      return
    }

    const stream = createReadStream(filePath)
    stream.on('error', () => {
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' })
      }
      res.end('Internal Server Error')
    })
    stream.pipe(res)
  })
}

function listenWithFallback(port, attempt = 0) {
  const server = createStaticServer()
  server.once('error', (err) => {
    if (err && err.code === 'EADDRINUSE' && attempt < MAX_PORT_TRIES) {
      listenWithFallback(port + 1, attempt + 1)
      return
    }
    console.error(`[offline-preview] 启动失败: ${err?.message || err}`)
    process.exit(1)
  })

  server.listen(port, HOST, () => {
    const baseUrl = `http://${HOST}:${port}`
    console.log('==============================================================')
    console.log(' 100 L 脱酸数字孪生 · 本地离线预览服务已启动 (纯静态 dist/)')
    console.log(`  主界面地址 : ${baseUrl}/`)
    console.log(`  离线诊断页 : ${baseUrl}/check.html`)
    if (port !== BASE_PORT) {
      console.log(`  端口提示   : 默认端口 ${BASE_PORT} 被占用，已自动切换至 ${port}`)
    }
    console.log('  按 Ctrl+C 停止服务')
    console.log('==============================================================')
  })
}

listenWithFallback(BASE_PORT)
