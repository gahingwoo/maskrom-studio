// A stand-in for Armbian's servers, for the test of the whole app
// (scripts/electron-windows-dual-boot-e2e.mjs): the image index, the
// redirector's .sha and .asc, and the .img.xz itself, signed with a key made
// here, which the app is told to take (WOA_IMAGER_TEST_ARMBIAN). The image is
// as large as a real one: mostly zeros, with random data at the start, past
// 4 GiB and at the end of its root file system.
import { createHash, createSign, generateKeyPairSync, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createReadStream, createWriteStream, statSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Transform } from 'node:stream';
import { finished } from 'node:stream/promises';
import { ARMBIAN_INDEX, ARMBIAN_RESTORE, armbianRedirect } from '../src/woa/armbian-restore';
import { ATTR_LEGACY_BOOTABLE, fitLength, TYPE_LINUX_ROOT_ARM64 } from '../src/woa/armbian-hybrid';
import { buildGpt } from '../src/woa/gpt';
import { fitHeader } from './armbian-fixture';

const SECTOR = 512;
const ROOT_LBA = 32768;
const FIT_LBA = 16384;
const MiB = 1 << 20;

export interface BigImage {
  size: number;
  rootLba: number;
  rootBytes: number;
  /** The U-Boot FIT, whole sectors, as it must arrive in the firmware's slot. */
  fit: Uint8Array;
  /** Where the image is not zero, in order. */
  filled: Array<{ at: number; data: Uint8Array }>;
}

/** `rootBytes`: whole MiB. */
export function bigImage(rootBytes: number): BigImage {
  const rootSectors = rootBytes / SECTOR;
  const diskSectors = ROOT_LBA + rootSectors + 2048;
  const gpt = buildGpt({ diskSectors, diskGuid: 'd8d5f487-1251-4ec2-a557-f7e7889ee81e', keep: null,
    parts: [{ type: TYPE_LINUX_ROOT_ARM64, guid: '04fdd13a-19aa-4245-8b66-c02fafb5e121', firstLba: ROOT_LBA, lastLba: ROOT_LBA + rootSectors - 1, name: 'rootfs', attributes: ATTR_LEGACY_BOOTABLE }] });
  const head = fitHeader({ uboot: { offset: 0, size: 900000 }, 'atf-1': { offset: 900000, size: 200000 }, 'fdt-1': { offset: 1100000, size: 40000 } });
  const fit = new Uint8Array(randomBytes(Math.ceil(Number(fitLength(head)) / SECTOR) * SECTOR));
  fit.set(head);
  const sb = new Uint8Array(1024);
  sb.set([0x53, 0xef, 1], 0x38);
  sb.set(randomBytes(16), 0x68);
  sb.set(new TextEncoder().encode('armbi_root'), 0x78);
  const root = ROOT_LBA * SECTOR;
  const filled = [
    { at: 0, data: gpt.primary }, { at: FIT_LBA * SECTOR, data: fit }, { at: root + 1024, data: sb },
    { at: root + 16 * MiB, data: new Uint8Array(randomBytes(4 * MiB)) },
    // Across the 4 GiB line of the file, and up to the last byte of the root file system.
    ...(rootBytes > 4.25 * 1024 * MiB ? [{ at: 4096 * MiB - 2 * MiB + 512, data: new Uint8Array(randomBytes(4 * MiB)) }] : []),
    { at: root + rootBytes - 2 * MiB, data: new Uint8Array(randomBytes(2 * MiB)) },
    { at: gpt.backupStart * SECTOR, data: gpt.backup },
  ];
  return { size: diskSectors * SECTOR, rootLba: ROOT_LBA, rootBytes, fit, filled };
}

/** The image compressed into `path`. */
export async function writeXz(img: BigImage, path: string, compressor: Transform): Promise<void> {
  const out = createWriteStream(path);
  compressor.pipe(out);
  const put = async (b: Uint8Array) => { if (!compressor.write(b)) await once(compressor, 'drain'); };
  const zeros = Buffer.alloc(MiB);
  let at = 0;
  const skip = async (to: number) => { while (at < to) { const n = Math.min(MiB, to - at); await put(zeros.subarray(0, n)); at += n; } };
  for (const f of img.filled) { await skip(f.at); await put(f.data); at += f.data.length; }
  await skip(img.size);
  compressor.end();
  await finished(out);
}

// --- OpenPGP, as src/shared/openpgp.ts reads it: RSA, version 4, SHA-512 ---
const be = (n: number, bytes: number) => { const b = Buffer.alloc(bytes); b.writeUIntBE(n, 0, bytes); return b; };
const mpi = (b: Buffer) => { let i = 0; while (b[i] === 0) i++; const x = b.subarray(i); return Buffer.concat([be(x.length * 8 - Math.clz32(x[0]) + 24, 2), x]); };
const packet = (tag: number, body: Buffer) => Buffer.concat([Buffer.of(0x80 | (tag << 2) | 1), be(body.length, 2), body]);

export async function signed(path: string): Promise<{ asc: string; key: { fingerprint: string; packet: string }; sha256: string }> {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = publicKey.export({ format: 'jwk' });
  const now = Math.floor(Date.now() / 1000);
  const body = Buffer.concat([Buffer.of(4), be(now, 4), Buffer.of(1), mpi(Buffer.from(jwk.n!, 'base64url')), mpi(Buffer.from(jwk.e!, 'base64url'))]);
  const fingerprint = createHash('sha1').update(Buffer.of(0x99)).update(be(body.length, 2)).update(body).digest();
  const subpackets = Buffer.concat([Buffer.of(5, 2), be(now, 4), Buffer.of(22, 33, 4), fingerprint]);
  const hashed = Buffer.concat([Buffer.of(4, 0, 1, 10), be(subpackets.length, 2), subpackets]);
  const trailer = Buffer.concat([hashed, Buffer.of(4, 0xff), be(hashed.length, 4)]);
  const sign = createSign('sha512'), digest = createHash('sha512'), sum = createHash('sha256');
  for await (const c of createReadStream(path, { highWaterMark: MiB })) { sign.update(c as Buffer); digest.update(c as Buffer); sum.update(c as Buffer); }
  sign.update(trailer); digest.update(trailer);
  const sig = packet(2, Buffer.concat([hashed, be(0, 2), digest.digest().subarray(0, 2), mpi(sign.sign(privateKey))]));
  const asc = `-----BEGIN PGP SIGNATURE-----\n\n${sig.toString('base64').replace(/.{64}/g, '$&\n')}\n-----END PGP SIGNATURE-----\n`;
  return { asc, key: { fingerprint: fingerprint.toString('hex').toUpperCase(), packet: packet(6, body).toString('base64') }, sha256: sum.digest('hex') };
}

/** Serves one offer, "Trixie_vendor_minimal". The first download breaks off in the middle. Every request is noted in `asked`. */
export async function armbianServer(path: string, s: { asc: string; sha256: string }, id: 'tspi3m' | 'tspi4m' = 'tspi3m'): Promise<{ base: string; asked: string[]; server: Server }> {
  const board = ARMBIAN_RESTORE[id]!;
  const redirect = armbianRedirect(board, 'Trixie_vendor_minimal');
  const file = `Armbian_community_26.11.0-trunk.137_${board.slug.replace(/^l/, 'L')}_trixie_vendor_6.1.172_minimal.img.xz`;
  const size = statSync(path).size;
  const asked: string[] = [];
  let cut = false;
  const server = createServer((req, res) => {
    const url = decodeURIComponent((req.url ?? '/').slice(1));
    asked.push(`${req.method} ${url}${req.headers.range ? ` ${req.headers.range}` : ''}`);
    if (url === ARMBIAN_INDEX) {
      res.end(JSON.stringify({ assets: [{ board_slug: board.slug, file_extension: 'img.xz', file_application: '', distro: 'trixie', branch: 'vendor', variant: 'minimal', redi_url: redirect,
        file_size: String(size), file_date: '2026-11-20T19:44:46Z', promoted: 'true', armbian_version: '26.11.0-trunk.137', kernel_version: '6.1.172' }] }));
    } else if (url === `${redirect}.sha`) res.end(`${s.sha256} ${file}\n`);
    else if (url === `${redirect}.asc`) res.end(s.asc);
    else if (url === redirect && req.method === 'HEAD') { res.setHeader('Content-Length', size); res.end(); } else if (url === redirect) {
      const m = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '');
      const start = m ? Number(m[1]) : 0, end = m?.[2] ? Number(m[2]) : size - 1;
      res.writeHead(m ? 206 : 200, { 'Content-Length': end - start + 1, 'Accept-Ranges': 'bytes', ...(m ? { 'Content-Range': `bytes ${start}-${end}/${size}` } : {}) });
      if (!m && !cut) {
        cut = true;
        createReadStream(path, { start, end: Math.floor(size / 2) }).on('data', (c) => res.write(c)).on('end', () => setTimeout(() => res.destroy(), 300));
      } else createReadStream(path, { start, end }).pipe(res);
    } else { res.statusCode = 404; res.end(); }
  });
  await new Promise<void>((r) => { server.listen(0, '127.0.0.1', () => r()); });
  return { base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, asked, server };
}
