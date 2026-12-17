/**
 * Deterministic F2 raster for the browser bench (pp-00049).
 *
 * A full-size grayscale PNG with a fixed grid pattern, built with `node:zlib` only.
 * The pattern compresses well, but the browser still decodes every pixel of the
 * declared 8000×6000 Map, which is the raster cost the frame path has to live with.
 * Generated on each run and never committed.
 */
import { deflateSync } from 'node:zlib';

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc = (CRC_TABLE[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const typeBytes = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBytes, data])), 0);
  return Buffer.concat([length, typeBytes, data, crc]);
}

const GRID_SPACING_PX = 500;
const LINE_GRAY = 80;
const FILL_GRAY = 240;

/** A `width`×`height` grayscale PNG (8-bit, one channel) with a grid pattern. */
export function generateGridPng(width: number, height: number): Buffer {
  const scanlineBytes = width + 1; // one filter byte, then one byte per pixel
  const raw = Buffer.alloc(scanlineBytes * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * scanlineBytes;
    const onHorizontalLine = y % GRID_SPACING_PX === 0;
    for (let x = 0; x < width; x++) {
      const onVerticalLine = x % GRID_SPACING_PX === 0;
      raw[rowStart + 1 + x] = onHorizontalLine || onVerticalLine ? LINE_GRAY : FILL_GRAY;
    }
  }

  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bit depth
  header[9] = 0; // colour type: grayscale
  header[10] = 0; // compression method
  header[11] = 0; // filter method
  header[12] = 0; // no interlace

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(raw, { level: 6 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}
