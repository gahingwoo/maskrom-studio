// The Partitions page's words (every key it builds, every sentence of the
// engine in Chinese) and its files (main/partition-files.ts).
import { afterAll, describe, expect, it } from 'vitest';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BackupFile, backupName, cleanKeptFiles, describeFile, isThere, MAX_FILES, storedSum } from '../src/main/partition-files';
import { MESSAGE_PATTERNS, MESSAGES } from '../src/renderer/messages';
import { PARTITION_MESSAGES } from '../src/renderer/messages-partitions';
import { translateMessage } from '../src/shared/i18n';

const read = (f: string) => readFileSync(join(__dirname, '..', 'src', f), 'utf8');

describe('the words', () => {
  it('has every key made from a kind, in both languages', () => {
    const content = /export type ContentKind =([\s\S]*?);/.exec(read('partitions/content.ts'))![1];
    const kinds = [...content.matchAll(/'([a-z0-9]+)'/g)].map((m) => m[1]);
    expect(kinds.length).toBeGreaterThan(30);
    const keys = [...kinds.map((k) => `parts.found.${k}`),
      ...['gpt', 'mbr', 'parameter', 'damaged', 'none'].map((k) => `parts.kind.${k}`),
      ...['table', 'table-copy', 'loader', 'boot-part', 'firmware', 'settings'].map((k) => `parts.zone.${k}`),
      ...['empty', 'packed', 'update', 'ubi', 'large'].map((k) => `parts.file.bad.${k}`), ...['disk', 'content', 'name'].map((k) => `parts.warn.${k}`),
      ...['number', 'none', 'end'].map((k) => `parts.range.${k}`), ...['added', 'removed', 'moved'].map((k) => `parts.change.${k}`),
      ...['backup', 'write', 'erase'].flatMap((k) => [`parts.action.${k}`, `parts.start.${k}`, `parts.run.${k}`, `parts.done.${k}`]),
      ...['write', 'files', 'erase', 'import'].flatMap((k) => [`parts.confirm.${k}`, `parts.go.${k}`])];
    expect(keys.filter((k) => !MESSAGES[k])).toEqual([]);
    const view = read('renderer/partitions-view.tsx') + read('renderer/partition-files.tsx') + ['renderer/App.tsx', 'renderer/steps/task.tsx', 'job/summary.ts', 'job/steps.ts'].map(read).join('');
    const literal = new Set([...view.matchAll(/'((?:parts|task|review|go)\.[a-zA-Z0-9.-]+)'/g)].map((m) => m[1]));
    expect(Object.keys(PARTITION_MESSAGES).filter((k) => !keys.includes(k) && !literal.has(k)), 'not used').toEqual([]);
  });
  it('has every sentence of the engine in Chinese', () => {
    const src = read('partitions/job.ts') + read('partitions/table.ts');
    const said = [...src.matchAll(/(?:stop: |Stop\(|TableError\(|end\()(`(?:\$\{(?:[^{}`]|`(?:\$\{[^{}]*\}|[^`])*`)*\}|[^`])*`|'[^']*')/g)].map((m) => m[1].slice(1, -1)
      .replace(/\$\{NOTHING\}/g, 'Nothing was written.').replace(/\$\{a\.name \? .*?sectors have'\}/, 'the chosen sectors have').replace(/\$\{s\.error \? .*?''\}/, ': 7').replace(/\$\{[^{}]*\}/g, '7'));
    expect(said.length).toBeGreaterThan(20);
    expect(said.filter((s) => translateMessage(s, MESSAGE_PATTERNS, 'zh-CN') === s)).toEqual([]);
  });
});

describe('the files', () => {
  const dir = mkdtempSync(join(tmpdir(), 'parts-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const data = new Uint8Array(randomBytes(3 << 20));
  const make = async (name: string, size = data.length) => { const b = await BackupFile.create(join(dir, name), size); if ('error' in b) throw new Error(b.error); return b; };

  it('a backup gets its name and its checksum when it is whole, and is accepted for writing with it', async () => {
    const b = await make('boot.img');
    for (let at = 0; at < data.length; at += 1 << 20) expect(b.write(data.subarray(at, at + (1 << 20)))).toBeNull();
    expect(readdirSync(dir).filter((f) => !f.endsWith('.part'))).toEqual([]);
    const sha256 = createHash('sha256').update(data).digest('hex');
    expect(await b.finish()).toEqual({ path: join(dir, 'boot.img'), sha256 });
    expect(readFileSync(join(dir, 'boot.img')).equals(Buffer.from(data))).toBe(true);
    expect(readFileSync(join(dir, 'boot.img.sha256'), 'utf8')).toBe(`${sha256}  boot.img\n`);
    expect(await describeFile(join(dir, 'boot.img'), () => {})).toMatchObject({ name: 'boot.img', size: data.length, checked: true });
    writeFileSync(join(dir, 'boot.img'), data.map((x, i) => (i === 99 ? x ^ 1 : x)));
    expect(await describeFile(join(dir, 'boot.img'), () => {})).toEqual({ error: expect.stringMatching(/does not match its checksum/) });
  });
  it('leaves nothing when it is short, stopped, or has no room; an older backup stays', async () => {
    writeFileSync(join(dir, 'old.img'), 'old');
    const b = await make('old.img');
    b.write(data.subarray(0, 100));
    expect(await b.finish()).toEqual({ error: expect.stringMatching(/100 of 3145728 bytes/) });
    const c = await make('old.img'); c.write(data); c.abort();
    expect(c.write(data)).toMatch(/closed/);
    expect(readFileSync(join(dir, 'old.img'), 'utf8')).toBe('old');
    expect(readdirSync(dir).filter((f) => f.endsWith('.part'))).toEqual([]);
    expect(await BackupFile.create(join(dir, 'x'), 100, async () => 99)).toEqual({ error: expect.stringMatching(/not enough free space/) });
  });
  it('keeps only paths that can be files of this computer, for boards by name', () => {
    const ok = { path: join(dir, 'boot.img'), part: 'boot' };
    expect(cleanKeptFiles({ tspi3m: [ok, { path: 'boot.img', part: 'boot' }, { path: 5 }, null, { ...ok, more: 1 }], cm5io: [], '../x': [ok], rock4d: 'x' })).toEqual({ tspi3m: [ok, ok] });
    for (const x of [null, undefined, 'x', [ok], 3]) expect(cleanKeptFiles(x)).toEqual({});
    expect(cleanKeptFiles({ tspi3m: Array(100).fill(ok) }).tspi3m).toHaveLength(MAX_FILES);
    expect([isThere(dir), isThere(join(dir, 'gone'))]).toEqual([false, false]);
  });
  it('names files safely and reads only real checksums', async () => {
    expect([backupName('tspi3m-../../etc/x-1.img'), backupName('..'), backupName('Basic data partition.img')]).toEqual(['tspi3m-..-..-etc-x-1.img', 'backup.img', 'Basic-data-partition.img']);
    writeFileSync(join(dir, 'a'), 'a'); writeFileSync(join(dir, 'a.sha256'), 'none');
    expect(storedSum(join(dir, 'a'))).toBeNull();
    expect(await describeFile(join(dir, 'a'), () => {})).toMatchObject({ checked: false });
    writeFileSync(join(dir, 'e'), '');
    expect(await describeFile(join(dir, 'e'), () => {})).toEqual({ error: 'e is empty.' });
  });
});
