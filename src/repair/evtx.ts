// Windows event logs (.evtx) as plain text, one line an event. A report must
// not carry the files themselves: what is personal in them cannot be taken
// out of their packed form. Format: libyal's description of EVTX and of its
// binary XML.

const CHUNK = 65536;
const HEAD = 4096;
/** Tokens read in one chunk of 64 KiB, templates counted each time they are used. */
const MAX_WORK = 1_000_000;

const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);
const wide = (b: Uint8Array, at: number, chars: number) => new TextDecoder('utf-16le').decode(b.subarray(at, at + chars * 2));
const hex = (n: number | bigint, len: number) => n.toString(16).padStart(len, '0');

interface Node { name: string; attrs: Record<string, string>; text: string; kids: Node[] }
interface Value { type: number; b: Uint8Array; at: number }

function time(v: DataView, at: number): string {
  const t = Number(v.getBigUint64(at, true) / 10000n) - 11644473600000;
  return Number.isFinite(t) && Math.abs(t) < 8.64e15 ? new Date(t).toISOString() : '?';
}

class Chunk {
  private v: DataView;
  private names = new Map<number, { name: string; size: number }>();
  private work = 0;
  constructor(private b: Uint8Array) { this.v = view(b); }

  private name(at: number) {
    let n = this.names.get(at);
    if (!n) {
      const len = this.v.getUint16(at + 6, true);
      if (len > 1024) throw new Error('a name');
      n = { name: wide(this.b, at + 8, len), size: 10 + len * 2 };
      this.names.set(at, n);
    }
    return n;
  }

  private value(x: Value): string {
    const { type, b, at } = x, v = this.v, n = b.length;
    if (!n) return '';
    const one = (t: number, p: number, len: number): string => {
      switch (t) {
        case 0: return '';
        case 1: return wide(this.b, p, len >> 1).replace(/\0+$/, '');
        case 2: return new TextDecoder('latin1').decode(this.b.subarray(p, p + len)).replace(/\0+$/, '');
        case 3: return String(v.getInt8(p));
        case 4: return String(v.getUint8(p));
        case 5: return String(v.getInt16(p, true));
        case 6: return String(v.getUint16(p, true));
        case 7: return String(v.getInt32(p, true));
        case 8: return String(v.getUint32(p, true));
        case 9: return String(v.getBigInt64(p, true));
        case 10: return String(v.getBigUint64(p, true));
        case 11: return String(v.getFloat32(p, true));
        case 12: return String(v.getFloat64(p, true));
        case 13: return v.getUint32(p, true) ? 'true' : 'false';
        case 15: return `{${hex(v.getUint32(p, true), 8)}-${hex(v.getUint16(p + 4, true), 4)}-${hex(v.getUint16(p + 6, true), 4)}-${[...this.b.subarray(p + 8, p + 16)].map((y, i) => (i === 2 ? '-' : '') + hex(y, 2)).join('')}}`;
        case 16: case 20: case 21: return `0x${len === 4 ? hex(v.getUint32(p, true), 1) : hex(v.getBigUint64(p, true), 1)}`;
        case 17: return time(v, p);
        case 18: return [0, 2, 6, 8, 10, 12].map((o) => v.getUint16(p + o, true)).join('-');
        case 19: return '<sid>';
        default: return [...this.b.subarray(p, p + Math.min(len, 64))].map((y) => hex(y, 2)).join('') + (len > 64 ? '...' : '');
      }
    };
    if (type === 0x81) return wide(this.b, at, n >> 1).split('\0').filter(Boolean).join(', ');
    if (type & 0x80) {
      const t = type & 0x7f, size = ({ 3: 1, 4: 1, 5: 2, 6: 2, 7: 4, 8: 4, 9: 8, 10: 8, 11: 4, 12: 8, 13: 4, 15: 16, 17: 8, 18: 16, 20: 4, 21: 8 } as Record<number, number>)[t];
      if (!size) return one(14, at, n);
      return Array.from({ length: Math.min(n / size | 0, 64) }, (_x, i) => one(t, at + i * size, size)).join(', ');
    }
    return one(type, at, n);
  }

  /** The nodes from here to the end of the piece; `subs` are the values of the template around it. */
  parse(start: number, end: number, into: Node, subs: Value[] | null, deep = 0): void {
    if (deep > 8) throw new Error('nested too deeply');
    const v = this.v;
    const open: Node[] = [into];
    let attr: string | null = null;
    const put = (s: string) => { const n = open[open.length - 1]; if (attr !== null) n.attrs[attr] = (n.attrs[attr] ?? '') + s; else n.text += s; };
    for (let at = start; at < end;) {
      // Templates that hold templates multiply: eight levels of a hundred each never end.
      if (++this.work > MAX_WORK) throw new Error('too much in one chunk');
      const tok = this.b[at], base = tok & 0x1f;
      const nameHere = (p: number) => { const o = v.getUint32(p, true); const n = this.name(o); return { name: n.name, next: p + 4 + (o === p + 4 ? n.size : 0) }; };
      switch (base) {
        case 0x00: return;
        case 0x0f: at += 4; break;
        case 0x01: {
          const n = nameHere(at + 7);
          const node: Node = { name: n.name, attrs: {}, text: '', kids: [] };
          open[open.length - 1].kids.push(node);
          open.push(node);
          at = n.next + (tok & 0x40 ? 4 : 0);
          break;
        }
        case 0x02: attr = null; at += 1; break;
        case 0x03: case 0x04: attr = null; if (open.length > 1) open.pop(); at += 1; break;
        case 0x05: { const len = v.getUint16(at + 2, true); put(wide(this.b, at + 4, len)); at += 4 + len * 2; break; }
        case 0x06: { const n = nameHere(at + 1); attr = n.name; at = n.next; break; }
        case 0x07: { const len = v.getUint16(at + 1, true); put(wide(this.b, at + 3, len)); at += 3 + len * 2; break; }
        case 0x08: put(String.fromCharCode(v.getUint16(at + 1, true))); at += 3; break;
        case 0x09: { const n = nameHere(at + 1); put(({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" } as Record<string, string>)[n.name] ?? ''); at = n.next; break; }
        case 0x0c: {
          const def = v.getUint32(at + 6, true);
          let p = at + 10;
          const size = v.getUint32(def + 20, true);
          if (def === p) p += 24 + size;
          const count = v.getUint32(p, true);
          if (count > 4096) throw new Error('a template');
          p += 4;
          const values: Value[] = [];
          let data = p + count * 4;
          for (let i = 0; i < count; i++) {
            const len = v.getUint16(p + i * 4, true);
            values.push({ type: this.b[p + i * 4 + 2], b: this.b.subarray(data, data + len), at: data });
            data += len;
          }
          this.parse(def + 24, def + 24 + size, open[open.length - 1], values, deep + 1);
          at = data;
          break;
        }
        case 0x0d: case 0x0e: {
          const x = subs?.[v.getUint16(at + 1, true)];
          if (x) { if (x.type === 0x21) this.parse(x.at, x.at + x.b.length, open[open.length - 1], null, deep + 1); else put(this.value(x)); }
          at += 4;
          break;
        }
        default: throw new Error(`token ${tok}`);
      }
    }
  }

  *events(): Generator<{ at: string; root: Node | null }> {
    const end = Math.min(this.v.getUint32(48, true), CHUNK);
    for (let at = 512; at + 24 < end;) {
      const size = this.v.getUint32(at + 4, true);
      if (this.v.getUint32(at, true) !== 0x2a2a || size < 28 || at + size > CHUNK) return;
      const root: Node = { name: '', attrs: {}, text: '', kids: [] };
      let good = true;
      try { this.parse(at + 24, at + size - 4, root, null); } catch { good = false; }
      yield { at: time(this.v, at + 16), root: good ? root : null };
      at += size;
    }
  }
}

/** Fields that name a person, a network or a device; what is in them does not go into a report. */
const PERSONAL = /user|account|domain|computer|ssid|profile|network|serial|address|mac$|sid$|owner|email|phone|caption|friendly|vpd|(?:disk|parent|registry|storage|unique)id|identifier|^binary$|partitiontable|^[mv]br/i;
const LEVELS = ['', 'critical', 'error', 'warning', 'info', 'detail'];

function line(at: string, root: Node): string {
  const ev = root.kids[0];
  const sys = ev?.kids.find((k) => k.name === 'System');
  const get = (n: string) => sys?.kids.find((k) => k.name === n);
  const out: string[] = [];
  const walk = (n: Node, name: string) => {
    const own = n.attrs.Name ?? n.name;
    const label = own === 'Data' || own === 'EventData' || own === 'UserData' ? name : own;
    const text = n.text.trim();
    if (text) out.push(`${label ? `${label}=` : ''}${PERSONAL.test(label) ? '<removed>' : text}`);
    for (const k of n.kids) walk(k, label);
  };
  for (const k of ev?.kids ?? []) if (k !== sys) walk(k, '');
  return [at, get('Provider')?.attrs.Name ?? '?', get('EventID')?.text ?? '?', LEVELS[Number(get('Level')?.text)] ?? '', out.join('; ')]
    .join(' | ').replace(/[\r\n\t]+/g, ' ');
}

/** The newest `max` events, oldest first. */
export function eventLines(file: Uint8Array, max = 3000): string[] {
  if (file.length < HEAD || new TextDecoder('latin1').decode(file.subarray(0, 7)) !== 'ElfFile') return ['(not an event log)'];
  const out: Array<{ at: string; text: string }> = [];
  for (let p = HEAD; p + CHUNK <= file.length; p += CHUNK) {
    const c = file.subarray(p, p + CHUNK);
    if (new TextDecoder('latin1').decode(c.subarray(0, 7)) !== 'ElfChnk') continue;
    for (const e of new Chunk(c).events()) out.push({ at: e.at, text: e.root ? line(e.at, e.root) : `${e.at} | (not readable)` });
  }
  return out.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0)).slice(-max).map((x) => x.text);
}
