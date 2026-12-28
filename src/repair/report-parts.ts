// What goes into the logs of "Repair Windows" besides Windows' own logs: the
// monitors, the start menu of Windows, the memory. Each is made into text
// here, with what identifies a device left out.

import { FatVolume } from '../woa/fat32';
import { guidFromString, type GptPartition } from '../woa/gpt';
import { Hive } from '../woa/regf';
import { recoverHive } from './regf-log';

const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, '0')).join(' ');
const text16 = (b: Uint8Array) => new TextDecoder('utf-16le').decode(b).replace(/\0+$/, '').replace(/\0/g, ' | ');

// --- monitors ----------------------------------------------------------------------------

/**
 * A monitor's EDID without its serial number: the number in the header, the texts in the descriptors that hold one, and
 * extensions of a kind that can hold one and is not read here. The checksums are made anew, so that a reader takes it.
 */
export function cleanEdid(edid: Uint8Array): Uint8Array {
  const out = edid.slice(0, Math.floor(edid.length / 128) * 128);
  const descriptors = (block: number, from: number, to: number) => {
    for (let at = block + from; at + 18 <= block + to; at += 18) {
      const d = out.subarray(at, at + 18);
      // 0xff: the serial number as text; 0xfe: any text, and some makers put it there.
      if (!d[0] && !d[1] && !d[2] && (d[3] === 0xff || d[3] === 0xfe)) d.fill(0x20, 5);
    }
  };
  for (let block = 0; block < out.length; block += 128) {
    if (block === 0) { out.fill(0, 12, 16); descriptors(0, 54, 126); } else if (out[block] === 0x02) { if (out[block + 2] >= 4) descriptors(block, out[block + 2], 127); } else out.fill(0, block + 1, block + 128);
    out[block + 127] = -out.subarray(block, block + 127).reduce((n, x) => n + x, 0) & 255;
  }
  return out;
}

/** Every monitor Windows has seen, with its EDID. */
export function displayText(h: Hive, set: string): string {
  const out: string[] = [], base = `${set}\\Enum\\DISPLAY`;
  for (const model of h.keys(base) ?? []) for (const x of h.keys(`${base}\\${model}`) ?? []) {
    const e = h.value(`${base}\\${model}\\${x}\\Device Parameters`, 'EDID');
    out.push(`[DISPLAY\\${model}\\${x}]`);
    if (e && e.data.length >= 128) { const b = cleanEdid(e.data); for (let at = 0; at < b.length; at += 16) out.push(hex(b.subarray(at, at + 16))); } else out.push('no EDID');
    out.push('');
  }
  return out.length ? `The serial numbers were taken out.\r\n\r\n${out.join('\r\n')}` : '';
}

// --- the start menu ------------------------------------------------------------------------

/** Names of the entries' values, as bcdedit has them; the others stay numbers. */
const ELEMENTS: Record<string, string> = {
  '11000001': 'device', '12000002': 'path', '12000004': 'description', '12000005': 'locale', '14000006': 'inherit', '12000030': 'loadoptions', '14000008': 'recoverysequence', '16000009': 'recoveryenabled', '16000048': 'nointegritychecks', '16000049': 'testsigning',
  '16000010': 'bootdebug', '15000011': 'debugtype', '16000060': 'isolatedcontext', '15000052': 'graphicsresolution', '15000065': 'displaymessage', '21000001': 'osdevice', '22000002': 'systemroot', '23000003': 'resumeobject', '25000020': 'nx', '25000080': 'safeboot',
  '250000c2': 'bootmenupolicy', '250000e0': 'bootstatuspolicy', '26000022': 'winpe', '260000a0': 'debug', '16000020': 'bootems', '260000b0': 'ems', '24000001': 'displayorder', '24000002': 'bootsequence', '25000004': 'timeout', '15000007': 'truncatememory',
};
const BOOTMGR = '{9dea862c-5cdd-4e70-acc1-f32b344d4795}';

/** The entries Windows starts from, as text. A device stands there as the partition of this disk it means. */
export function bcdText(h: Hive, partitions: Array<Pick<GptPartition, 'index' | 'guid' | 'name'>>): string {
  const out: string[] = [];
  const where = (b: Uint8Array) => {
    const p = partitions.find((x) => { const g = guidFromString(x.guid); for (let i = 0; i + 16 <= b.length; i++) if (g.every((y, k) => b[i + k] === y)) return true; return false; });
    return p ? `partition ${p.index}${p.name ? ` (${p.name})` : ''}` : `no partition of this disk, ${b.length} bytes`;
  };
  for (const o of h.keys('Objects') ?? []) {
    out.push('', o === BOOTMGR ? `${o} (boot manager)` : o);
    for (const e of h.keys(`Objects\\${o}\\Elements`) ?? []) {
      const v = h.value(`Objects\\${o}\\Elements\\${e}`, 'Element');
      if (!v) continue;
      const id = e.toLowerCase(), kind = id[1], name = (o === BOOTMGR ? { '23000003': 'default' }[id] : undefined) ?? ELEMENTS[id] ?? id;
      const say = kind === '1' ? where(v.data) : '234'.includes(kind) ? text16(v.data) : kind === '6' ? (v.data[0] ? 'Yes' : 'No')
        : kind === '5' && v.data.length === 8 ? String(new DataView(v.data.buffer, v.data.byteOffset, 8).getBigUint64(0, true)) : hex(v.data.subarray(0, 32));
      out.push(`  ${name} = ${say}`);
    }
  }
  return out.join('\r\n').trimStart();
}

/** A few files of a FAT32 partition, read piece by piece: FatVolume asks for bytes at once, the disk answers later. */
export async function fatFiles(read: (at: number, bytes: number) => Promise<Uint8Array>, start: number, paths: string[], max = 4 << 20): Promise<Array<Uint8Array | null>> {
  class Need extends Error { constructor(readonly at: number, readonly bytes: number) { super('more'); } }
  const have = new Map<number, Uint8Array>(), PAGE = 65536;
  const src = { size: Number.MAX_SAFE_INTEGER, read: (at: number, n: number) => {
    if (n > max) throw new Error('A part of the partition is larger than expected.');
    const out = new Uint8Array(n);
    for (let p = Math.floor(at / PAGE) * PAGE; p < at + n; p += PAGE) {
      const b = have.get(p);
      if (!b) throw new Need(p, PAGE);
      const from = Math.max(p, at);
      out.set(b.subarray(from - p, Math.min(PAGE, at + n - p)), from - at);
    }
    return out;
  } };
  for (let tries = 0; tries < 2000; tries++) {
    try {
      const v = new FatVolume(src as never);
      return paths.map((p) => { const f = v.find(p); return f && !f.isDir && f.size <= max ? v.readFile(p) : null; });
    } catch (e) {
      if (!(e instanceof Need)) throw e;
      have.set(e.at, await read(start + e.at, e.bytes));
    }
  }
  throw new Error('The partition could not be read.');
}

const BCD = 'EFI/Microsoft/Boot/BCD';
/** The start menu of the EFI partition at `start`, or null when it has none. */
export async function readBcd(read: (at: number, bytes: number) => Promise<Uint8Array>, start: number, partitions: GptPartition[]): Promise<string | null> {
  const [file, ...logs] = await fatFiles(read, start, [BCD, `${BCD}.LOG`, `${BCD}.LOG1`, `${BCD}.LOG2`]);
  if (!file) return null;
  return bcdText(new Hive(recoverHive(file, logs.filter((x): x is Uint8Array => !!x?.length)).bytes), partitions);
}

// --- the memory ------------------------------------------------------------------------------

/**
 * The memory in MB from the line the installer leaves in its log: the value ".Translated" of HARDWARE\RESOURCEMAP, a
 * list of the ranges Windows was given. Null when the log has no such line.
 */
export function memoryMb(log: string): number | null {
  const m = /\.Translated\s+REG_RESOURCE_LIST\s+([0-9A-Fa-f]{40,65536})/.exec(log);
  if (!m) return null;
  const b = Uint8Array.from(m[1].match(/../g)!, (x) => parseInt(x, 16)), v = new DataView(b.buffer);
  let bytes = 0;
  for (let list = v.getUint32(0, true), at = 4; list > 0 && at + 16 <= b.length; list--) {
    const n = v.getUint32(at + 12, true);
    at += 16;
    for (let i = 0; i < n && at + 20 <= b.length; i++, at += 20) {
      const size = v.getUint32(at + 12, true), flags = v.getUint16(at + 2, true);
      if (b[at] === 3) bytes += size;
      // A large range: its length in units of 256 bytes, 64 KiB or 4 GiB.
      if (b[at] === 7) bytes += size * (flags & 0x200 ? 256 : flags & 0x400 ? 65536 : flags & 0x800 ? 2 ** 32 : 0);
    }
  }
  return bytes ? Math.round(bytes / 1048576) : null;
}
