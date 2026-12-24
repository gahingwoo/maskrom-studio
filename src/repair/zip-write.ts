// Writes a zip (woa/zip.ts reads them).
import { crc32 } from '../woa/gpt';
import type { ZipEntry } from '../woa/zip';

async function deflate(d: Uint8Array): Promise<Uint8Array> {
  const s = new Blob([d as unknown as ArrayBuffer]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(s).arrayBuffer());
}

export async function zip(files: ZipEntry[], now = new Date()): Promise<Uint8Array> {
  const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  const parts: Uint8Array[] = [], central: Uint8Array[] = [];
  let at = 0;
  for (const f of files) {
    const name = new TextEncoder().encode(f.path);
    const packed = await deflate(f.data);
    const h = new Uint8Array(30 + name.length), c = new Uint8Array(46 + name.length);
    const common = (v: DataView, o: number) => {
      v.setUint16(o, 20, true); v.setUint16(o + 2, 0x800, true); v.setUint16(o + 4, 8, true);
      v.setUint16(o + 6, time, true); v.setUint16(o + 8, date, true); v.setUint32(o + 10, crc32(f.data), true);
      v.setUint32(o + 14, packed.length, true); v.setUint32(o + 18, f.data.length, true); v.setUint16(o + 22, name.length, true);
    };
    const hv = new DataView(h.buffer), cv = new DataView(c.buffer);
    hv.setUint32(0, 0x04034b50, true); common(hv, 4); h.set(name, 30);
    cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 20, true); common(cv, 6); cv.setUint32(42, at, true); c.set(name, 46);
    parts.push(h, packed); central.push(c);
    at += h.length + packed.length;
  }
  const size = central.reduce((n, c) => n + c.length, 0);
  const end = new Uint8Array(22), v = new DataView(end.buffer);
  v.setUint32(0, 0x06054b50, true); v.setUint16(8, files.length, true); v.setUint16(10, files.length, true);
  v.setUint32(12, size, true); v.setUint32(16, at, true);
  const all = [...parts, ...central, end];
  const out = new Uint8Array(at + size + 22);
  let p = 0;
  for (const x of all) { out.set(x, p); p += x.length; }
  return out;
}
