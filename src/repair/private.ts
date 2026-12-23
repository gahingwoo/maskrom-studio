// What names a person, a network or a device in the logs of a Windows is
// taken out before anything is put into the report: the app's own scrub
// (shared/report.ts), and on top of it the names this very Windows knows,
// read from its registry and its Wi-Fi profiles.

import { scrub } from '../shared/report';

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Names Windows gives by itself: they say nothing about anybody. */
const COMMON = new Set(['administrator', 'default', 'default user', 'public', 'all users', 'defaultuser0', 'defaultuser1', 'guest', 'user', 'owner', 'windows user', 'network', 'windows',
  'system', 'systemprofile', 'localservice', 'networkservice', 'workgroup', 'microsoft', 'users']);

/** The names worth looking for, the longest first, so that one inside another does not hide it. */
export function privateNames(all: Array<string | null | undefined>): string[] {
  const out = new Set(all.map((x) => (x ?? '').replace(/\0/g, '').trim()).filter((x) => x.length >= 2 && !COMMON.has(x.toLowerCase())));
  return [...out].sort((a, b) => b.length - a.length);
}

const WORD = '[\\p{L}\\p{N}_]';

export function cleanText(text: string, names: string[]): string {
  let out = text;
  for (const n of names) {
    // A whole word, except in scripts that are written without spaces.
    const spaced = /^[\p{Script=Latin}\p{N}\p{P}\p{S}\s]+$/u.test(n);
    out = out.replace(new RegExp(spaced ? `(?<!${WORD})${escape(n)}(?!${WORD})` : escape(n), 'giu'), '<name>');
  }
  out = out
    .replace(/S-1-5-21(?:-\d+){1,5}/g, '<sid>')
    // The last part of a device's name is its serial number, or on Bluetooth its address. "7&36e02851&0&0002" is made by Windows.
    .replace(/\b((?:USB|USBSTOR|UASPSTOR|SCSI|SD|MMC|BTHENUM|BTHLE|BTHLEDEVICE|HID|WPDBUSENUMROOT|SWD|DISPLAY)[\\#][^\\#\s"'\]]+[\\#])([^\\#\s"',;\]]+)/gi, (_all, head: string, id: string) => (/^[0-9a-f]+&[0-9a-f]+&/i.test(id) ? head + id : `${head}<serial>`))
    // Of a card or an eMMC the serial number is in the middle: SD\DISK&...\4&15747b15&0&<serial>&0.
    .replace(/\b((?:SD|MMC)[\\#][^\\#\s"']+[\\#][0-9a-f]+&[0-9a-f]+&\d+&)[0-9a-f]{5,}/gi, '$1<serial>')
    .replace(/\bDEV_[0-9A-F]{12}\b/gi, 'DEV_<address>')
    .replace(/\b(?:[0-9a-f]{2}[:-]){5}[0-9a-f]{2}\b/gi, '<address>');
  // The version of a driver has four parts as well: it is no address.
  out = out.replace(/((?:Driver ?Ver(?:sion)?\W{1,4}|\b\d{1,2}\/\d{1,2}\/\d{4}\s*,\s*))(\d+(?:\.\d+){3})/gi, (_all, head: string, v: string) => head + v.replace(/\./g, '\u0001'));
  return scrub(out, { home: '', user: '' }).replace(/\u0001/g, '.');
}

const wide = (s: string) => Uint8Array.from([...s].flatMap((c) => { const x = c.charCodeAt(0); return c.length > 1 ? [0, 0] : [x & 255, x >> 8]; }));

/**
 * A small crash dump with the names written over with "x", in place, so that the debugger still opens it. What
 * drivers and the firmware add behind the dump (serial numbers of the board among it) is emptied.
 */
export function cleanDump(dump: Uint8Array, names: string[]): Uint8Array {
  const out = dump.slice();
  const low = (x: number) => (x >= 65 && x <= 90 ? x + 32 : x);
  const wipe = (word: Uint8Array, step: number) => {
    const w = word.map(low);
    outer: for (let i = 0; i + w.length <= out.length; i++) {
      if (low(out[i]) !== w[0]) continue;
      for (let k = 1; k < w.length; k++) if (low(out[i + k]) !== w[k]) continue outer;
      for (let k = 0; k < w.length; k += step) out[i + k] = 0x78;
    }
  };
  for (const n of names) {
    if (n.length < 3) continue;
    wipe(wide(n), 2);
    wipe(new TextEncoder().encode(n), 1);
  }
  const at = new TextDecoder('latin1').decode(out).indexOf('DumpBlob');
  if (at >= 0) out.fill(0, at & ~3);
  return out;
}

/** Text files of Windows: UTF-16 with a mark, or bytes. */
export function readText(b: Uint8Array): string {
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b.subarray(2));
  if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) return new TextDecoder().decode(b.subarray(3));
  return new TextDecoder().decode(b);
}
