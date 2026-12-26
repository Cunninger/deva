/**
 * 生成应用图标（零第三方依赖）：
 * 以 build/icon-source.png（1024×1024 曜石磨砂风翼母版）为源图，使用内置 zlib 解码并做双线性超采样裁剪：
 * - build/icon.png（1024，满幅圆角）
 * - build/icon.ico（16~256 多尺寸，供 Windows）
 * - build/icon-mac.png（1024，按 macOS 图标网格四周留透明边距，electron-builder 转 icns）
 * - build/icons/{16..1024}x{size}.png（供 Linux 各尺寸图标主题）
 * - src/mobile/public/{apple-touch-icon,icon-192,icon-512,icon-maskable-512}.png（供移动端 PWA）
 *
 * 用法：node scripts/gen-icon.mjs   （在 apps/desktop 下）
 */
import { deflateSync, inflateSync } from 'zlib'
import { readFileSync, writeFileSync } from 'fs'
import { fileURLToPath } from 'url'
import { dirname, join } from 'path'

const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'build')
const ICONS_DIR = join(OUT, 'icons')
const MOBILE_PUBLIC = join(OUT, '..', 'src', 'mobile', 'public')

const BG_R = 224 // 满幅圆角方形底板圆角（1024 画布坐标）
// macOS 图标网格：1024 画布内底板 824×824 居中（四周各留 100 透明边距）、圆角 185。
const MAC_GRID = { pad: 100, r: 185 }

// ── 极简 PNG 解码器（支持 8-bit 非隔行 RGB / RGBA）────────────────────────
function paeth(a, b, c) {
  const p = a + b - c
  const pa = Math.abs(p - a)
  const pb = Math.abs(p - b)
  const pc = Math.abs(p - c)
  if (pa <= pb && pa <= pc) return a
  if (pb <= pc) return b
  return c
}

function decodePng(buf) {
  const sig = [137, 80, 78, 71, 13, 10, 26, 10]
  for (let i = 0; i < 8; i++) {
    if (buf[i] !== sig[i]) throw new Error('Invalid PNG signature')
  }
  let offset = 8
  let width = 0
  let height = 0
  let bitDepth = 0
  let colorType = 0
  let interlace = 0
  const idatParts = []

  while (offset < buf.length) {
    const len = buf.readUInt32BE(offset)
    const type = buf.toString('ascii', offset + 4, offset + 8)
    const data = buf.subarray(offset + 8, offset + 8 + len)
    offset += 12 + len
    if (type === 'IHDR') {
      width = data.readUInt32BE(0)
      height = data.readUInt32BE(4)
      bitDepth = data[8]
      colorType = data[9]
      interlace = data[12]
    } else if (type === 'IDAT') {
      idatParts.push(data)
    } else if (type === 'IEND') {
      break
    }
  }

  if (bitDepth !== 8 || interlace !== 0 || (colorType !== 2 && colorType !== 6)) {
    throw new Error(`Unsupported PNG format: bitDepth=${bitDepth}, colorType=${colorType}, interlace=${interlace}`)
  }

  const bpp = colorType === 6 ? 4 : 3
  const stride = width * bpp
  const raw = inflateSync(Buffer.concat(idatParts))
  const out = new Uint8Array(width * height * bpp)

  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]
    const rowStart = y * (stride + 1) + 1
    const dstStart = y * stride
    for (let x = 0; x < stride; x++) {
      const v = raw[rowStart + x]
      const a = x >= bpp ? out[dstStart + x - bpp] : 0
      const b = y > 0 ? out[dstStart - stride + x] : 0
      const c = y > 0 && x >= bpp ? out[dstStart - stride + x - bpp] : 0
      let u = v
      if (filter === 1) u = (v + a) & 255
      else if (filter === 2) u = (v + b) & 255
      else if (filter === 3) u = (v + ((a + b) >>> 1)) & 255
      else if (filter === 4) u = (v + paeth(a, b, c)) & 255
      else if (filter !== 0) throw new Error(`Unknown PNG filter: ${filter}`)
      out[dstStart + x] = u
    }
  }

  return { width, height, bpp, data: out }
}

const SRC = decodePng(readFileSync(join(OUT, 'icon-source.png')))

function sampleSource(x, y) {
  const sx = Math.min(Math.max(x, 0), SRC.width - 1)
  const sy = Math.min(Math.max(y, 0), SRC.height - 1)
  const x0 = Math.floor(sx)
  const y0 = Math.floor(sy)
  const x1 = Math.min(x0 + 1, SRC.width - 1)
  const y1 = Math.min(y0 + 1, SRC.height - 1)
  const fx = sx - x0
  const fy = sy - y0
  const { bpp, width, data } = SRC
  const i00 = (y0 * width + x0) * bpp
  const i10 = (y0 * width + x1) * bpp
  const i01 = (y1 * width + x0) * bpp
  const i11 = (y1 * width + x1) * bpp
  const w00 = (1 - fx) * (1 - fy)
  const w10 = fx * (1 - fy)
  const w01 = (1 - fx) * fy
  const w11 = fx * fy
  return [
    data[i00] * w00 + data[i10] * w10 + data[i01] * w01 + data[i11] * w11,
    data[i00 + 1] * w00 + data[i10 + 1] * w10 + data[i01 + 1] * w01 + data[i11 + 1] * w11,
    data[i00 + 2] * w00 + data[i10 + 2] * w10 + data[i01 + 2] * w01 + data[i11 + 2] * w11
  ]
}

function inBg(x, y, r = BG_R) {
  const cx = Math.min(Math.max(x, r), 1024 - r)
  const cy = Math.min(Math.max(y, r), 1024 - r)
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r
}

/**
 * 从 icon-source.png 超采样渲染指定尺寸 PNG 像素缓冲区。
 * pad：四周留白（1024 坐标）；fullBleed：为 true 时不切圆角且边缘像素无缝外延（供 iOS / maskable）。
 */
function render(size, ss = 2, { pad = 0, r = BG_R, fullBleed = false } = {}) {
  const px = new Uint8Array(size * size * 4)
  const k = 1024 / size
  const n = ss * ss
  const s = (1024 - 2 * pad) / 1024
  const toLogo = (v) => (v * k - pad) / s
  const logoR = r / s
  const scaleX = SRC.width / 1024
  const scaleY = SRC.height / 1024

  for (let py = 0; py < size; py++) {
    for (let pxl = 0; pxl < size; pxl++) {
      let bgCov = 0
      let rSum = 0
      let gSum = 0
      let bSum = 0
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const lx = toLogo(pxl + (sx + 0.5) / ss)
          const ly = toLogo(py + (sy + 0.5) / ss)
          if (fullBleed || inBg(lx, ly, logoR)) {
            bgCov++
            const [cr, cg, cb] = sampleSource(lx * scaleX, ly * scaleY)
            rSum += cr
            gSum += cg
            bSum += cb
          }
        }
      }
      if (!bgCov) continue
      const i = (py * size + pxl) * 4
      px[i] = Math.round(rSum / bgCov)
      px[i + 1] = Math.round(gSum / bgCov)
      px[i + 2] = Math.round(bSum / bgCov)
      px[i + 3] = Math.round((bgCov / n) * 255)
    }
  }
  return px
}

// ── PNG / ICO 编码 ─────────────────────────────────────────────────────────
const CRC = new Uint32Array(256).map((_, n) => {
  let c = n
  for (let j = 0; j < 8; j++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
function crc32(buf) {
  let c = 0xffffffff
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
function chunk(type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([len, body, crc])
}
function png(size, rgba) {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8
  ihdr[9] = 6
  const stride = size * 4
  const raw = Buffer.alloc((stride + 1) * size)
  for (let y = 0; y < size; y++) Buffer.from(rgba.buffer, y * stride, stride).copy(raw, y * (stride + 1) + 1)
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ])
}
function ico(frames) {
  const head = Buffer.alloc(6 + 16 * frames.length)
  head.writeUInt16LE(0, 0)
  head.writeUInt16LE(1, 2)
  head.writeUInt16LE(frames.length, 4)
  let offset = head.length
  frames.forEach(({ size, data }, i) => {
    const e = 6 + i * 16
    head[e] = size >= 256 ? 0 : size
    head[e + 1] = size >= 256 ? 0 : size
    head.writeUInt16LE(1, e + 4)
    head.writeUInt16LE(32, e + 6)
    head.writeUInt32LE(data.length, e + 8)
    head.writeUInt32LE(offset, e + 12)
    offset += data.length
  })
  return Buffer.concat([head, ...frames.map((f) => f.data)])
}

// ── 输出 ───────────────────────────────────────────────────────────────────
writeFileSync(join(OUT, 'icon.png'), png(1024, render(1024, 2)))
const frames = [16, 24, 32, 48, 64, 128, 256].map((size) => ({
  size,
  data: png(size, render(size, size <= 64 ? 6 : 3))
}))
writeFileSync(join(OUT, 'icon.ico'), ico(frames))
writeFileSync(join(OUT, 'icon-mac.png'), png(1024, render(1024, 2, MAC_GRID)))

for (const size of [16, 24, 32, 48, 64, 128, 256, 512, 1024]) {
  writeFileSync(join(ICONS_DIR, `${size}x${size}.png`), png(size, render(size, size <= 64 ? 6 : 2)))
}
writeFileSync(join(MOBILE_PUBLIC, 'apple-touch-icon.png'), png(180, render(180, 4, { pad: 24, fullBleed: true })))
writeFileSync(join(MOBILE_PUBLIC, 'icon-192.png'), png(192, render(192, 4)))
writeFileSync(join(MOBILE_PUBLIC, 'icon-512.png'), png(512, render(512, 3)))
writeFileSync(join(MOBILE_PUBLIC, 'icon-maskable-512.png'), png(512, render(512, 3, { pad: 76, fullBleed: true })))
console.log('generated desktop icons (png/ico/mac/linux) and mobile PWA icons from icon-source.png')
