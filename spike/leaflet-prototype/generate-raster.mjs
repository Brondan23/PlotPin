/**
 * Disposable raster generator for the G4 spike (pp-00002).
 *
 * Generates a real, full 8000x6000 px grayscale PNG (no tiling) with a
 * deterministic grid pattern, using only node:zlib. The aggressive
 * pattern compresses to ~0.2 MB; browsers still decode the full
 * 48 MP image, which is exactly the raster cost under measurement.
 *
 * Output is generated, never committed (see .gitignore in this dir).
 * Usage: node generate-raster.mjs [output-path]
 */
import { deflateSync } from 'node:zlib';
import { writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const RASTER_WIDTH = 8000;
export const RASTER_HEIGHT = 6000;

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

export function generateRasterPng(width = RASTER_WIDTH, height = RASTER_HEIGHT) {
  const rows = [];
  for (let y = 0; y < height; y++) {
    const row = Buffer.alloc(width + 1); // filter byte 0 + grayscale pixels
    row[0] = 0;
    const horizontalGridLine = y % 500 === 0;
    for (let x = 0; x < width; x++) {
      row[x + 1] = horizontalGridLine || x % 500 === 0 ? 80 : 240;
    }
    rows.push(row);
  }
  const raw = Buffer.concat(rows);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 0; // color type 0 (grayscale)
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 6 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const invokedAsScript =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (invokedAsScript) {
  const here = dirname(fileURLToPath(import.meta.url));
  const out = resolve(process.argv[2] ?? `${here}/raster-8000x6000.png`);
  const png = generateRasterPng();
  writeFileSync(out, png);
  console.log(`raster ${RASTER_WIDTH}x${RASTER_HEIGHT} -> ${out} (${(png.length / 1024).toFixed(0)} KiB PNG, 48 MP decoded)`);
}
