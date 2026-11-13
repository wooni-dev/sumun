// [CORE-1] 빌드에 필요한 icons/icon.ico(32x32 단색 PNG를 담은 ICO)를 만든다. 한 번 실행해 결과를 커밋한다.
// 실행: node scripts/probe/core1-icon.mjs   (scripts/probe/core1-review/run-tauri.mjs의 icons()와 같은 방식)
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const dir = path.join(ROOT, 'icons');
mkdirSync(dir, { recursive: true });
const w = 32;
const rows = [];
for (let y = 0; y < w; y++) {
  rows.push(Buffer.from([0]));
  const row = Buffer.alloc(w * 4);
  for (let x = 0; x < w; x++) row.set([0x2b, 0x6c, 0xb0, 0xff], x * 4);
  rows.push(row);
}
const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(w, 4); ihdr[8] = 8; ihdr[9] = 6;
const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))]);
const h = Buffer.alloc(22); h.writeUInt16LE(0, 0); h.writeUInt16LE(1, 2); h.writeUInt16LE(1, 4);
h[6] = w; h[7] = w; h.writeUInt16LE(1, 10); h.writeUInt16LE(32, 12); h.writeUInt32LE(png.length, 14); h.writeUInt32LE(22, 18);
writeFileSync(path.join(dir, 'icon.ico'), Buffer.concat([h, png]));
console.log(`icons/icon.ico ${22 + png.length} bytes`);
