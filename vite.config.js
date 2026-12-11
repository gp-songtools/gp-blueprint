import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { deflateRawSync } from 'node:zlib'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const CRC_TABLE = (() => {
  const t = new Uint32Array(256)
  for (let i = 0; i < 256; i++) {
    let c = i
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
    t[i] = c >>> 0
  }
  return t
})()

function crc32(bytes) {
  let c = 0xffffffff
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

// Minimal standards-compliant ZIP builder (DEFLATE, UTF-8 filenames) so every
// build ships an up-to-date extension archive without extra dependencies.
function buildZip(entries) {
  const enc = new TextEncoder()
  const localParts = []
  const centralParts = []
  let offset = 0

  for (const { name, data } of entries) {
    const nameBytes = enc.encode(name)
    const raw = data instanceof Uint8Array ? data : new Uint8Array(data)
    const compressed = new Uint8Array(deflateRawSync(raw))
    const crc = crc32(raw)

    const lh = new Uint8Array(30 + nameBytes.length)
    const lv = new DataView(lh.buffer)
    lv.setUint32(0, 0x04034b50, true) // local file header
    lv.setUint16(4, 20, true)         // version needed (2.0)
    lv.setUint16(6, 0x0800, true)     // UTF-8 filename flag
    lv.setUint16(8, 8, true)          // compression: DEFLATE
    lv.setUint32(14, crc, true)
    lv.setUint32(18, compressed.length, true)
    lv.setUint32(22, raw.length, true)
    lv.setUint16(26, nameBytes.length, true)
    lh.set(nameBytes, 30)
    localParts.push(lh, compressed)

    const ch = new Uint8Array(46 + nameBytes.length)
    const cv = new DataView(ch.buffer)
    cv.setUint32(0, 0x02014b50, true) // central directory header
    cv.setUint16(4, 20, true)         // version made by
    cv.setUint16(6, 20, true)         // version needed
    cv.setUint16(8, 0x0800, true)     // UTF-8 filename flag
    cv.setUint16(10, 8, true)         // compression: DEFLATE
    cv.setUint32(16, crc, true)
    cv.setUint32(20, compressed.length, true)
    cv.setUint32(24, raw.length, true)
    cv.setUint16(28, nameBytes.length, true)
    cv.setUint32(42, offset, true)    // relative offset of local header
    ch.set(nameBytes, 46)
    centralParts.push(ch)

    offset += lh.length + compressed.length
  }

  const centralSize = centralParts.reduce((a, b) => a + b.length, 0)
  const eocd = new Uint8Array(22)
  const ev = new DataView(eocd.buffer)
  ev.setUint32(0, 0x06054b50, true) // end of central directory
  ev.setUint16(8, entries.length, true)
  ev.setUint16(10, entries.length, true)
  ev.setUint32(12, centralSize, true)
  ev.setUint32(16, offset, true)

  const total = offset + centralSize + eocd.length
  const out = new Uint8Array(total)
  let pos = 0
  for (const part of [...localParts, ...centralParts, eocd]) {
    out.set(part, pos)
    pos += part.length
  }
  return out
}

function buildExtensionZip() {
  const files = readdirSync('extension', { withFileTypes: true })
    .filter((d) => d.isFile() && !d.name.startsWith('.'))
    .map((d) => ({
      name: `gp-blueprint-companion/${d.name}`,
      data: readFileSync(join('extension', d.name)),
    }))
    .sort((a, b) => a.name.localeCompare(b.name))
  return buildZip(files)
}

// Ship CHANGELOG.md beside public/changelog.html, which renders it.
const changelog = {
  name: 'copy-changelog',
  generateBundle() {
    this.emitFile({ type: 'asset', fileName: 'CHANGELOG.md', source: readFileSync('CHANGELOG.md', 'utf8') })
  },
}

// Package extension/ into a downloadable zip alongside the site on every build.
const companionExtension = {
  name: 'package-companion-extension',
  generateBundle() {
    this.emitFile({ type: 'asset', fileName: 'gp-blueprint-companion.zip', source: buildExtensionZip() })
  },
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      if (req.url?.endsWith('/gp-blueprint-companion.zip')) {
        const zip = buildExtensionZip()
        res.setHeader('Content-Type', 'application/zip')
        res.setHeader('Content-Disposition', 'attachment; filename="gp-blueprint-companion.zip"')
        res.end(zip)
        return
      }
      next()
    })
  },
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss(), changelog, companionExtension],
  base: '/gp-blueprint/', // must match your repo name
})
