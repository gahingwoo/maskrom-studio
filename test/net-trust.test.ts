// What the app takes from the network, and from its own cache: files only
// from the release that lists them, https only, a kept copy only for the
// download it was made from. And what the workflows may do.
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { httpsOnly } from '../src/main/https-fetch';
import { noteKept, readKept } from '../src/main/kept';
import { downloadReleaseFile } from '../src/main/release-download';
import { CATALOG_FORMAT, CATALOG_URL, readCatalog, releaseSource, type Saved } from '../src/woa/release-source';
import { isReleaseFile, listProblem, ownReleases, plainName } from '../src/woa/release-trust';
import type { GithubRelease } from '../src/woa/releases';

const REPO = 'gahingwoo/edk2-rk3576';
const at = (tag: string, name: string, repo = REPO) => `https://github.com/${repo}/releases/download/${tag}/${name}`;
const NAME = 'TaishanPi3M-emmc-edk2-0.6.2.img';
const list = (url = at('0.6.2', NAME), name = NAME, tag = '0.6.2'): GithubRelease[] => [{ tag_name: tag, html_url: `https://github.com/${REPO}/releases/tag/${tag}`,
  assets: [{ name: 'SHA256SUMS.txt', size: 1, browser_download_url: at(tag, 'SHA256SUMS.txt') }, { name, size: 1, browser_download_url: url }] }];
const tmp = mkdtempSync(join(tmpdir(), 'net-trust-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
const sha = (s: string) => createHash('sha256').update(s).digest('hex');

const ELSEWHERE: Array<[string, GithubRelease[]]> = [
  ['another host', list(`https://example.invalid/${NAME}`)],
  ['plain http', list(at('0.6.2', NAME).replace('https:', 'http:'))],
  ['another repository', list(at('0.6.2', NAME, 'someone/else'))],
  ['another release', list(at('0.6.1', NAME))],
  ['another file of the release', list(at('0.6.2', 'ROCK4D-spi-edk2-0.6.2.img'))],
  ['a way out of the repository', list(at('../../../../../someone/else/releases/download/1', NAME))],
  ['a folder in the name', list(at('0.6.2', 'TaishanPi3M-emmc-edk2-/../../x.img'), 'TaishanPi3M-emmc-edk2-/../../x.img')],
  ['a Windows folder in the name', list(at('0.6.2', 'TaishanPi3M-emmc-edk2-\\..\\x.img'), 'TaishanPi3M-emmc-edk2-\\..\\x.img')],
];

describe('release lists', () => {
  it('names', () => {
    for (const n of [NAME, 'SHA256SUMS.txt', 'v2.3-tspi1m.4', 'ci', 'tspi-4m_UEFI_Release_v1.1-tspi4m.1.img', 'a+b.zip']) expect(plainName(n), n).toBe(true);
    for (const n of ['', '.', '..', '.hidden', '-x', 'a/b', 'a\\b', 'a:b', 'a b', 'a\n', 'x.', 'NUL', 'com1.img', 'a'.repeat(300), null, 5]) expect(plainName(n), String(n)).toBe(false);
  });
  it('a file is its own release\'s, also as GitHub writes a plus in an address', () => {
    expect(isReleaseFile(at('0.6.2', NAME), REPO, '0.6.2', NAME)).toBe(true);
    expect(isReleaseFile(at('1', 'a%2Bb.zip'), REPO, '1', 'a+b.zip')).toBe(true);
    expect(listProblem(REPO, list())).toBeNull();
  });
  it.each(ELSEWHERE)('not from %s', (_n, bad) => {
    expect(listProblem(REPO, bad)).toMatch(/is not a file of this release/);
    expect(ownReleases(REPO, bad)[0].assets.map((a) => a.name)).toEqual(['SHA256SUMS.txt']);
  });
  it('drops a release without a plain tag, and a link to another page', () => {
    expect(ownReleases(REPO, [...list(undefined, undefined, '../x'), { ...list()[0], html_url: 'https://github.com/gahingwoo/edk2-rk3576.example/' }])).toEqual([{ tag_name: '0.6.2', assets: list()[0].assets }]);
    expect(ownReleases(REPO, list())).toEqual(list());
  });
  const catalog = (l: GithubRelease[]) => JSON.stringify({ format: CATALOG_FORMAT, made: '2026-12-23T11:30:00.000Z', lists: { [REPO]: l }, files: {}, windowsMaskrom: { open: { factory: ['tspi3m'] }, closed: [] } });
  const API = `https://api.github.com/repos/${REPO}/releases?per_page=50`;
  it.each(ELSEWHERE)('a catalog that names a file from %s is not used, and GitHub is asked', async (_n, bad) => {
    expect(readCatalog(catalog(list()))).not.toBeNull();
    expect(readCatalog(catalog(bad))).toBeNull();
    const calls: string[] = [];
    const saved: Record<string, Saved> = {};
    const s = releaseSource(async (url) => { calls.push(url); return new Response(url === CATALOG_URL ? catalog(bad) : JSON.stringify(list())); },
      { get: (u) => saved[u] ?? null, set: (u, x) => { saved[u] = x; } }, { catalog: true, now: () => new Date('2026-12-23T12:00:00Z') });
    expect(await (await s.fetch(API)).json()).toEqual(list());
    expect(calls).toEqual([CATALOG_URL, API]);
    expect((await s.gate()).windowsMaskrom).toBeUndefined();
  });
  it('a saved list is looked at the same way', async () => {
    const s = releaseSource(async () => { throw new Error('offline'); }, { get: (u) => (u === API ? { text: JSON.stringify(ELSEWHERE[0][1]), time: '2026-12-23T00:00:00.000Z' } : null), set: () => {} });
    expect((await (await s.fetch(API)).json() as GithubRelease[])[0].assets.length).toBe(1);
  });
});

describe('downloads', () => {
  it.each(['../x.img', 'a/b.img', 'a\\b.img', '..', 'C:x', ''])('a file name that is a path is refused: %s', async (file) => {
    let asked = false;
    await expect(downloadReleaseFile({ file, url: 'https://x/', size: 1, sha256: '0'.repeat(64), sample: false }, join(tmp, 'cache'), () => {}, undefined,
      async () => { asked = true; return new Response('x'); })).rejects.toThrow(/not a file name/);
    expect(asked).toBe(false);
  });
  const answer = (from: string) => async () => Object.defineProperty(new Response('x'), 'url', { value: from });
  it('https to the end', async () => {
    expect(await (await httpsOnly(answer('https://objects.githubusercontent.com/x'))('https://github.com/x')).text()).toBe('x');
    await expect(httpsOnly(answer('http://mirror.example/x'))('https://github.com/x')).rejects.toThrow(/mirror\.example without https/);
    for (const u of ['http://github.com/x', 'file:///etc/passwd', 'http://127.0.0.1.example/x', 'x']) await expect(httpsOnly(answer('https://x/'))(u), u).rejects.toThrow(/not an https address/);
    expect((await httpsOnly(answer('http://127.0.0.1:99/x'))('http://127.0.0.1:99/x')).ok).toBe(true);
    // An installed app: not this computer either, as the address or as where the answer came from.
    await expect(httpsOnly(answer('http://127.0.0.1:99/x'), () => false)('http://127.0.0.1:99/x')).rejects.toThrow(/not an https address/);
    await expect(httpsOnly(answer('http://127.0.0.1:99/x'), () => false)('https://github.com/x')).rejects.toThrow(/without https/);
  });
});

describe('kept copies', () => {
  const p = join(tmp, 'winpe.img');
  const one = sha('download 1');
  it('only for the download they were made from, with the bytes they had', async () => {
    expect(await readKept(p, one)).toBeNull();
    writeFileSync(p, 'image');
    expect(await readKept(p, one)).toBeNull();
    noteKept(p, { size: 5, sha256: sha('image') }, one);
    expect(await readKept(p, one)).toEqual({ size: 5, sha256: sha('image') });
    expect(await readKept(p, sha('download 2'))).toBeNull();
    writeFileSync(p, 'imagE');
    expect(await readKept(p, one)).toBeNull();
  });
  it('one noted by 0.4.1, without its download, is made again', async () => {
    writeFileSync(p, 'image');
    writeFileSync(`${p}.sha256`, `${sha('image')} 5\n`);
    expect(await readKept(p, one)).toBeNull();
  });
});

describe('the workflows', () => {
  const dir = join(__dirname, '..', '.github', 'workflows');
  const files = existsSync(dir) ? readdirSync(dir).filter((f) => /\.ya?ml$/.test(f)).map((f) => ({ f, text: readFileSync(join(dir, f), 'utf8') })) : [];
  it('use actions by commit, not by a tag that can move', () => {
    expect(files.length).toBeGreaterThan(5);
    const loose = files.flatMap(({ f, text }) => [...text.matchAll(/^\s*(?:- )?uses:\s*(\S+)/gm)].map((m) => `${f}: ${m[1]}`).filter((x) => !/: \.\//.test(x) && !/@[0-9a-f]{40}$/.test(x)));
    expect(loose).toEqual([]);
  });
  it('may write nothing unless a job that publishes says so', () => {
    for (const { f, text } of files) {
      const top = /^permissions:\n((?:  .*\n)+)/m.exec(text)?.[1].split('\n').map((l) => l.trim()).filter((l) => l && !(f === 'retry.yml' && l.endsWith(': read'))).join('\n');
      expect(`${f}: ${top}`).toBe(`${f}: ${f === 'retry.yml' ? 'actions: write' : f === 'catalog.yml' ? 'contents: write' : 'contents: read'}`);
      expect(text, f).not.toMatch(/pull_request_target|permissions:\s*write-all/);
    }
  });
  it('put no text of an event into a script', () => {
    for (const { f, text } of files) for (const m of text.matchAll(/\$\{\{\s*(github\.(?:event|head_ref|ref_name)[\w.]*)[^}]*\}\}/g)) {
      const line = text.slice(text.lastIndexOf('\n', m.index) + 1, text.indexOf('\n', m.index));
      expect(m[1] === 'github.event.workflow_run.id' || !/\b(run:|gh |echo )/.test(line), `${f}: ${line.trim()}`).toBe(true);
    }
  });
});
