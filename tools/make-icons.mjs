// Genererer PNG-ikoner uten avhengigheter: mørk bakgrunn, rosa blob med øyne.
import { deflateSync } from 'node:zlib';
import { writeFileSync } from 'node:fs';
const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = b => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
function png(size) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const s = size / 512;
  const circ = (x, y, cx, cy, r) => Math.max(0, Math.min(1, r - Math.hypot(x - cx, y - cy) + 0.5));
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const X = x / s, Y = y / s;
      let col = [16, 20, 42];
      const mix = (c, a) => { col = col.map((v, i) => v + (c[i] - v) * a); };
      mix([200, 40, 110], circ(X, Y, 256, 270, 196));
      mix([255, 79, 154], circ(X, Y, 256, 270, 180));
      mix([255, 150, 195], circ(X, Y, 190, 190, 34) * 0.6);
      mix([255, 255, 255], circ(X, Y, 210, 260, 42));
      mix([255, 255, 255], circ(X, Y, 310, 260, 42));
      mix([16, 20, 42], circ(X, Y, 220, 268, 20));
      mix([16, 20, 42], circ(X, Y, 320, 268, 20));
      const o = y * (size * 4 + 1) + 1 + x * 4;
      raw[o] = col[0]; raw[o + 1] = col[1]; raw[o + 2] = col[2]; raw[o + 3] = 255;
    }
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
for (const n of [180, 192, 512]) writeFileSync(new URL(`../icon-${n}.png`, import.meta.url), png(n));
