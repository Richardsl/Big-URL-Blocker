/**
 * generate-icons.js
 * Generates PNG icons for the Big URL Blocker addon.
 * Uses only Node.js built-ins (zlib, fs) — no npm dependencies.
 *
 * Run once:  node generate-icons.js
 *
 * Output:
 *   icons/icon-16.png
 *   icons/icon-32.png
 *   icons/icon-48.png
 *   icons/icon-96.png
 *
 * Design: dark navy background (#1e2a4a), white shield outline with
 * a diagonal "no" slash — classic block / shield symbol.
 */

"use strict";

const zlib = require("zlib");
const fs   = require("fs");
const path = require("path");

/* ── PNG encoder (pure Node, no deps) ──────────────────────────────────────── */

function makePNG(width, height, pixelFn) {
  // pixelFn(x, y) → [R, G, B, A]

  // Build raw scanlines: each row is 1 (filter byte=0) + width*4 bytes
  const scanlines = Buffer.alloc((1 + width * 4) * height, 0);
  for (let y = 0; y < height; y++) {
    const rowOffset = y * (1 + width * 4);
    scanlines[rowOffset] = 0; // filter byte: None
    for (let x = 0; x < width; x++) {
      const [r, g, b, a] = pixelFn(x, y);
      const px = rowOffset + 1 + x * 4;
      scanlines[px]     = r;
      scanlines[px + 1] = g;
      scanlines[px + 2] = b;
      scanlines[px + 3] = a;
    }
  }

  const idatData    = zlib.deflateSync(scanlines, { level: 9 });
  const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  function chunk(type, data) {
    const typeBytes = Buffer.from(type, "ascii");
    const lenBuf    = Buffer.alloc(4);
    lenBuf.writeUInt32BE(data.length, 0);
    const crcData   = Buffer.concat([typeBytes, data]);
    const crc       = crc32(crcData);
    const crcBuf    = Buffer.alloc(4);
    crcBuf.writeInt32BE(crc, 0);
    return Buffer.concat([lenBuf, typeBytes, data, crcBuf]);
  }

  const ihdrData = Buffer.alloc(13);
  ihdrData.writeUInt32BE(width,  0);
  ihdrData.writeUInt32BE(height, 4);
  ihdrData[8]  = 8;  // bit depth
  ihdrData[9]  = 6;  // color type: RGBA
  ihdrData[10] = 0;  // compression
  ihdrData[11] = 0;  // filter
  ihdrData[12] = 0;  // interlace

  return Buffer.concat([
    pngSignature,
    chunk("IHDR", ihdrData),
    chunk("IDAT", idatData),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/* ── CRC32 (required by PNG spec) ───────────────────────────────────────────── */

const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    }
    t[n] = c;
  }
  return t;
})();

function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ -1) | 0;
}

/* ── Icon drawing function ──────────────────────────────────────────────────── */

/**
 * Returns [R, G, B, A] for each pixel.
 * Design:
 *  - Background: dark navy  #1e2a4a
 *  - Shape: white shield with a red diagonal slash (no-entry style)
 */
function iconPixel(x, y, size) {
  const cx = size / 2;
  const cy = size / 2;
  const r  = size / 2;

  // Normalized coords in [-1, 1]
  const nx = (x - cx) / (r * 0.9);
  const ny = (y - cy) / (r * 0.9);

  // Background color
  const bg = [0x1e, 0x2a, 0x4a, 255];

  // Anti-alias helper: smoothstep
  const smoothstep = (edge0, edge1, t) => {
    const v = Math.max(0, Math.min(1, (t - edge0) / (edge1 - edge0)));
    return v * v * (3 - 2 * v);
  };

  // ── Shield shape ──
  // Simple shield: upper half is rectangle, lower half narrows to a point
  const shieldW = 0.72;
  const shieldH = 0.88;
  const tipY    = 1.05; // tip of shield

  let inShield = false;
  if (ny < 0.28) {
    // Upper rectangular portion
    inShield = Math.abs(nx) < shieldW / 2 && ny > -shieldH / 2;
  } else {
    // Lower tapered portion: linear taper from full width at ny=0.28 to 0 at ny=tipY
    const taper = 1 - (ny - 0.28) / (tipY - 0.28);
    inShield = Math.abs(nx) < (shieldW / 2) * taper && ny < tipY;
  }

  if (!inShield) return bg;

  // ── Red diagonal slash ──
  // Slash from top-right to bottom-left of shield interior
  // Perpendicular distance from line nx = -ny (i.e. nx + ny = 0)
  const slashThickness = 0.20;
  const slashDist      = Math.abs(nx + ny * 0.6) / Math.sqrt(1 + 0.6 * 0.6);
  const inSlash        = slashDist < slashThickness / 2;

  if (inSlash) {
    return [0xc0, 0x39, 0x2b, 255]; // red #c0392b
  }

  // Shield interior: white
  return [255, 255, 255, 255];
}

/* ── Generate & write icons ─────────────────────────────────────────────────── */

const sizes = [16, 32, 48, 96];
const outDir = path.join(__dirname, "icons");

if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });

for (const size of sizes) {
  const png  = makePNG(size, size, (x, y) => iconPixel(x, y, size));
  const file = path.join(outDir, `icon-${size}.png`);
  fs.writeFileSync(file, png);
  console.log(`Written: ${file}  (${png.length} bytes)`);
}

console.log("Done.");
