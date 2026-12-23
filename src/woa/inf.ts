// What the install audit reads out of a driver package's INF: the hardware IDs it takes per Windows
// build (as Windows reads the ARM64 models sections, and woa-rockchip's check_ids.py), and the files it
// needs beside it (catalog and source files).

export interface Inf {
  /** Models sections by the lowest build they are for ("NTarm64.10.0...22000" is 22000, plain "NTarm64" 0). */
  models: Map<number, Set<string>>;
  /** CatalogFile entries (any decoration). */
  catalogs: string[];
  /** SourceDisksFiles entries for ARM64 or every architecture: the file, with its folder when it has one. */
  files: string[];
}

function infText(b: Uint8Array): string {
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b.subarray(2));
  if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) return new TextDecoder().decode(b.subarray(3));
  return new TextDecoder('latin1').decode(b);
}

/** A line without its comment: ';' outside double quotes. */
function bare(line: string): string {
  let q = false;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '"') q = !q;
    else if (line[i] === ';' && !q) return line.slice(0, i).trim();
  }
  return line.trim();
}

export function readInf(data: Uint8Array): Inf {
  const secs = new Map<string, string[]>();
  let cur: string[] | null = null;
  for (const raw of infText(data).split(/\r?\n/)) {
    const l = bare(raw);
    const s = /^\[(.+)\]$/.exec(l);
    if (s) { const k = s[1].trim().toLowerCase(); cur = secs.get(k) ?? []; secs.set(k, cur); } else if (cur && l) cur.push(l);
  }
  const strings = new Map((secs.get('strings') ?? []).map((l) => {
    const i = l.indexOf('=');
    return [l.slice(0, i).trim().toLowerCase(), l.slice(i + 1).trim().replace(/^"|"$/g, '')] as const;
  }));
  const sub = (x: string) => x.trim().replace(/^"|"$/g, '').replace(/%([^%]+)%/g, (m, k: string) => strings.get(k.toLowerCase()) ?? m);
  const models = new Map<number, Set<string>>();
  for (const m of secs.get('manufacturer') ?? []) {
    const f = m.slice(m.indexOf('=') + 1).split(',').map((x) => x.trim());
    for (const dec of f.slice(1)) {
      if (!/^ntarm64(\.|$)/i.test(dec)) continue;
      // NTarm64[.major[.minor[.type[.suite[.build]]]]]
      const b = dec.split('.')[5];
      const floor = b && /^\d+$/.test(b) ? Number(b) : 0;
      const ids = models.get(floor) ?? new Set<string>();
      for (const l of secs.get(`${f[0]}.${dec}`.toLowerCase()) ?? []) for (const id of l.slice(l.indexOf('=') + 1).split(',').slice(1)) if (id.trim()) ids.add(sub(id).toUpperCase());
      models.set(floor, ids);
    }
  }
  const catalogs = (secs.get('version') ?? []).filter((l) => /^CatalogFile(\.\w+)?\s*=/i.test(l)).map((l) => sub(l.slice(l.indexOf('=') + 1)));
  const files: string[] = [];
  for (const s of ['sourcedisksfiles', 'sourcedisksfiles.arm64']) {
    for (const l of secs.get(s) ?? []) {
      const [name, rest] = l.split('=');
      const dir = (rest ?? '').split(',')[1]?.trim() ?? '';
      files.push((dir ? `${sub(dir)}/` : '').replace(/\\/g, '/').replace(/^\/+/, '') + sub(name));
    }
  }
  return { models, catalogs, files };
}

/** Does this INF take the hardware ID on this build: of its models sections, the highest one not above the build counts. */
export function takes(inf: Inf, id: string, build: number): boolean {
  const floors = [...inf.models.keys()].filter((b) => b <= build);
  return floors.length > 0 && inf.models.get(Math.max(...floors))!.has(id.toUpperCase());
}
