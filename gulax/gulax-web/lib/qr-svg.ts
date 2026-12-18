/**
 * Self-contained ISO/IEC 18004 Byte-Mode QR Code SVG generator (Error Correction Level L, Versions 1–6).
 * Zero external dependencies — used for printable TIRA Cover Note Verification QR codes.
 */

// [version]: [size, totalCodewords, ecCodewordsPerBlock, numBlocks]
const VERSION_TABLE: Record<number, [number, number, number, number]> = {
  1: [21, 26, 7, 1],
  2: [25, 44, 10, 1],
  3: [29, 70, 15, 1],
  4: [33, 100, 20, 1],
  5: [37, 134, 26, 1],
  6: [41, 172, 18, 2],
}

const ALIGNMENT_POS: Record<number, number[]> = {
  1: [],
  2: [6, 18],
  3: [6, 22],
  4: [6, 26],
  5: [6, 30],
  6: [6, 34],
}

// Precomputed 15-bit BCH format info for Level L (01) with masks 0..7
const FORMAT_BITS_L = [0x77c4, 0x72f3, 0x7daa, 0x789d, 0x662f, 0x6318, 0x6c41, 0x6976]

function gfMul(a: number, b: number, exp: Uint8Array, log: Uint8Array): number {
  if (a === 0 || b === 0) return 0
  return exp[log[a] + log[b]]
}

function reedSolomon(data: number[], ecLen: number): number[] {
  const exp = new Uint8Array(512)
  const log = new Uint8Array(256)
  let x = 1
  for (let i = 0; i < 255; i++) {
    exp[i] = x
    log[x] = i
    x <<= 1
    if (x & 0x100) x ^= 0x11d
  }
  for (let i = 255; i < 512; i++) exp[i] = exp[i - 255]

  let gen = [1]
  for (let i = 0; i < ecLen; i++) {
    const next = new Array<number>(gen.length + 1).fill(0)
    const root = exp[i]
    for (let j = 0; j < gen.length; j++) {
      next[j] ^= gen[j]
      next[j + 1] ^= gfMul(gen[j], root, exp, log)
    }
    gen = next
  }

  const rem = new Array<number>(ecLen).fill(0)
  for (const byte of data) {
    const factor = byte ^ rem[0]
    rem.shift()
    rem.push(0)
    for (let i = 0; i < ecLen; i++) {
      rem[i] ^= gfMul(gen[i + 1], factor, exp, log)
    }
  }
  return rem
}

export function renderQrSvg(text: string, sizePx = 132): string {
  const bytes = Array.from(new TextEncoder().encode(text))
  let ver = 1
  while (ver <= 6) {
    const [, total, ec, blocks] = VERSION_TABLE[ver]
    const dataCap = total - ec * blocks
    // 4-bit mode + 8-bit length + bytes + 1 byte margin
    if (bytes.length + 2 <= dataCap) break
    ver++
  }
  if (ver > 6) ver = 6

  const [dim, totalCw, ecCw, blocks] = VERSION_TABLE[ver]
  const dataCap = totalCw - ecCw * blocks
  const payload = bytes.slice(0, dataCap - 2)

  const bits: number[] = []
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1)
  }

  pushBits(0b0100, 4) // Byte mode
  pushBits(payload.length, 8)
  for (const b of payload) pushBits(b, 8)
  pushBits(0, Math.min(4, dataCap * 8 - bits.length))
  while (bits.length % 8 !== 0) bits.push(0)

  const dataCw: number[] = []
  for (let i = 0; i < bits.length; i += 8) {
    let b = 0
    for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j]
    dataCw.push(b)
  }
  let padToggle = 0
  while (dataCw.length < dataCap) {
    dataCw.push(padToggle % 2 === 0 ? 0xec : 0x11)
    padToggle++
  }

  // Split into blocks and interleave
  const blockLen = Math.floor(dataCap / blocks)
  const dataBlocks: number[][] = []
  const ecBlocks: number[][] = []
  let offset = 0
  for (let b = 0; b < blocks; b++) {
    const slice = dataCw.slice(offset, offset + blockLen)
    offset += blockLen
    dataBlocks.push(slice)
    ecBlocks.push(reedSolomon(slice, ecCw))
  }

  const finalCw: number[] = []
  for (let i = 0; i < blockLen; i++) {
    for (let b = 0; b < blocks; b++) finalCw.push(dataBlocks[b][i])
  }
  for (let i = 0; i < ecCw; i++) {
    for (let b = 0; b < blocks; b++) finalCw.push(ecBlocks[b][i])
  }

  const grid: (number | null)[][] = Array.from({ length: dim }, () => new Array<number | null>(dim).fill(null))
  const reserved: boolean[][] = Array.from({ length: dim }, () => new Array<boolean>(dim).fill(false))

  const setFixed = (r: number, c: number, v: number) => {
    if (r >= 0 && r < dim && c >= 0 && c < dim) {
      grid[r][c] = v
      reserved[r][c] = true
    }
  }

  const placeFinder = (tr: number, tc: number) => {
    for (let r = -1; r <= 7; r++) {
      for (let c = -1; c <= 7; c++) {
        const on =
          r >= 0 &&
          r <= 6 &&
          c >= 0 &&
          c <= 6 &&
          (r === 0 || r === 6 || c === 0 || c === 6 || (r >= 2 && r <= 4 && c >= 2 && c <= 4))
        setFixed(tr + r, tc + c, on ? 1 : 0)
      }
    }
  }

  placeFinder(0, 0)
  placeFinder(0, dim - 7)
  placeFinder(dim - 7, 0)

  for (let i = 8; i < dim - 8; i++) {
    if (!reserved[6][i]) setFixed(6, i, i % 2 === 0 ? 1 : 0)
    if (!reserved[i][6]) setFixed(i, 6, i % 2 === 0 ? 1 : 0)
  }

  const aligns = ALIGNMENT_POS[ver]
  for (const ar of aligns) {
    for (const ac of aligns) {
      if (reserved[ar][ac]) continue
      for (let r = -2; r <= 2; r++) {
        for (let c = -2; c <= 2; c++) {
          const on = Math.max(Math.abs(r), Math.abs(c)) !== 1
          setFixed(ar + r, ac + c, on ? 1 : 0)
        }
      }
    }
  }

  // Reserve format bits & dark module
  for (let i = 0; i < 9; i++) {
    if (i !== 6) {
      reserved[8][i] = true
      reserved[i][8] = true
    }
  }
  for (let i = 0; i < 8; i++) {
    reserved[8][dim - 1 - i] = true
    reserved[dim - 1 - i][8] = true
  }
  setFixed(dim - 8, 8, 1)

  // Place data bits with Mask 0: (r + c) % 2 === 0
  let bitIdx = 0
  const totalBits = finalCw.length * 8
  let upward = true
  for (let col = dim - 1; col >= 1; col -= 2) {
    if (col === 6) col--
    for (let step = 0; step < dim; step++) {
      const r = upward ? dim - 1 - step : step
      for (let dx = 0; dx < 2; dx++) {
        const c = col - dx
        if (reserved[r][c]) continue
        let bit = 0
        if (bitIdx < totalBits) {
          bit = (finalCw[bitIdx >> 3] >> (7 - (bitIdx & 7))) & 1
          bitIdx++
        }
        if ((r + c) % 2 === 0) bit ^= 1
        grid[r][c] = bit
      }
    }
    upward = !upward
  }

  // Write format info for Mask 0
  const fmt = FORMAT_BITS_L[0]
  const fmtCoordsA: [number, number][] = [
    [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
    [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8],
  ]
  for (let i = 0; i < 15; i++) {
    const bit = (fmt >> (14 - i)) & 1
    const [r, c] = fmtCoordsA[i]
    grid[r][c] = bit
    if (i < 7) grid[dim - 1 - i][8] = bit
    else grid[8][dim - 15 + i] = bit
  }

  const margin = 2
  const view = dim + margin * 2
  let paths = ""
  for (let r = 0; r < dim; r++) {
    for (let c = 0; c < dim; c++) {
      if (grid[r][c]) paths += `M${c + margin} ${r + margin}h1v1h-1z`
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${sizePx}" height="${sizePx}" viewBox="0 0 ${view} ${view}" shape-rendering="crispEdges"><rect width="${view}" height="${view}" fill="#fff"/><path d="${paths}" fill="#000"/></svg>`
}
