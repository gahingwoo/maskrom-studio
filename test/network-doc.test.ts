// docs/network.md lists every site the app itself connects to, in both languages, and no other.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

const root = join(__dirname, '..');
/** Hosts in the sources that nothing is fetched from: links for the browser, names of XML and test data. */
const NOT_FETCHED = ['docs.armsom.org', 'flash.gahingwoo.com', 'gahingwoo.com', 'learn.microsoft.com', 'my.visualstudio.com', 'ntriver.org', 'uupdump.net', 'wiki.lckfb.com',
  'www.armbian.com', 'www.microsoft.com', 'schemas.microsoft.com', 'www.w3.org', 'example.invalid'];

const files = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? files(join(d, f.name)) : /\.(tsx?|json|js)$/.test(f.name) ? [join(d, f.name)] : []));
const inSources = (): string[] => {
  const out = new Set<string>();
  for (const f of files(join(root, 'src'))) {
    for (const l of readFileSync(f, 'utf8').split('\n')) {
      if (/^\s*(\/\/|\/?\*)/.test(l)) continue;
      for (const m of l.matchAll(/https?:\/\/([a-z0-9.-]+\.[a-z]+)/g)) out.add(m[1]);
      // A host that stands alone, put into an address elsewhere (maskrom/loaders.ts RKBIN_HOST).
      for (const m of l.matchAll(/HOST = '([a-z0-9.-]+\.[a-z]+)'/g)) out.add(m[1]);
    }
  }
  return [...out].filter((h) => !NOT_FETCHED.includes(h)).sort();
};
const listed = (f: string) => [...readFileSync(join(root, f), 'utf8').matchAll(/^\| ([a-z0-9.-]+\.[a-z]+) \|/gm)].map((m) => m[1]).sort();

it.each(['docs/network.md', 'docs/zh-CN/network.md'])('%s names every site the app connects to', (f) => {
  expect(listed(f)).toEqual(inSources());
});
it('none of the hosts left out is fetched', () => {
  for (const f of files(join(root, 'src')).filter((x) => /[/\\](main|helper|maskrom|woa|rockusb|usbdisk)[/\\]/.test(x))) {
    const text = readFileSync(f, 'utf8');
    for (const h of NOT_FETCHED) expect(new RegExp(`(fetchFn|fetchImage|net\\.fetch|request)\\([^)]*https?://${h.replace(/\./g, '\\.')}`).test(text), `${f}: ${h}`).toBe(false);
  }
});
