// The signature on a release's list of checksums: scripts/sign-release.sh
// makes it with throw-away keys, OpenSSH's own checker and the app's read it.
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { updateSignature } from '../src/main/update-install';
import { MESSAGE_PATTERNS, MESSAGES } from '../src/renderer/messages';
import { translateMessage } from '../src/shared/i18n';
import { signatureKey, signatureLevel, type ReleaseSignature, type SignatureFault, type SignatureState } from '../src/shared/release-signature';
import { SIGNING, type SigningPolicy, type TrustedKey } from '../src/woa/release-keys';
import { checkSignature, refusal, releaseSignature, signingName } from '../src/woa/release-signature';
import { releaseSource } from '../src/woa/release-source';
import { firmwareRelease, parseSums, readSums, tierRelease, type GithubRelease } from '../src/woa/releases';

const ROOT = join(__dirname, '..');
const SCRIPT = join(ROOT, 'scripts', 'sign-release.sh');
const REPO = 'gahingwoo/edk2-rk3576';
const TAG = '0.7.0';
const IMAGE = 'TaishanPi3M-emmc-edk2-0.7.0.img';
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const no = spawnSync('ssh-keygen', ['-?']).error !== undefined || process.platform === 'win32';

describe('as it is shipped', () => {
  it('off, or with a spare key and a first signed release', () => {
    if (SIGNING.mode === 'off') return;
    expect(SIGNING.keys.filter((k) => k.use === 'active').length).toBeGreaterThanOrEqual(2);
    expect(Object.keys(SIGNING.since).length).toBeGreaterThan(0);
  });
  it('the signing script knows the same keys as the app', () => {
    const lines = readFileSync(join(ROOT, 'scripts', 'release-signers'), 'utf8').split('\n').filter((l) => l && !l.startsWith('#'));
    const want = SIGNING.keys.filter((k) => k.use !== 'revoked').map((k) => `${k.name.replace(/ /g, '-')} ssh-ed25519 ${k.key}`);
    expect(lines).toEqual(want);
    for (const k of SIGNING.keys) expect(Buffer.from(k.key, 'base64').length, k.name).toBe(51);
  });
  it('looks at nothing while it is off', async () => {
    const asked: string[] = [];
    const rel: GithubRelease = { tag_name: TAG, assets: [{ name: 'SHA256SUMS.txt', size: 1, browser_download_url: 'sums' }, { name: 'SHA256SUMS.txt.sig', size: 1, browser_download_url: 'sig' }] };
    const off: SigningPolicy = { mode: 'off', keys: [{ name: 'k', key: 'x', use: 'active' }], since: { [REPO]: TAG } };
    expect(await releaseSignature(rel, REPO, '', async (u) => { asked.push(u); return new Response(''); }, off)).toBeNull();
    expect(await updateSignature({ tag_name: 'v1', html_url: '', assets: [] }, { name: 'x', size: 1, browser_download_url: '' }, async (u) => { asked.push(u); return new Response(''); }, off)).toBeNull();
    expect(asked).toEqual([]);
  });
});

describe('the words', () => {
  const faults: Record<SignatureFault, 1> = { changed: 1, release: 1, key: 1, 'old-key': 1, extra: 1, format: 1 };
  const states: Record<SignatureState, 1> = { signed: 1, ci: 1, before: 1, missing: 1, unread: 1, wrong: 1 };
  const all: ReleaseSignature[] = [...Object.keys(states).filter((s) => s !== 'wrong').map((state) => ({ state: state as SignatureState })), ...Object.keys(faults).map((fault) => ({ state: 'wrong' as const, fault: fault as SignatureFault }))];
  it('are there for every answer, and the page is quiet about a signed one', () => {
    for (const s of all) {
      const level = signatureLevel(s);
      if (s.state === 'signed') { expect(level).toBeNull(); continue; }
      expect(MESSAGES[signatureKey(s)]?.en, signatureKey(s)).toContain('{name}');
      expect(MESSAGES[signatureKey(s)]['zh-CN']).toContain('{name}');
      expect(MESSAGES[`sig.title.${level}`]).toBeDefined();
      if (level !== 'info') expect(MESSAGES[`sig.advice.${level}`]).toBeDefined();
    }
  });
  it('refuses only in the mode "refuse", and never what has no signature by design', () => {
    const p = (mode: SigningPolicy['mode']): SigningPolicy => ({ mode, keys: [], since: {} });
    for (const s of all) {
      expect(refusal(s, 'edk2-rk3576', TAG, p('warn'))).toBeNull();
      const why = refusal(s, 'edk2-rk3576', TAG, p('refuse'));
      if (['signed', 'ci', 'before'].includes(s.state)) { expect(why).toBeNull(); continue; }
      expect(why).toMatch(/^edk2-rk3576 0\.7\.0 is not used: /);
      for (const text of [why!, `${why} Nothing was written.`]) expect(translateMessage(text, MESSAGE_PATTERNS, 'zh-CN')).toMatch(/^没有使用 edk2-rk3576 0\.7\.0：/);
    }
    expect(refusal(null, 'x', '1', p('refuse'))).toBeNull();
  });
});

describe.skipIf(no)('signed with throw-away keys', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'release-signing-'));
  afterAll(() => rmSync(tmp, { recursive: true, force: true }));
  const PASS = 'only for this test';
  const askpass = join(tmp, 'askpass');
  const keys: Record<string, TrustedKey> = {};
  const policy = (over: Partial<SigningPolicy> = {}): SigningPolicy => ({ mode: 'warn', keys: [keys.main, keys.backup], since: { [REPO]: TAG }, ...over });
  let seq = 0;

  /** A folder with a release's files and their list. */
  const release = (files: Record<string, string> = { [IMAGE]: 'firmware', 'FEATURES.json': '{}' }) => {
    const dir = join(tmp, `release ${++seq}`);
    mkdirSync(dir);
    for (const [n, text] of Object.entries(files)) writeFileSync(join(dir, n), text);
    writeFileSync(join(dir, 'SHA256SUMS.txt'), Object.entries(files).map(([n, text]) => `${sha(text)}  ${n}\n`).join(''));
    return dir;
  };
  const sign = (dir: string, o: { key?: string; tag?: string; repo?: string; more?: string[]; pass?: string; input?: string } = {}) => {
    writeFileSync(askpass, `#!/bin/sh\necho '${o.pass ?? PASS}'\n`);
    chmodSync(askpass, 0o755);
    const r = spawnSync('sh', [SCRIPT, '-r', o.repo ?? REPO, '-t', o.tag ?? TAG, '-k', join(tmp, o.key ?? 'main'), '-s', join(tmp, 'signers'), ...(o.more ?? ['-y']), dir],
      { encoding: 'utf8', input: o.input ?? '', env: { ...process.env, SSH_ASKPASS: askpass, SSH_ASKPASS_REQUIRE: 'force', DISPLAY: ':none' } });
    return { ok: r.status === 0, text: r.stdout + r.stderr };
  };
  const signed = (o: Parameters<typeof sign>[1] = {}, files?: Record<string, string>) => {
    const dir = release(files);
    const r = sign(dir, o);
    expect(r.text).toContain('Signed for');
    expect(r.ok).toBe(true);
    return dir;
  };
  const read = (dir: string, name: string) => readFileSync(join(dir, name));
  const url = (tag: string, name: string) => `https://github.com/${REPO}/releases/download/${tag}/${name}`;
  /** The folder as GitHub lists and serves it. */
  const served = (dir: string, tag = TAG) => {
    const rel: GithubRelease = { tag_name: tag, assets: readdirSync(dir).map((name) => ({ name, size: read(dir, name).length, browser_download_url: url(tag, name), digest: `sha256:${sha(read(dir, name).toString())}` })) };
    const fetchFn = async (u: string) => {
      if (u.startsWith('https://api.github.com/')) return new Response(JSON.stringify([rel]));
      const a = rel.assets.find((x) => x.browser_download_url === u);
      return a ? new Response(new Uint8Array(read(dir, a.name))) : new Response(null, { status: 404 });
    };
    return { rel, fetchFn };
  };
  const judge = async (dir: string, tag = TAG, p = policy()) => {
    const { rel, fetchFn } = served(dir, tag);
    return releaseSignature(rel, REPO, (await readSums(rel, REPO, fetchFn)).list, fetchFn, p);
  };

  beforeAll(() => {
    for (const k of ['main', 'backup', 'stranger']) {
      execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-a', '1', '-N', PASS, '-C', `throw-away ${k}`, '-f', join(tmp, k)]);
      keys[k] = { name: k, key: readFileSync(join(tmp, `${k}.pub`), 'utf8').split(' ')[1], use: 'active' };
    }
    writeFileSync(join(tmp, 'signers'), `# throw-away\n${['main', 'backup'].map((k) => `${k} ssh-ed25519 ${keys[k].key}\n`).join('')}`);
  });

  it('a signed release is good, with the main and with the backup key', async () => {
    expect(await judge(signed())).toEqual({ state: 'signed', key: 'main' });
    const dir = signed({ key: 'backup' });
    expect(await judge(dir)).toEqual({ state: 'signed', key: 'backup' });
    expect(sign(dir, { more: ['-c'] }).text).toContain(`Good: signed for ${REPO} ${TAG} by backup`);
  });

  it('a changed file: the script refuses it, the app has the signed checksum for the download', async () => {
    const dir = signed();
    writeFileSync(join(dir, IMAGE), 'changed');
    expect(sign(dir, { more: ['-c'] }).text).toContain(`${IMAGE} does not match SHA256SUMS.txt`);
    expect(await judge(dir)).toEqual({ state: 'signed', key: 'main' });
    const { rel, fetchFn } = served(dir);
    const fw = firmwareRelease(rel, (await readSums(rel, REPO, fetchFn)).sums);
    expect(fw.images.tspi3m).toBeUndefined();
    expect(fw.problems.join()).toMatch(/disagree about TaishanPi3M-emmc/);
  });

  it('a changed list', async () => {
    const dir = signed();
    writeFileSync(join(dir, IMAGE), 'changed');
    writeFileSync(join(dir, 'SHA256SUMS.txt'), read(dir, 'SHA256SUMS.txt').toString().replace(sha('firmware'), sha('changed')));
    expect(await judge(dir)).toEqual({ state: 'wrong', fault: 'changed' });
    expect(sign(dir, { more: ['-c'] }).text).toContain('the signature does not fit');
  });

  it('a file beside the signed list', async () => {
    const dir = signed();
    writeFileSync(join(dir, 'TaishanPi3M-emmc-edk2-0.7.0-a.img'), 'x');
    expect(await judge(dir)).toEqual({ state: 'wrong', fault: 'extra', detail: 'TaishanPi3M-emmc-edk2-0.7.0-a.img' });
  });

  it('a wrong key: the script leaves nothing behind, the app does not know it', async () => {
    const dir = release();
    expect(sign(dir, { key: 'stranger' })).toMatchObject({ ok: false, text: expect.stringContaining('does not check out') });
    expect(readdirSync(dir)).not.toContain('SHA256SUMS.txt.sig');
    writeFileSync(join(dir, 'SHA256SUMS.txt.sig'), execFileSync('ssh-keygen', ['-Y', 'sign', '-f', join(tmp, 'stranger'), '-n', signingName(REPO, TAG)],
      { input: read(dir, 'SHA256SUMS.txt'), stdio: ['pipe', 'pipe', 'ignore'], env: { ...process.env, SSH_ASKPASS: askpass, SSH_ASKPASS_REQUIRE: 'force' } }));
    expect(await judge(dir)).toEqual({ state: 'wrong', fault: 'key' });
  });

  it('an old release, or only its signature, put out again as another one', async () => {
    const old = signed();
    expect(await judge(old, '0.8.0')).toEqual({ state: 'wrong', fault: 'release' });
    expect(sign(old, { tag: '0.8.0', more: ['-c'] }).ok).toBe(false);
    const next = release({ [IMAGE]: 'next' });
    cpSync(join(old, 'SHA256SUMS.txt.sig'), join(next, 'SHA256SUMS.txt.sig'));
    expect(await judge(next, '0.8.0')).toEqual({ state: 'wrong', fault: 'release' });
    // The same tag of another repository.
    const text = read(old, 'SHA256SUMS.txt.sig').toString();
    expect(checkSignature(read(old, 'SHA256SUMS.txt'), text, REPO, TAG, [keys.main]).state).toBe('signed');
    expect(checkSignature(read(old, 'SHA256SUMS.txt'), text, 'gahingwoo/woa-rockchip', TAG, [keys.main]).fault).toBe('release');
  });

  it('no signature: old releases and CI builds are fine, a new one is not', async () => {
    const dir = release();
    expect(await judge(dir)).toEqual({ state: 'missing' });
    expect(await judge(dir, '0.6.2')).toEqual({ state: 'before' });
    expect(await judge(dir, 'ci')).toEqual({ state: 'ci' });
    // A tag that is no version does not count as old.
    expect(await judge(dir, 'latest')).toEqual({ state: 'missing' });
    expect(await judge(dir, TAG, policy({ since: {} }))).toBeNull();
    rmSync(join(dir, 'SHA256SUMS.txt'));
    expect(await judge(dir)).toEqual({ state: 'missing' });
  });

  it('a signature that cannot be downloaded, or is none', async () => {
    const dir = signed();
    const { rel, fetchFn } = served(dir);
    const { list } = await readSums(rel, REPO, fetchFn);
    expect(await releaseSignature(rel, REPO, list, async () => new Response(null, { status: 502 }), policy())).toEqual({ state: 'unread' });
    expect(await releaseSignature(rel, REPO, list, async () => { throw new Error('offline'); }, policy())).toEqual({ state: 'unread' });
    const good = read(dir, 'SHA256SUMS.txt.sig').toString();
    const body = good.split('\n').slice(1, -2).join('');
    const pem = (b: Buffer) => `-----BEGIN SSH SIGNATURE-----\n${b.toString('base64')}\n-----END SSH SIGNATURE-----\n`;
    const raw = Buffer.from(body, 'base64');
    expect(checkSignature(read(dir, 'SHA256SUMS.txt'), pem(raw), REPO, TAG, [keys.main]).state).toBe('signed');
    const long = Buffer.from(raw); long.writeUInt32BE(0xffffffff, 10);
    for (const t of ['', 'x', good.slice(0, 80), pem(raw.subarray(0, 40)), pem(long), pem(Buffer.concat([raw, Buffer.from([0])]))]) {
      expect(checkSignature(read(dir, 'SHA256SUMS.txt'), t, REPO, TAG, [keys.main]), t.slice(0, 40)).toEqual({ state: 'wrong', fault: 'format' });
    }
    const flipped = Buffer.from(raw); flipped[raw.length - 1] ^= 1;
    expect(checkSignature(read(dir, 'SHA256SUMS.txt'), pem(flipped), REPO, TAG, [keys.main])).toEqual({ state: 'wrong', fault: 'changed' });
  });

  it('a change of keys: both signatures in one file, a retired key only for its time, a revoked one never', async () => {
    const dir = signed();
    expect(sign(dir).text).toContain('is there already');
    expect(sign(dir, { key: 'backup', more: ['-y', '-a'] }).ok).toBe(true);
    for (const k of ['main', 'backup']) expect(await judge(dir, TAG, policy({ keys: [keys[k]] }))).toEqual({ state: 'signed', key: k });
    const retired = (until: string): TrustedKey => ({ ...keys.main, use: 'retired', until: { [REPO]: until } });
    const one = signed();
    expect((await judge(one, TAG, policy({ keys: [retired('0.7.0')] })))!.state).toBe('signed');
    expect(await judge(one, TAG, policy({ keys: [retired('0.6.2')] }))).toEqual({ state: 'wrong', fault: 'old-key' });
    expect(await judge(one, TAG, policy({ keys: [{ ...keys.main, use: 'revoked' }, keys.backup] }))).toEqual({ state: 'wrong', fault: 'old-key' });
    expect((await judge(dir, TAG, policy({ keys: [{ ...keys.main, use: 'revoked' }, keys.backup] })))!.state).toBe('signed');
  });

  it('the script stops before it signs: unlisted, missing and changed files, ci, no passphrase, a wrong one, no yes', () => {
    const files = { a: '1', b: '2' };
    let dir = release(files); writeFileSync(join(dir, 'c'), '3');
    expect(sign(dir).text).toContain('c is not in SHA256SUMS.txt');
    dir = release(files); rmSync(join(dir, 'b'));
    expect(sign(dir).text).toContain('b is in SHA256SUMS.txt but not in');
    dir = release(files); writeFileSync(join(dir, 'b'), 'x');
    expect(sign(dir).text).toContain('b does not match');
    dir = release(files);
    expect(sign(dir, { tag: 'ci' }).text).toContain('never signed');
    expect(sign(dir, { repo: '../x/y' }).text).toContain('is not OWNER/REPO');
    expect(sign(dir, { pass: 'wrong' }).text).toContain('not signed');
    expect(sign(dir, { more: [], input: '0.7.1\n' }).text).toContain('not signed');
    execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', join(tmp, 'open')]);
    expect(sign(dir, { key: 'open' }).text).toContain('no passphrase');
    chmodSync(join(tmp, 'open'), 0o644);
    expect(sign(dir, { key: 'open' }).text).toContain('others can read the key file');
    expect(readdirSync(dir).sort()).toEqual(['SHA256SUMS.txt', 'a', 'b']);
    expect(sign(dir, { more: [], input: `${TAG}\n` }).ok).toBe(true);
  });

  it('the key is read and never written or copied', () => {
    const before = readFileSync(join(tmp, 'main'));
    const home = readdirSync(tmp).filter((n) => !n.startsWith('release '));
    const dir = signed();
    expect(readdirSync(tmp).filter((n) => !n.startsWith('release '))).toEqual(home);
    expect(readFileSync(join(tmp, 'main')).equals(before)).toBe(true);
    for (const n of readdirSync(dir)) expect(readFileSync(join(dir, n), 'utf8')).not.toContain('PRIVATE KEY');
  });

  it('through the lists: from the API, and from github.com without it', async () => {
    const dir = signed();
    const { rel, fetchFn } = served(dir);
    const t = await tierRelease(REPO, 'stable', fetchFn);
    expect((await releaseSignature(t.rel, REPO, t.list, fetchFn, policy()))!.state).toBe('signed');
    const page = `https://github.com/${REPO}/releases`;
    const web = (sig: 'there' | 'none' | 'down') => async (u: string, init?: RequestInit) => {
      if (u.startsWith('https://api.')) return new Response(null, { status: 403 });
      if (u === `${page}.atom`) return new Response(`<entry><id>tag:github.com,2008:Repository/1/${TAG}</id><updated>2026-12-24</updated><title>${TAG}</title></entry>`);
      if (u === `${page}/latest`) return Object.defineProperty(new Response(null), 'url', { value: `${page}/tag/${TAG}` });
      if (u.endsWith('.sig') && sig !== 'there') return new Response(null, { status: sig === 'none' ? 404 : 502 });
      const r = await fetchFn(u);
      return init?.method === 'HEAD' ? new Response(null, { headers: { 'content-length': String(rel.assets.find((a) => a.browser_download_url === u)!.size) } }) : r;
    };
    const via = async (sig: 'there' | 'none' | 'down') => {
      const s = releaseSource(web(sig), { get: () => null, set: () => {} }, { signatures: true });
      const w = await tierRelease(REPO, 'stable', s.fetch);
      expect(w.sums).toEqual(parseSums(read(dir, 'SHA256SUMS.txt').toString()));
      return (await releaseSignature(w.rel, REPO, w.list, s.fetch, policy()))!.state;
    };
    expect(await via('there')).toBe('signed');
    expect(await via('none')).toBe('missing');
    expect(await via('down')).toBe('unread');
  });

  it("the app's own update: the signed list has to name the very file GitHub lists", async () => {
    const APP = 'gahingwoo/maskrom-studio';
    const file = 'maskrom-studio-0.5.0-linux-arm64.AppImage';
    const dir = signed({ repo: APP, tag: 'v0.5.0' }, { [file]: 'app' });
    const app = (digest: string) => {
      const assets = readdirSync(dir).map((name) => ({ name, size: 1, browser_download_url: `https://github.com/${APP}/releases/download/v0.5.0/${name}`, digest: name === file ? `sha256:${digest}` : null }));
      return updateSignature({ tag_name: 'v0.5.0', html_url: '', assets }, assets.find((a) => a.name === file)!, async (u) => new Response(new Uint8Array(read(dir, u.split('/').pop()!))), policy({ since: { [APP]: 'v0.5.0' } }));
    };
    expect(await app(sha('app'))).toEqual({ state: 'signed', key: 'main' });
    expect(await app(sha('other'))).toEqual({ state: 'wrong', fault: 'changed' });
  });
});
